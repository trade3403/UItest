#[path = "calls.rs"]
mod calls;

#[path = "attachments.rs"]
pub(super) mod attachments;

#[path = "groups.rs"]
mod groups;

#[path = "social.rs"]
mod social;

#[path = "moments.rs"]
mod moments;

#[path = "profile.rs"]
mod profile;

#[path = "account_features.rs"]
mod account_features;

use super::{
    acknowledge_device, list_messages, live_socket, now_ms, send_message, sync_device_page,
    AckRequest, ApiError, AppState, DatabasePool, ListQuery, Message, SendRequest, SyncQuery,
};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::{
    extract::{ws::WebSocketUpgrade, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tokio::sync::Semaphore;

const BENCHMARK_APP_ID: i32 = 0x4743_4231;
const ACCOUNT_APP_ID: i32 = 0x4743_4131;
const SESSION_MS: i64 = 24 * 60 * 60 * 1000;
static HASH_SLOTS: Semaphore = Semaphore::const_new(2);

pub(super) fn prepare_database(
    conn: &mut Connection,
    account_api: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let app_id: i32 = tx.pragma_query_value(None, "application_id", |row| row.get(0))?;
    match (account_api, app_id) {
        (false, 0) => {
            let foreign: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%')
                 AND NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'device_cursors')",
                [],
                |row| row.get(0),
            )?;
            if foreign {
                return Err("benchmark mode requires its own SQLite database".into());
            }
            tx.pragma_update(None, "application_id", BENCHMARK_APP_ID)?;
        }
        (false, BENCHMARK_APP_ID) => {}
        (true, ACCOUNT_APP_ID) => {}
        (true, 0) => {
            let populated: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%')",
                [],
                |row| row.get(0),
            )?;
            if populated {
                return Err("account API requires its own SQLite database".into());
            }
            tx.pragma_update(None, "application_id", ACCOUNT_APP_ID)?;
        }
        _ => return Err("SQLite database belongs to a different application mode".into()),
    }
    if account_api {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS accounts (
                 username TEXT PRIMARY KEY NOT NULL,
                 password_hash TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS account_sessions (
                 device_id TEXT PRIMARY KEY NOT NULL,
                 username TEXT NOT NULL REFERENCES accounts(username),
                 token_hash BLOB NOT NULL UNIQUE,
                 expires_at_ms INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS account_sessions_by_username
                 ON account_sessions(username);
             CREATE TABLE IF NOT EXISTS conversation_reads (
                 username TEXT NOT NULL,
                 peer TEXT NOT NULL,
                 read_through_id INTEGER NOT NULL,
                 PRIMARY KEY (username, peer)
             );
             CREATE TABLE IF NOT EXISTS account_read_state (
                 username TEXT PRIMARY KEY NOT NULL,
                 version INTEGER NOT NULL
             );",
        )?;
        groups::initialize(&tx)?;
        social::initialize(&tx)?;
        moments::initialize(&tx)?;
        profile::initialize(&tx)?;
        account_features::initialize(&tx)?;
        calls::initialize(&tx)?;
    }
    tx.commit()?;
    Ok(())
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/register", post(register))
        .route("/api/v1/login", post(login))
        .route("/api/v1/logout", post(logout))
        .route("/api/v1/session", get(current_session))
        .route("/api/v1/messages", post(send).get(inbox))
        .route("/api/v1/conversations", get(conversations))
        .route("/api/v1/conversations/{peer}/messages", get(history))
        .route(
            "/api/v1/conversations/{peer}/messages/{message_id}",
            get(message_details),
        )
        .route("/api/v1/conversations/{peer}/read", post(mark_read))
        .route("/api/v1/sync", get(sync))
        .route("/api/v1/acks", post(ack))
        .route("/api/v1/live", get(live))
        .merge(groups::routes())
        .merge(social::routes())
        .merge(moments::routes())
        .merge(profile::routes())
        .merge(account_features::routes())
        .merge(attachments::routes())
        .merge(calls::routes())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Registration {
    username: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Login {
    username: String,
    password: String,
    device_id: Option<String>,
}

struct Session {
    username: String,
    device_id: String,
    expires_at_ms: i64,
}

pub(super) struct LiveGuard {
    db: Arc<DatabasePool>,
    digest: [u8; 32],
}

impl LiveGuard {
    pub(super) async fn active(&self) -> bool {
        resolve(self.db.clone(), self.digest).await.is_ok()
    }
}

fn invalid_credentials() -> ApiError {
    ApiError(
        StatusCode::UNAUTHORIZED,
        "invalid credentials or session".into(),
    )
}

fn bad_request(message: &str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, message.into())
}

fn internal() -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "account storage error".into(),
    )
}

