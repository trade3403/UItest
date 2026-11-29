#[path = "group_admin.rs"]
mod admin;
#[path = "group_invites.rs"]
mod invites;

use super::{
    bad_request, hex_id, internal, random_bytes, session, validate_username, with_db, AppState,
};
use crate::{now_ms, ApiError, MAX_BODY_BYTES, MAX_ID_BYTES};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::{delete, get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub(super) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS chat_groups (
             id TEXT PRIMARY KEY NOT NULL,
             name TEXT NOT NULL,
             owner TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS group_members (
             group_id TEXT NOT NULL,
             username TEXT NOT NULL,
             joined_after INTEGER NOT NULL,
             PRIMARY KEY (group_id, username)
         );
         CREATE INDEX IF NOT EXISTS group_members_by_account ON group_members(username, group_id);
         CREATE TABLE IF NOT EXISTS group_messages (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             group_id TEXT NOT NULL,
             sender TEXT NOT NULL,
             client_msg_id TEXT NOT NULL,
             body TEXT NOT NULL,
             created_at_ms INTEGER NOT NULL,
             UNIQUE (group_id, sender, client_msg_id)
         );
         CREATE INDEX IF NOT EXISTS group_messages_by_group ON group_messages(group_id, id);
         CREATE TABLE IF NOT EXISTS group_device_cursors (
             group_id TEXT NOT NULL,
             username TEXT NOT NULL,
             device_id TEXT NOT NULL,
             ack_cursor INTEGER NOT NULL,
             delivered_through INTEGER NOT NULL,
             PRIMARY KEY (group_id, username, device_id)
         );
         CREATE TABLE IF NOT EXISTS group_reads (
             group_id TEXT NOT NULL,
             username TEXT NOT NULL,
             read_through_id INTEGER NOT NULL,
             PRIMARY KEY (group_id, username)
         );",
    )?;
    crate::attachments::ensure_message_column(conn, "group_messages")?;
    crate::ensure_message_reply_column(conn, "group_messages")?;
    invites::initialize(conn)?;
    admin::initialize(conn)
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/groups", post(create).get(list))
        .route(
            "/api/v1/groups/{id}/members",
            post(add_member).get(list_members),
        )
        .route(
            "/api/v1/groups/{id}/members/{username}",
            delete(remove_member),
        )
        .route("/api/v1/groups/{id}/messages", post(send).get(history))
        .route(
            "/api/v1/groups/{id}/messages/{message_id}",
            get(message_details),
        )
        .route("/api/v1/groups/{id}/sync", get(sync))
        .route("/api/v1/groups/{id}/acks", post(ack))
        .route("/api/v1/groups/{id}/read", post(mark_read))
        .merge(invites::routes())
        .merge(admin::routes())
}

fn missing_group() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "group not found".into())
}

