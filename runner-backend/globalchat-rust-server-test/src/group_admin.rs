use super::{group_member, member_names, owner_required, validate_group_name};
use crate::auth::{bad_request, internal, session, validate_username, with_db, AppState};
use crate::{now_ms, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub(super) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS group_profiles (
             group_id TEXT PRIMARY KEY NOT NULL,
             announcement TEXT NOT NULL,
             updated_at_ms INTEGER NOT NULL
         );",
    )
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/groups/{id}", get(details).patch(update_details))
        .route("/api/v1/groups/{id}/ownership", post(transfer))
}

#[derive(Serialize)]
struct Details {
    id: String,
    name: String,
    owner: String,
    announcement: String,
    updated_at_ms: i64,
}

fn group_details(conn: &Connection, id: &str) -> Result<Details, ApiError> {
    conn.query_row(
        "SELECT g.id, g.name, g.owner, COALESCE(p.announcement, ''), COALESCE(p.updated_at_ms, 0)
         FROM chat_groups g LEFT JOIN group_profiles p ON p.group_id = g.id WHERE g.id = ?1",
        [id],
        |row| {
            Ok(Details {
                id: row.get(0)?,
                name: row.get(1)?,
                owner: row.get(2)?,
                announcement: row.get(3)?,
                updated_at_ms: row.get(4)?,
            })
        },
    )
    .map_err(|_| internal())
}

async fn details(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Details>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    let result = with_db(state.db, move |conn| {
        let tx = conn.transaction().map_err(|_| internal())?;
        group_member(&tx, &id, &actor)?;
        group_details(&tx, &id)
    })
    .await?;
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    name: Option<String>,
    announcement: Option<String>,
}

fn save_profile(conn: &Connection, id: &str, announcement: &str) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO group_profiles(group_id, announcement, updated_at_ms) VALUES (?1, ?2, ?3)
         ON CONFLICT(group_id) DO UPDATE SET announcement = excluded.announcement,
             updated_at_ms = MAX(group_profiles.updated_at_ms, excluded.updated_at_ms)",
        params![id, announcement, now_ms()],
    )
    .map_err(|_| internal())?;
    Ok(())
}

async fn update_details(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Update>,
) -> Result<Json<Details>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    if input.name.is_none() && input.announcement.is_none() {
        return Err(bad_request("name or announcement is required"));
    }
    let (result, recipients) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (owner, _) = group_member(&tx, &id, &actor)?;
        if owner != actor {
            return Err(owner_required());
        }
        let current = group_details(&tx, &id)?;
        let name = input
            .name
            .as_deref()
            .map(validate_group_name)
            .transpose()?
            .unwrap_or(&current.name);
        let announcement = input
            .announcement
            .as_deref()
            .unwrap_or(&current.announcement);
        if announcement.len() > 2_000 {
            return Err(bad_request("announcement must be at most 2000 bytes"));
        }
        if name == current.name && announcement == current.announcement {
            return Ok((current, Vec::new()));
        }
        if name != current.name {
            tx.execute(
                "UPDATE chat_groups SET name = ?2 WHERE id = ?1",
                params![id, name],
            )
            .map_err(|_| internal())?;
        }
        save_profile(&tx, &id, announcement)?;
        let result = group_details(&tx, &id)?;
        let recipients = member_names(&tx, &id)?;
        tx.commit().map_err(|_| internal())?;
        Ok((result, recipients))
    })
    .await?;
    for username in recipients {
        state.live.notify(&username);
    }
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Transfer {
    new_owner: String,
}

async fn transfer(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Transfer>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    if !validate_username(&input.new_owner) || input.new_owner == actor {
        return Err(bad_request("new_owner must be another group member"));
    }
    let new_owner = input.new_owner;
    let next_owner = new_owner.clone();
    let group_id = id.clone();
    let recipients = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (owner, _) = group_member(&tx, &id, &actor)?;
        if owner != actor {
            return Err(owner_required());
        }
        let member: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM group_members WHERE group_id = ?1 AND username = ?2)",
                params![id, new_owner],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if !member {
            return Err(ApiError(
                StatusCode::NOT_FOUND,
                "target is not a member".into(),
            ));
        }
        let details = group_details(&tx, &id)?;
        tx.execute(
            "UPDATE chat_groups SET owner = ?2 WHERE id = ?1",
            params![id, new_owner],
        )
        .map_err(|_| internal())?;
        save_profile(&tx, &id, &details.announcement)?;
        let recipients = member_names(&tx, &id)?;
        tx.commit().map_err(|_| internal())?;
        Ok(recipients)
    })
    .await?;
    for username in recipients {
        state.live.notify(&username);
    }
    Ok(Json(json!({"id": group_id, "owner": next_owner})))
}