pub(super) fn validate_username(username: &str) -> bool {
    (3..=32).contains(&username.len())
        && username
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn hex_id(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn random_bytes<const N: usize>() -> Result<[u8; N], ApiError> {
    let mut bytes = [0; N];
    getrandom::getrandom(&mut bytes).map_err(|_| internal())?;
    Ok(bytes)
}

fn digest_token(token: &str) -> Result<[u8; 32], ApiError> {
    if !hex_id(token, 64) {
        return Err(invalid_credentials());
    }
    Ok(Sha256::digest(token.as_bytes()).into())
}

fn token_digest(headers: &HeaderMap) -> Result<[u8; 32], ApiError> {
    let header = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(invalid_credentials)?;
    let (scheme, token) = header.split_once(' ').ok_or_else(invalid_credentials)?;
    if !scheme.eq_ignore_ascii_case("Bearer") {
        return Err(invalid_credentials());
    }
    digest_token(token)
}

async fn with_db<T: Send + 'static>(
    db: Arc<DatabasePool>,
    work: impl FnOnce(&mut Connection) -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(move || {
        let mut conn = db.next().lock().map_err(|_| internal())?;
        work(&mut conn)
    })
    .await
    .map_err(|_| internal())?
}

async fn password_work<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    let permit = HASH_SLOTS.try_acquire().map_err(|_| {
        ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "password service busy".into(),
        )
    })?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        work()
    })
    .await
    .map_err(|_| internal())?
}

async fn register(
    State(state): State<AppState>,
    Json(input): Json<Registration>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if !validate_username(&input.username) || !(6..=256).contains(&input.password.len()) {
        return Err(bad_request(
            "username must be 3-32 lowercase letters, digits or underscores; password must be 6-256 bytes",
        ));
    }
    let password_hash = password_work(move || {
        let salt = SaltString::encode_b64(&random_bytes::<16>()?).map_err(|_| internal())?;
        Argon2::default()
            .hash_password(input.password.as_bytes(), &salt)
            .map(|hash| hash.to_string())
            .map_err(|_| internal())
    })
    .await?;
    let username = input.username;
    let created = with_db(state.db, move |conn| {
        let inserted = conn
            .execute(
                "INSERT INTO accounts(username, password_hash) VALUES (?1, ?2)
                 ON CONFLICT(username) DO NOTHING",
                params![username, password_hash],
            )
            .map_err(|_| internal())?;
        Ok((inserted, username))
    })
    .await?;
    if created.0 == 0 {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "username already registered".into(),
        ));
    }
    Ok((StatusCode::CREATED, Json(json!({"username": created.1}))))
}

async fn login(
    State(state): State<AppState>,
    Json(input): Json<Login>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !validate_username(&input.username) || !(6..=256).contains(&input.password.len()) {
        return Err(invalid_credentials());
    }
    if input.device_id.as_ref().is_some_and(|id| !hex_id(id, 32)) {
        return Err(bad_request("invalid device_id"));
    }
    let username = input.username;
    let lookup = username.clone();
    let hash = with_db(state.db.clone(), move |conn| {
        conn.query_row(
            "SELECT password_hash FROM accounts WHERE username = ?1",
            [lookup],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|_| internal())?
        .ok_or_else(invalid_credentials)
    })
    .await?;
    password_work(move || {
        let hash = PasswordHash::new(&hash).map_err(|_| internal())?;
        Argon2::default()
            .verify_password(input.password.as_bytes(), &hash)
            .map_err(|_| invalid_credentials())
    })
    .await?;
    let token = hex::encode(random_bytes::<32>()?);
    let digest = Sha256::digest(token.as_bytes()).to_vec();
    let expires_at_ms = now_ms() + SESSION_MS;
    let (device_id, username) = with_db(state.db, move |conn| {
        let device_id = match input.device_id {
            Some(id) => {
                let updated = conn
                    .execute(
                        "UPDATE account_sessions SET token_hash = ?1, expires_at_ms = ?2
                         WHERE device_id = ?3 AND username = ?4",
                        params![digest, expires_at_ms, id, username],
                    )
                    .map_err(|_| internal())?;
                if updated == 0 {
                    return Err(invalid_credentials());
                }
                id
            }
            None => {
                let id = hex::encode(random_bytes::<16>()?);
                conn.execute(
                    "INSERT INTO account_sessions(device_id, username, token_hash, expires_at_ms)
                     VALUES (?1, ?2, ?3, ?4)",
                    params![id, username, digest, expires_at_ms],
                )
                .map_err(|_| internal())?;
                id
            }
        };
        Ok((device_id, username))
    })
    .await?;
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    Ok((
        headers,
        Json(json!({
            "username": username, "device_id": device_id,
            "access_token": token, "expires_at_ms": expires_at_ms
        })),
    ))
}