fn group_member(conn: &Connection, id: &str, username: &str) -> Result<(String, i64), ApiError> {
    if !hex_id(id, 32) {
        return Err(missing_group());
    }
    conn.query_row(
        "SELECT g.owner, m.joined_after FROM chat_groups g
         JOIN group_members m ON m.group_id = g.id
         WHERE g.id = ?1 AND m.username = ?2",
        params![id, username],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
    .map_err(|_| internal())?
    .ok_or_else(missing_group)
}

fn owner_required() -> ApiError {
    ApiError(StatusCode::FORBIDDEN, "group owner required".into())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewGroup {
    name: String,
}

fn validate_group_name(name: &str) -> Result<&str, ApiError> {
    let name = name.trim();
    if name.is_empty() || name.len() > 128 {
        return Err(bad_request("group name must be 1-128 bytes"));
    }
    Ok(name)
}

async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<NewGroup>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let username = session(&state, &headers).await?.username;
    let name = validate_group_name(&input.name)?.to_owned();
    let id = hex::encode(random_bytes::<16>()?);
    let group = with_db(state.db, move |conn| {
        let tx = conn.transaction().map_err(|_| internal())?;
        tx.execute(
            "INSERT INTO chat_groups(id, name, owner) VALUES (?1, ?2, ?3)",
            params![id, name, username],
        )
        .map_err(|_| internal())?;
        tx.execute(
            "INSERT INTO group_members(group_id, username, joined_after) VALUES (?1, ?2, 0)",
            params![id, username],
        )
        .map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok(json!({"id": id, "name": name, "owner": username}))
    })
    .await?;
    Ok((StatusCode::CREATED, Json(group)))
}

async fn list(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let groups = with_db(state.db, move |conn| {
        let mut stmt = conn
            .prepare(
                "SELECT g.id, g.name, g.owner, COALESCE(r.read_through_id, 0),
                        (SELECT COUNT(*) FROM group_messages msg
                         WHERE msg.group_id = g.id AND msg.sender != m.username
                           AND msg.id > MAX(m.joined_after, COALESCE(r.read_through_id, 0)))
                 FROM group_members m JOIN chat_groups g ON g.id = m.group_id
                 LEFT JOIN group_reads r ON r.group_id = g.id AND r.username = m.username
                 WHERE m.username = ?1 ORDER BY g.id",
            )
            .map_err(|_| internal())?;
        let rows = stmt
            .query_map([username], |row| {
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "name": row.get::<_, String>(1)?,
                    "owner": row.get::<_, String>(2)?,
                    "read_through_id": row.get::<_, i64>(3)?,
                    "unread_count": row.get::<_, i64>(4)?
                }))
            })
            .map_err(|_| internal())?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())
    })
    .await?;
    Ok(Json(json!({"groups": groups})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Member {
    username: String,
}

fn insert_membership(conn: &Connection, id: &str, username: &str) -> rusqlite::Result<bool> {
    conn.execute(
        "INSERT INTO group_members(group_id, username, joined_after)
         VALUES (?1, ?2, (SELECT COALESCE(MAX(id), 0) FROM group_messages WHERE group_id = ?1))
         ON CONFLICT(group_id, username) DO NOTHING",
        params![id, username],
    )
    .map(|changed| changed > 0)
}

async fn list_members(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let members = with_db(state.db, move |conn| {
        let tx = conn.transaction().map_err(|_| internal())?;
        let (owner, _) = group_member(&tx, &id, &username)?;
        let mut stmt = tx
            .prepare("SELECT username FROM group_members WHERE group_id = ?1 ORDER BY username")
            .map_err(|_| internal())?;
        let rows = stmt
            .query_map([id], |row| {
                let username: String = row.get(0)?;
                let role = if username == owner { "owner" } else { "member" };
                Ok(json!({"username": username, "role": role}))
            })
            .map_err(|_| internal())?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())
    })
    .await?;
    Ok(Json(json!({"members": members})))
}

async fn add_member(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Member>,
) -> Result<StatusCode, ApiError> {
    let actor = session(&state, &headers).await?.username;
    if !validate_username(&input.username) {
        return Err(bad_request("invalid username"));
    }
    let username = input.username;
    let notified = username.clone();
    let added = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (owner, _) = group_member(&tx, &id, &actor)?;
        if owner != actor {
            return Err(owner_required());
        }
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM accounts WHERE username = ?1)",
                [&username],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if !exists {
            return Err(ApiError(StatusCode::NOT_FOUND, "account not found".into()));
        }
        let added = insert_membership(&tx, &id, &username).map_err(|_| internal())?;
        if added {
            tx.execute(
                "UPDATE group_invitations SET state = 'superseded'
                 WHERE group_id = ?1 AND invitee = ?2 AND state = 'pending'",
                params![id, username],
            )
            .map_err(|_| internal())?;
        }
        tx.commit().map_err(|_| internal())?;
        Ok(added)
    })
    .await?;
    if added {
        state.live.notify(&notified);
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_member(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, username)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    let actor = session(&state, &headers).await?.username;
    let notified = username.clone();
    let removed = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (owner, _) = group_member(&tx, &id, &actor)?;
        if actor != owner && actor != username {
            return Err(owner_required());
        }
        if username == owner {
            return Err(ApiError(
                StatusCode::CONFLICT,
                "group owner cannot leave".into(),
            ));
        }
        let removed = tx
            .execute(
                "DELETE FROM group_members WHERE group_id = ?1 AND username = ?2",
                params![id, username],
            )
            .map_err(|_| internal())?
            > 0;
        tx.execute(
            "DELETE FROM group_device_cursors WHERE group_id = ?1 AND username = ?2",
            params![id, username],
        )
        .map_err(|_| internal())?;
        tx.execute(
            "DELETE FROM group_reads WHERE group_id = ?1 AND username = ?2",
            params![id, username],
        )
        .map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok(removed)
    })
    .await?;
    if removed {
        state.live.notify(&notified);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Outgoing {
    client_msg_id: String,
    #[serde(default)]
    body: String,
    attachment_id: Option<String>,
    reply_to_id: Option<i64>,
}

async fn send(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Outgoing>,
) -> Result<Json<Value>, ApiError> {
    let sender = session(&state, &headers).await?.username;
    crate::validate_reply_id(input.reply_to_id)?;
    if input.client_msg_id.trim().is_empty()
        || input.client_msg_id.len() > MAX_ID_BYTES
        || (input.body.trim().is_empty() && input.attachment_id.is_none())
        || input.body.len() > MAX_BODY_BYTES
    {
        return Err(bad_request("invalid client_msg_id or body"));
    }
    let (mid, inserted, recipients) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (_, floor) = group_member(&tx, &id, &sender)?;
        let attachment = crate::attachments::owned_metadata(
            &tx,
            input.attachment_id.as_deref(),
            &sender,
        )?;
        let previous = tx
            .query_row(
                "SELECT id, body, attachment_json, reply_to_id FROM group_messages
                 WHERE group_id = ?1 AND sender = ?2 AND client_msg_id = ?3",
                params![id, sender, input.client_msg_id],
                |row| Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                )),
            )
            .optional()
            .map_err(|_| internal())?;
        if let Some((mid, body, previous_attachment, previous_reply)) = previous {
            if mid <= floor || body != input.body || previous_attachment != attachment
                || previous_reply != input.reply_to_id
            {
                return Err(ApiError(
                    StatusCode::CONFLICT,
                    "client_msg_id already used".into(),
                ));
            }
            return Ok((mid, false, Vec::new()));
        }
        if let Some(reply_to_id) = input.reply_to_id {
            let visible: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM group_messages
                 WHERE group_id = ?1 AND id = ?2 AND id > ?3)",
                params![id, reply_to_id, floor],
                |row| row.get(0),
            ).map_err(|_| internal())?;
            if !visible {
                return Err(crate::message_not_found());
            }
        }
        tx.execute(
            "INSERT INTO group_messages(group_id, sender, client_msg_id, body, created_at_ms, attachment_json, reply_to_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, sender, input.client_msg_id, input.body, now_ms(), attachment, input.reply_to_id],
        )
        .map_err(|_| internal())?;
        let mid = tx.last_insert_rowid();
        let recipients = member_names(&tx, &id)?;
        tx.commit().map_err(|_| internal())?;
        Ok((mid, true, recipients))
    })
    .await?;
    for recipient in recipients {
        state.live.notify(&recipient);
    }
    Ok(Json(
        json!({"server_msg_id": mid, "duplicate_retry": !inserted}),
    ))
}

