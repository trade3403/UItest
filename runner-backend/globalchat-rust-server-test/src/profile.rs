//! Persistent, authenticated personal profile for the original GlobalChat "Me" page.
//! Display details and image references are private account data; counters derive from SQL.
use super::{
    attachments, bad_request, hex_id, internal, session, validate_username, with_db, AppState,
};
use crate::{now_ms, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS account_profiles (
            username TEXT PRIMARY KEY NOT NULL REFERENCES accounts(username),
            display_name TEXT NOT NULL,
            bio TEXT NOT NULL,
            region TEXT NOT NULL,
            avatar_attachment_id TEXT,
            updated_at_ms INTEGER NOT NULL
        );"
    )
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/profile/me", get(me).post(update))
        .route("/api/v1/profile/{username}", get(friend_profile))
}

fn profile(conn: &Connection, username: &str) -> Result<Value, ApiError> {
    let stored = conn.query_row(
        "SELECT display_name,bio,region,avatar_attachment_id,updated_at_ms
         FROM account_profiles WHERE username=?1",
        [username],
        |r| Ok((r.get::<_,String>(0)?, r.get::<_,String>(1)?,
            r.get::<_,String>(2)?, r.get::<_,Option<String>>(3)?,
            r.get::<_,i64>(4)?)),
    ).optional().map_err(|_| internal())?;
    let (name,bio,region,avatar_id,updated_at_ms) =
        stored.unwrap_or_else(|| (username.to_owned(),String::new(),String::new(),None,0));
    let avatar: Option<Value> = match avatar_id {
        Some(id) => {
            let metadata: String = conn.query_row(
                "SELECT metadata FROM attachments WHERE id=?1", [&id],
                |row| row.get(0),
            ).map_err(|_| internal())?;
            Some(attachments::metadata_value(&metadata)?)
        }
        None => None,
    };
    let friends: i64 = conn.query_row(
        "SELECT COUNT(*) FROM friendships WHERE user_a=?1 OR user_b=?1",
        [username], |r| r.get(0),
    ).map_err(|_| internal())?;
    let groups: i64 = conn.query_row(
        "SELECT COUNT(*) FROM group_members WHERE username=?1",
        [username], |r| r.get(0),
    ).map_err(|_| internal())?;
    let moments: i64 = conn.query_row(
        "SELECT COUNT(*) FROM moments WHERE author=?1",
        [username], |r| r.get(0),
    ).map_err(|_| internal())?;
    Ok(json!({
        "username":username,
        "display_name":name,
        "bio":bio,
        "region":region,
        "avatar":avatar,
        "updated_at_ms":updated_at_ms,
        "stats":{"friends":friends,"groups":groups,"moments":moments}
    }))
}

async fn me(
    State(state): State<AppState>, headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let data = with_db(state.db, move |conn| profile(conn, &username)).await?;
    Ok(Json(data))
}

async fn friend_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(username): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let viewer = session(&state, &headers).await?.username;
    if !validate_username(&username) {
        return Err(bad_request("invalid account"));
    }
    let data = with_db(state.db, move |conn| {
        if username != viewer {
            let friends: bool = conn
                .query_row(
                    "SELECT EXISTS(
                         SELECT 1 FROM friendships
                         WHERE (user_a=?1 AND user_b=?2) OR (user_a=?2 AND user_b=?1))",
                    params![viewer, username],
                    |row| row.get(0),
                )
                .map_err(|_| internal())?;
            if !friends {
                return Err(ApiError(StatusCode::NOT_FOUND, "profile not found".into()));
            }
        }
        profile(conn, &username)
    })
    .await?;
    Ok(Json(data))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileUpdate {
    display_name: String,
    bio: String,
    region: String,
    avatar_id: Option<String>,
    #[serde(default)]
    clear_avatar: bool,
}

async fn update(
    State(state): State<AppState>, headers: HeaderMap,
    Json(input): Json<ProfileUpdate>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let display_name = input.display_name.trim().to_owned();
    let bio = input.bio.trim().to_owned();
    let region = input.region.trim().to_owned();
    // Restrictions are measured in UTF-8 bytes to prevent backend/client disagreement.
    if display_name.is_empty() || display_name.len() > 64 ||
        bio.len() > 240 || region.len() > 80 ||
        input.avatar_id.is_some() && input.clear_avatar {
        return Err(bad_request("invalid profile field length or avatar action"));
    }
    if input.avatar_id.as_ref().is_some_and(|id| !hex_id(id, 32)) {
        return Err(bad_request("invalid avatar attachment"));
    }
    let data = with_db(state.db, move |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        if let Some(id) = input.avatar_id.as_ref() {
            let raw = attachments::owned_metadata(&tx, Some(id), &username)?
                .ok_or_else(|| ApiError(StatusCode::NOT_FOUND,"avatar not found".into()))?;
            let metadata: Value = serde_json::from_str(&raw).map_err(|_| internal())?;
            if metadata.get("kind").and_then(Value::as_str) != Some("image") {
                return Err(bad_request("profile avatar must be an image"));
            }
        }
        let existing: Option<String> = tx.query_row(
            "SELECT avatar_attachment_id FROM account_profiles WHERE username=?1",
            [&username], |r| r.get(0),
        ).optional().map_err(|_| internal())?.flatten();
        let avatar = if input.clear_avatar { None }
            else { input.avatar_id.or(existing) };
        tx.execute(
            "INSERT INTO account_profiles
               (username,display_name,bio,region,avatar_attachment_id,updated_at_ms)
             VALUES (?1,?2,?3,?4,?5,?6)
             ON CONFLICT(username) DO UPDATE SET
               display_name=excluded.display_name,bio=excluded.bio,
               region=excluded.region,avatar_attachment_id=excluded.avatar_attachment_id,
               updated_at_ms=excluded.updated_at_ms",
            params![username,display_name,bio,region,avatar,now_ms()],
        ).map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        profile(conn, &username)
    }).await?;
    Ok(Json(data))
}