async fn resolve(db: Arc<DatabasePool>, digest: [u8; 32]) -> Result<Session, ApiError> {
    with_db(db, move |conn| {
        conn.query_row(
            "SELECT username, device_id, expires_at_ms FROM account_sessions
             WHERE token_hash = ?1 AND expires_at_ms > ?2",
            params![digest.as_slice(), now_ms()],
            |row| {
                Ok(Session {
                    username: row.get(0)?,
                    device_id: row.get(1)?,
                    expires_at_ms: row.get(2)?,
                })
            },
        )
        .optional()
        .map_err(|_| internal())?
        .ok_or_else(invalid_credentials)
    })
    .await
}

async fn session(state: &AppState, headers: &HeaderMap) -> Result<Session, ApiError> {
    resolve(state.db.clone(), token_digest(headers)?).await
}

/// Bearer header first; media `<img src>` may pass `?access_token=` instead.
async fn session_for_media(
    state: &AppState,
    headers: &HeaderMap,
    access_token: Option<&str>,
) -> Result<Session, ApiError> {
    if headers.contains_key(header::AUTHORIZATION) {
        return session(state, headers).await;
    }
    let token = access_token
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(invalid_credentials)?;
    resolve(state.db.clone(), digest_token(token)?).await
}

async fn current_session(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let session = session(&state, &headers).await?;
    Ok(Json(json!({
        "username": session.username,
        "device_id": session.device_id,
        "expires_at_ms": session.expires_at_ms
    })))
}