#[derive(Serialize)]
struct GroupMessage {
    #[serde(skip_serializing_if = "Option::is_none")]
    reply_to_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    attachment: Option<crate::attachments::Metadata>,
    server_msg_id: i64,
    sender_id: String,
    client_msg_id: String,
    body: String,
    created_at_ms: i64,
}

fn message_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<GroupMessage> {
    Ok(GroupMessage {
        server_msg_id: row.get(0)?,
        sender_id: row.get(1)?,
        client_msg_id: row.get(2)?,
        body: row.get(3)?,
        attachment: crate::attachments::read_metadata(row, 5)?,
        reply_to_id: row.get(6)?,
        created_at_ms: row.get(4)?,
    })
}

fn page_size(limit: Option<usize>) -> Result<usize, ApiError> {
    let limit = limit.unwrap_or(50);
    if !(1..=100).contains(&limit) {
        return Err(bad_request("limit must be 1-100"));
    }
    Ok(limit)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct History {
    limit: Option<usize>,
    before: Option<i64>,
}

async fn history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<History>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let limit = page_size(query.limit)?;
    if query.before.is_some_and(|before| before < 1) {
        return Err(bad_request("before must be positive"));
    }
    let ceiling = query.before.map_or(i64::MAX, |before| before - 1);
    let mut messages = with_db(state.db, move |conn| {
        let tx = conn.transaction().map_err(|_| internal())?;
        let (_, floor) = group_member(&tx, &id, &username)?;
        let mut stmt = tx
            .prepare(
                "SELECT id, sender, client_msg_id, body, created_at_ms, attachment_json,
                        CASE WHEN reply_to_id > ?2 THEN reply_to_id END
                 FROM group_messages WHERE group_id = ?1 AND id > ?2 AND id <= ?3
                 ORDER BY id DESC LIMIT ?4",
            )
            .map_err(|_| internal())?;
        let rows = stmt
            .query_map(params![id, floor, ceiling, (limit + 1) as i64], message_row)
            .map_err(|_| internal())?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())
    })
    .await?;
    let more = messages.len() > limit;
    messages.truncate(limit);
    let next_before = messages.last().filter(|_| more).map(|m| m.server_msg_id);
    Ok(Json(
        json!({"messages": messages, "next_before": next_before}),
    ))
}

