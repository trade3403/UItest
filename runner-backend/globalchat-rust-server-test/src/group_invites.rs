use super::{group_member, insert_membership, owner_required, Member};
use crate::auth::{
    bad_request, hex_id, internal, random_bytes, session, validate_username, with_db, AppState,
};
use crate::{now_ms, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS group_invitations (
             id TEXT PRIMARY KEY NOT NULL,
             group_id TEXT NOT NULL,
             invitee TEXT NOT NULL,
             created_at_ms INTEGER NOT NULL,
             state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'declined', 'superseded'))
         );
         CREATE UNIQUE INDEX IF NOT EXISTS group_invitations_pending
             ON group_invitations(group_id, invitee) WHERE state = 'pending';
         CREATE INDEX IF NOT EXISTS group_invitations_by_invitee
             ON group_invitations(invitee, state, created_at_ms);",
    )
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/groups/{id}/invitations", post(invite))
        .route("/api/v1/group-invitations", get(pending))
        .route("/api/v1/group-invitations/{id}/response", post(respond))
}

async fn invite(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(group): Path<String>,
    Json(input): Json<Member>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    if !validate_username(&input.username) {
        return Err(bad_request("invalid username"));
    }
    let invitee = input.username;
    let notified = invitee.clone();
    let (id, created, notify) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (owner, _) = group_member(&tx, &group, &actor)?;
        if owner != actor {
            return Err(owner_required());
        }
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM accounts WHERE username = ?1)",
                [&invitee],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if !exists {
            return Err(ApiError(StatusCode::NOT_FOUND, "account not found".into()));
        }
        let notify: bool = tx.query_row(
            "SELECT COALESCE((SELECT notify_group_invites FROM account_preferences WHERE username=?1),1)",
            [&invitee], |r| r.get(0)
        ).map_err(|_| internal())?;
        let already_member: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM group_members WHERE group_id = ?1 AND username = ?2)",
                params![group, invitee],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if already_member {
            return Err(ApiError(
                StatusCode::CONFLICT,
                "account is already a member".into(),
            ));
        }
        let existing: Option<String> = tx
            .query_row(
                "SELECT id FROM group_invitations
                 WHERE group_id = ?1 AND invitee = ?2 AND state = 'pending'",
                params![group, invitee],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| internal())?;
        if let Some(id) = existing {
            return Ok((id, false, notify));
        }
        let id = hex::encode(random_bytes::<16>()?);
        tx.execute(
            "INSERT INTO group_invitations(id, group_id, invitee, created_at_ms, state)
             VALUES (?1, ?2, ?3, ?4, 'pending')",
            params![id, group, invitee, now_ms()],
        )
        .map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok((id, true, notify))
    })
    .await?;
    if created && notify {
        state.live.notify(&notified);
    }
    Ok(Json(json!({"id": id, "state": "pending"})))
}

async fn pending(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let invitations = with_db(state.db, move |conn| {
        let mut stmt = conn
            .prepare(
                "SELECT i.id, g.id, g.name, g.owner, i.created_at_ms
                 FROM group_invitations i JOIN chat_groups g ON g.id = i.group_id
                 WHERE i.invitee = ?1 AND i.state = 'pending'
                 ORDER BY i.created_at_ms DESC, i.id",
            )
            .map_err(|_| internal())?;
        let rows = stmt
            .query_map([username], |row| {
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "group_id": row.get::<_, String>(1)?,
                    "group_name": row.get::<_, String>(2)?,
                    "owner": row.get::<_, String>(3)?,
                    "created_at_ms": row.get::<_, i64>(4)?
                }))
            })
            .map_err(|_| internal())?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())
    })
    .await?;
    Ok(Json(json!({"invitations": invitations})))
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Decision {
    Accept,
    Decline,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ResponseBody {
    decision: Decision,
}

async fn respond(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<ResponseBody>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    if !hex_id(&id, 32) {
        return Err(missing_invitation());
    }
    let notified = username.clone();
    let outcome = match input.decision {
        Decision::Accept => "accepted",
        Decision::Decline => "declined",
    };
    let (group, owner, changed) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (group, owner, current): (String, String, String) = tx
            .query_row(
                "SELECT i.group_id, g.owner, i.state
                 FROM group_invitations i JOIN chat_groups g ON g.id = i.group_id
                 WHERE i.id = ?1 AND i.invitee = ?2",
                params![id, username],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|_| internal())?
            .ok_or_else(missing_invitation)?;
        if current == outcome {
            return Ok((group, owner, false));
        }
        if current != "pending" {
            return Err(ApiError(
                StatusCode::CONFLICT,
                "invitation has already been resolved".into(),
            ));
        }
        if matches!(input.decision, Decision::Accept) {
            insert_membership(&tx, &group, &username).map_err(|_| internal())?;
        }
        tx.execute(
            "UPDATE group_invitations SET state = ?1 WHERE id = ?2",
            params![outcome, id],
        )
        .map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok((group, owner, true))
    })
    .await?;
    if changed {
        state.live.notify(&notified);
        state.live.notify(&owner);
    }
    Ok(Json(json!({"group_id": group, "state": outcome})))
}

fn missing_invitation() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "invitation not found".into())
}