async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Result<StatusCode, ApiError> {
    let digest = token_digest(&headers)?;
    let updated = with_db(state.db, move |conn| {
        conn.execute(
            "UPDATE account_sessions SET expires_at_ms = 0
             WHERE token_hash = ?1 AND expires_at_ms > ?2",
            params![digest.as_slice(), now_ms()],
        )
        .map_err(|_| internal())
    })
    .await?;
    if updated == 0 {
        return Err(invalid_credentials());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Outgoing {
    recipient_id: String,
    client_msg_id: String,
    #[serde(default)]
    body: String,
    attachment_id: Option<String>,
    reply_to_id: Option<i64>,
}

async fn send(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Outgoing>,
) -> Result<Json<Value>, ApiError> {
    let session = session(&state, &headers).await?;
    if !validate_username(&input.recipient_id) {
        return Err(bad_request("invalid recipient_id"));
    }
    let recipient = input.recipient_id.clone();
    let exists: bool = with_db(state.db.clone(), move |conn| {
        conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM accounts WHERE username = ?1)",
            [recipient],
            |row| row.get(0),
        )
        .map_err(|_| internal())
    })
    .await?;
    if !exists {
        return Err(ApiError(
            StatusCode::NOT_FOUND,
            "recipient not found".into(),
        ));
    }
    let owner = session.username.clone();
    let attachment_json = if let Some(id) = input.attachment_id {
        with_db(state.db.clone(), move |conn| {
            attachments::owned_metadata(conn, Some(&id), &owner)
        })
        .await?
    } else {
        None
    };
    send_message(
        State(state),
        Json(SendRequest {
            sender_id: session.username,
            recipient_id: input.recipient_id,
            client_msg_id: input.client_msg_id,
            body: input.body,
            attachment_json,
            reply_to_id: input.reply_to_id,
        }),
    )
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InboxQuery {
    after: Option<i64>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HistoryPage {
    before: Option<i64>,
    limit: Option<usize>,
}

impl HistoryPage {
    fn bounds(&self) -> Result<(i64, usize), ApiError> {
        match (self.before, self.limit.unwrap_or(50)) {
            (Some(before), _) if before <= 0 => Err(bad_request("before must be positive")),
            (_, limit) if !(1..=100).contains(&limit) => Err(bad_request("limit must be 1-100")),
            (before, limit) => Ok((before.map_or(i64::MAX, |id| id - 1), limit)),
        }
    }
}

#[derive(Serialize)]
struct Conversation {
    peer: String,
    last_message: Message,
    unread_count: i64,
    read_through_id: i64,
    avatar: Option<attachments::Metadata>,
}

async fn conversations(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(page): Query<HistoryPage>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    let (ceiling, limit) = page.bounds()?;
    let (mut items, version) = with_db(state.db, move |conn| {
        let tx = conn.transaction().map_err(|_| internal())?;
        let version = read_state_version(&tx, &username)?;
        let mut stmt = tx
            .prepare(
                "WITH latest AS (
                     SELECT peer, MAX(id) AS last_id
                     FROM (
                         SELECT recipient_id AS peer, server_msg_id AS id FROM messages
                         WHERE sender_id = ?1
                         UNION ALL
                         SELECT sender_id AS peer, server_msg_id AS id FROM messages
                         WHERE recipient_id = ?1 AND sender_id != ?1
                     )
                     GROUP BY peer HAVING MAX(id) <= ?2
                 )
                 SELECT latest.peer, m.server_msg_id, m.sender_id, m.recipient_id,
                        m.client_msg_id, m.body, m.created_at_ms, m.attachment_json, m.reply_to_id,
                        (SELECT COUNT(*) FROM messages unread
                         WHERE unread.sender_id = latest.peer AND unread.recipient_id = ?1
                           AND latest.peer != ?1
                           AND unread.server_msg_id > COALESCE(r.read_through_id, 0)),
                        COALESCE(r.read_through_id, 0),
                        av.metadata
                 FROM latest JOIN messages m ON m.server_msg_id = latest.last_id
                 LEFT JOIN conversation_reads r ON r.username = ?1 AND r.peer = latest.peer
                 LEFT JOIN account_profiles p ON p.username = latest.peer
                 LEFT JOIN attachments av ON av.id = p.avatar_attachment_id
                 ORDER BY latest.last_id DESC LIMIT ?3",
            )
            .map_err(|_| internal())?;
        let rows = stmt
            .query_map(params![username, ceiling, (limit + 1) as i64], |row| {
                Ok(Conversation {
                    peer: row.get(0)?,
                    last_message: Message::from_row(row, 1)?,
                    unread_count: row.get(9)?,
                    read_through_id: row.get(10)?,
                    avatar: attachments::read_metadata(row, 11)?,
                })
            })
            .map_err(|_| internal())?;
        let items = rows
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())?;
        Ok((items, version))
    })
    .await?;
    let more = items.len() > limit;
    items.truncate(limit);
    let next_before = items
        .last()
        .filter(|_| more)
        .map(|item| item.last_message.server_msg_id);
    Ok(Json(json!({
        "conversations": items,
        "next_before": next_before,
        "read_state_version": version
    })))
}

async fn history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(peer): Path<String>,
    Query(page): Query<HistoryPage>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    if !validate_username(&peer) {
        return Err(bad_request("invalid peer"));
    }
    let (ceiling, limit) = page.bounds()?;
    let response_peer = peer.clone();
    let mut items = with_db(state.db, move |conn| {
        let mut stmt = conn
            .prepare(
                "SELECT server_msg_id, sender_id, recipient_id, client_msg_id, body, created_at_ms, attachment_json, reply_to_id
                 FROM messages
                 WHERE server_msg_id <= ?3 AND (
                     (sender_id = ?1 AND recipient_id = ?2)
                     OR (sender_id = ?2 AND recipient_id = ?1)
                 )
                 ORDER BY server_msg_id DESC LIMIT ?4",
            )
            .map_err(|_| internal())?;
        let rows = stmt
            .query_map(
                params![username, peer, ceiling, (limit + 1) as i64],
                |row| Message::from_row(row, 0),
            )
            .map_err(|_| internal())?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())
    })
    .await?;
    let more = items.len() > limit;
    items.truncate(limit);
    let next_before = items
        .last()
        .filter(|_| more)
        .map(|message| message.server_msg_id);
    Ok(Json(json!({
        "peer": response_peer, "messages": items, "next_before": next_before
    })))
}