async fn message_details(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, message_id)): Path<(String, i64)>,
) -> Result<Json<GroupMessage>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let message = with_db(state.db, move |conn| {
        let tx = conn.transaction().map_err(|_| internal())?;
        let (_, floor) = group_member(&tx, &id, &username)?;
        tx.query_row(
            "SELECT id, sender, client_msg_id, body, created_at_ms, attachment_json,
                    CASE WHEN reply_to_id > ?2 THEN reply_to_id END
             FROM group_messages WHERE group_id = ?1 AND id > ?2 AND id = ?3",
            params![id, floor, message_id],
            message_row,
        )
        .optional()
        .map_err(|_| internal())?
        .ok_or_else(crate::message_not_found)
    })
    .await?;
    Ok(Json(message))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sync {
    limit: Option<usize>,
}

async fn sync(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<Sync>,
) -> Result<Json<Value>, ApiError> {
    let identity = session(&state, &headers).await?;
    let limit = page_size(query.limit)?;
    let result = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (_, floor) = group_member(&tx, &id, &identity.username)?;
        let key = params![id, identity.username, identity.device_id];
        let cursor: i64 = tx
            .query_row(
                "SELECT ack_cursor FROM group_device_cursors
                 WHERE group_id = ?1 AND username = ?2 AND device_id = ?3",
                key,
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| internal())?
            .unwrap_or(floor);
        let mut messages = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, sender, client_msg_id, body, created_at_ms, attachment_json,
                            CASE WHEN reply_to_id > ?4 THEN reply_to_id END
                     FROM group_messages WHERE group_id = ?1 AND id > ?2 ORDER BY id LIMIT ?3",
                )
                .map_err(|_| internal())?;
            let rows = stmt
                .query_map(params![id, cursor, (limit + 1) as i64, floor], message_row)
                .map_err(|_| internal())?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|_| internal())?
        };
        let has_more = messages.len() > limit;
        messages.truncate(limit);
        if let Some(last) = messages.last() {
            tx.execute(
                "INSERT INTO group_device_cursors
                 (group_id, username, device_id, ack_cursor, delivered_through)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(group_id, username, device_id) DO UPDATE SET
                     delivered_through = MAX(group_device_cursors.delivered_through, excluded.delivered_through)",
                params![id, identity.username, identity.device_id, cursor, last.server_msg_id],
            )
            .map_err(|_| internal())?;
        }
        let marker = read_marker(&tx, &id, &identity.username)?;
        tx.commit().map_err(|_| internal())?;
        Ok(json!({
            "ack_cursor": cursor,
            "read_through_id": marker,
            "messages": messages,
            "has_more": has_more
        }))
    })
    .await?;
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ack {
    server_msg_id: i64,
}