async fn message_details(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((peer, message_id)): Path<(String, i64)>,
) -> Result<Json<Message>, ApiError> {
    let username = session(&state, &headers).await?.username;
    if !validate_username(&peer) {
        return Err(bad_request("invalid peer"));
    }
    let message = with_db(state.db, move |conn| {
        conn.query_row(
            "SELECT server_msg_id, sender_id, recipient_id, client_msg_id, body, created_at_ms, attachment_json, reply_to_id
             FROM messages WHERE server_msg_id = ?3 AND (
                 (sender_id = ?1 AND recipient_id = ?2)
                 OR (sender_id = ?2 AND recipient_id = ?1)
             )",
            params![username, peer, message_id],
            |row| Message::from_row(row, 0),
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
struct MarkRead {
    server_msg_id: i64,
}

fn read_state_version(conn: &Connection, username: &str) -> Result<i64, ApiError> {
    conn.query_row(
        "SELECT COALESCE((SELECT version FROM account_read_state WHERE username = ?1), 0)",
        [username],
        |row| row.get(0),
    )
    .map_err(|_| internal())
}

async fn mark_read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(peer): Path<String>,
    Json(input): Json<MarkRead>,
) -> Result<Json<Value>, ApiError> {
    let username = session(&state, &headers).await?.username;
    if !validate_username(&peer) || peer == username || input.server_msg_id <= 0 {
        return Err(bad_request("invalid peer or message ID"));
    }
    let notify_user = username.clone();
    let (marker, version, changed) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let received: bool = tx
            .query_row(
                "SELECT EXISTS (
                     SELECT 1 FROM messages
                     WHERE server_msg_id = ?1 AND sender_id = ?2 AND recipient_id = ?3
                 )",
                params![input.server_msg_id, peer, username],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if !received {
            return Err(ApiError(
                StatusCode::NOT_FOUND,
                "incoming message not found in this conversation".into(),
            ));
        }
        let changed = tx
            .execute(
                "INSERT INTO conversation_reads(username, peer, read_through_id)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(username, peer) DO UPDATE SET read_through_id = excluded.read_through_id
                 WHERE excluded.read_through_id > conversation_reads.read_through_id",
                params![username, peer, input.server_msg_id],
            )
            .map_err(|_| internal())?
            > 0;
        if changed {
            tx.execute(
                "INSERT INTO account_read_state(username, version) VALUES (?1, 1)
                 ON CONFLICT(username) DO UPDATE SET version = account_read_state.version + 1",
                [&username],
            )
            .map_err(|_| internal())?;
        }
        let marker: i64 = tx
            .query_row(
                "SELECT read_through_id FROM conversation_reads WHERE username = ?1 AND peer = ?2",
                params![username, peer],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        let version = read_state_version(&tx, &username)?;
        tx.commit().map_err(|_| internal())?;
        Ok((marker, version, changed))
    })
    .await?;
    if changed {
        state.live.notify(&notify_user);
    }
    Ok(Json(json!({
        "read_through_id": marker,
        "read_state_version": version
    })))
}

async fn inbox(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<InboxQuery>,
) -> Result<Json<Value>, ApiError> {
    let session = session(&state, &headers).await?;
    list_messages(
        State(state),
        Query(ListQuery {
            recipient_id: session.username,
            after: query.after,
            limit: query.limit,
        }),
    )
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PageQuery {
    limit: Option<i64>,
    policy: Option<String>,
}

async fn sync(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<PageQuery>,
) -> Result<Json<Value>, ApiError> {
    let session = session(&state, &headers).await?;
    let db = state.db.clone();
    let username = session.username;
    let mut response = sync_device_page(
        state,
        SyncQuery {
            recipient_id: username.clone(),
            device_id: session.device_id,
            limit: query.limit,
            policy: query.policy,
        },
        None,
    )
    .await?;
    let version = with_db(db, move |conn| read_state_version(conn, &username)).await?;
    response.0["read_state_version"] = json!(version);
    Ok(response)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ack {
    server_msg_id: i64,
}

async fn ack(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Ack>,
) -> Result<Json<Value>, ApiError> {
    let session = session(&state, &headers).await?;
    acknowledge_device(
        State(state),
        Json(AckRequest {
            recipient_id: session.username,
            device_id: session.device_id,
            server_msg_id: input.server_msg_id,
        }),
    )
    .await
}

async fn live(
    State(state): State<AppState>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    let digest = token_digest(&headers)?;
    let session = resolve(state.db.clone(), digest).await?;
    let guard = LiveGuard {
        db: state.db,
        digest,
    };
    Ok(upgrade
        .max_frame_size(1024)
        .max_message_size(1024)
        .on_upgrade(move |socket| {
            let subscription = state.live.subscribe(session.username);
            live_socket(socket, subscription, Some(guard))
        }))
}