async fn ack(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Ack>,
) -> Result<Json<Value>, ApiError> {
    let identity = session(&state, &headers).await?;
    if input.server_msg_id < 1 {
        return Err(bad_request("server_msg_id must be positive"));
    }
    let cursor = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (_, floor) = group_member(&tx, &id, &identity.username)?;
        let mid = input.server_msg_id;
        let invalid = || {
            ApiError(
                StatusCode::CONFLICT,
                "message was not delivered to this device".into(),
            )
        };
        let (current, delivered): (i64, i64) = tx
            .query_row(
                "SELECT ack_cursor, delivered_through FROM group_device_cursors
                 WHERE group_id = ?1 AND username = ?2 AND device_id = ?3",
                params![id, identity.username, identity.device_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|_| internal())?
            .ok_or_else(invalid)?;
        if mid <= floor || mid > delivered {
            return Err(invalid());
        }
        let belongs: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM group_messages WHERE group_id = ?1 AND id = ?2)",
                params![id, mid],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if !belongs {
            return Err(invalid());
        }
        if mid > current {
            tx.execute(
                "UPDATE group_device_cursors SET ack_cursor = ?4
                 WHERE group_id = ?1 AND username = ?2 AND device_id = ?3",
                params![id, identity.username, identity.device_id, mid],
            )
            .map_err(|_| internal())?;
        }
        tx.commit().map_err(|_| internal())?;
        Ok(current.max(mid))
    })
    .await?;
    Ok(Json(json!({"ack_cursor": cursor})))
}

fn read_marker(conn: &Connection, id: &str, username: &str) -> Result<i64, ApiError> {
    conn.query_row(
        "SELECT COALESCE((SELECT read_through_id FROM group_reads
                         WHERE group_id = ?1 AND username = ?2), 0)",
        params![id, username],
        |row| row.get(0),
    )
    .map_err(|_| internal())
}

async fn mark_read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Ack>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let mid = input.server_msg_id;
    if mid < 1 {
        return Err(bad_request("server_msg_id must be positive"));
    }
    let notified = username.clone();
    let (marker, advanced) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let (_, floor) = group_member(&tx, &id, &username)?;
        let visible: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM group_messages
                 WHERE group_id = ?1 AND id = ?2 AND id > ?3)",
                params![id, mid, floor],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if !visible {
            return Err(ApiError(
                StatusCode::NOT_FOUND,
                "message not visible in this group".into(),
            ));
        }
        let advanced = tx
            .execute(
                "INSERT INTO group_reads(group_id, username, read_through_id) VALUES (?1, ?2, ?3)
                 ON CONFLICT(group_id, username) DO UPDATE SET read_through_id = excluded.read_through_id
                 WHERE excluded.read_through_id > group_reads.read_through_id",
                params![id, username, mid],
            )
            .map_err(|_| internal())?
            > 0;
        let marker = read_marker(&tx, &id, &username)?;
        tx.commit().map_err(|_| internal())?;
        Ok((marker, advanced))
    })
    .await?;
    if advanced {
        state.live.notify(&notified);
    }
    Ok(Json(json!({"read_through_id": marker})))
}

fn member_names(conn: &Connection, id: &str) -> Result<Vec<String>, ApiError> {
    let mut stmt = conn
        .prepare("SELECT username FROM group_members WHERE group_id = ?1")
        .map_err(|_| internal())?;
    let rows = stmt
        .query_map([id], |row| row.get(0))
        .map_err(|_| internal())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|_| internal())
}
