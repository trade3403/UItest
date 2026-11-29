mod auth;

use auth::attachments;

use axum::{
    extract::{
        ws::{Message as WsMessage, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Query, Request, State,
    },
    http::{header, HeaderValue, Method, StatusCode, Uri},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::TcpListener,
    sync::watch,
    time::{interval_at, timeout, Instant as TokioInstant},
};

const MAX_BODY_BYTES: usize = 48 * 1024;
const MAX_ID_BYTES: usize = 128;
const DEFAULT_LISTEN: &str = "127.0.0.1:8787";

#[derive(Clone)]
struct AppState {
    db: Arc<DatabasePool>,
    account_api: bool,
    watermark_receipts: bool,
    metrics: Arc<ServerMetrics>,
    live: Arc<LiveNotifications>,
    /// On-disk root for attachment bytes. SQLite only stores metadata + URL/path.
    media_root: PathBuf,
}

struct DatabasePool {
    connections: Vec<Mutex<Connection>>,
    next_connection: std::sync::atomic::AtomicUsize,
}

impl DatabasePool {
    fn new(connections: Vec<Connection>) -> Self {
        Self {
            connections: connections.into_iter().map(Mutex::new).collect(),
            next_connection: std::sync::atomic::AtomicUsize::new(0),
        }
    }

    fn next(&self) -> &Mutex<Connection> {
        let index = self.next_connection.fetch_add(1, Ordering::Relaxed) % self.connections.len();
        &self.connections[index]
    }

    fn len(&self) -> usize {
        self.connections.len()
    }
}

#[derive(Default)]
struct OperationMetrics {
    calls: AtomicU64,
    lock_wait_total_us: AtomicU64,
    lock_wait_max_us: AtomicU64,
    lock_hold_total_us: AtomicU64,
    lock_hold_max_us: AtomicU64,
}

impl OperationMetrics {
    fn record(&self, lock_wait: Duration, lock_hold: Duration) {
        let wait_us = lock_wait.as_micros().min(u64::MAX as u128) as u64;
        let hold_us = lock_hold.as_micros().min(u64::MAX as u128) as u64;
        self.calls.fetch_add(1, Ordering::Relaxed);
        self.lock_wait_total_us
            .fetch_add(wait_us, Ordering::Relaxed);
        self.lock_wait_max_us.fetch_max(wait_us, Ordering::Relaxed);
        self.lock_hold_total_us
            .fetch_add(hold_us, Ordering::Relaxed);
        self.lock_hold_max_us.fetch_max(hold_us, Ordering::Relaxed);
    }

    fn reset(&self) {
        self.calls.store(0, Ordering::Relaxed);
        self.lock_wait_total_us.store(0, Ordering::Relaxed);
        self.lock_wait_max_us.store(0, Ordering::Relaxed);
        self.lock_hold_total_us.store(0, Ordering::Relaxed);
        self.lock_hold_max_us.store(0, Ordering::Relaxed);
    }

    fn snapshot(&self) -> Value {
        json!({
            "calls": self.calls.load(Ordering::Relaxed),
            "lock_wait_total_us": self.lock_wait_total_us.load(Ordering::Relaxed),
            "lock_wait_max_us": self.lock_wait_max_us.load(Ordering::Relaxed),
            "lock_hold_total_us": self.lock_hold_total_us.load(Ordering::Relaxed),
            "lock_hold_max_us": self.lock_hold_max_us.load(Ordering::Relaxed),
        })
    }
}

#[derive(Default)]
struct ServerMetrics {
    send: OperationMetrics,
    list: OperationMetrics,
    sync: OperationMetrics,
    ack: OperationMetrics,
}

impl ServerMetrics {
    fn reset(&self) {
        self.send.reset();
        self.list.reset();
        self.sync.reset();
        self.ack.reset();
    }

    fn snapshot(&self) -> Value {
        json!({
            "send": self.send.snapshot(),
            "list": self.list.snapshot(),
            "sync": self.sync.snapshot(),
            "ack": self.ack.snapshot(),
        })
    }
}

#[derive(Deserialize)]
struct SendRequest {
    #[serde(skip)]
    reply_to_id: Option<i64>,
    #[serde(skip)]
    attachment_json: Option<String>,
    sender_id: String,
    recipient_id: String,
    client_msg_id: String,
    body: String,
}

#[derive(Deserialize)]
struct ListQuery {
    recipient_id: String,
    after: Option<i64>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
struct SyncQuery {
    recipient_id: String,
    device_id: String,
    limit: Option<i64>,
    policy: Option<String>,
}

#[derive(Deserialize)]
struct SyncAdvanceRequest {
    #[serde(flatten)]
    sync: SyncQuery,
    ack_through: Option<i64>,
}

#[derive(Deserialize)]
struct AckRequest {
    recipient_id: String,
    device_id: String,
    server_msg_id: i64,
}

#[derive(Serialize)]
struct Message {
    #[serde(skip_serializing_if = "Option::is_none")]
    reply_to_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    attachment: Option<attachments::Metadata>,
    server_msg_id: i64,
    sender_id: String,
    recipient_id: String,
    client_msg_id: String,
    body: String,
    created_at_ms: i64,
}

impl Message {
    fn from_row(row: &rusqlite::Row<'_>, offset: usize) -> rusqlite::Result<Self> {
        Ok(Self {
            server_msg_id: row.get(offset)?,
            sender_id: row.get(offset + 1)?,
            recipient_id: row.get(offset + 2)?,
            client_msg_id: row.get(offset + 3)?,
            body: row.get(offset + 4)?,
            created_at_ms: row.get(offset + 5)?,
            attachment: attachments::read_metadata(row, offset + 6)?,
            reply_to_id: row.get(offset + 7)?,
        })
    }
}

struct ApiError(StatusCode, String);

#[derive(Debug)]
enum StoreError {
    Sql(rusqlite::Error),
    IdempotencyConflict,
    ReplyTargetNotFound,
    AckNotDelivered,
    Internal(String),
}

impl From<rusqlite::Error> for StoreError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Sql(value)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn validate(input: &SendRequest) -> Result<(), ApiError> {
    validate_reply_id(input.reply_to_id)?;
    for (field, value) in [
        ("sender_id", &input.sender_id),
        ("recipient_id", &input.recipient_id),
        ("client_msg_id", &input.client_msg_id),
    ] {
        if value.trim().is_empty() || value.len() > MAX_ID_BYTES {
            return Err(ApiError(
                StatusCode::BAD_REQUEST,
                format!("{field} must be 1..={MAX_ID_BYTES} UTF-8 bytes"),
            ));
        }
    }
    if (input.body.is_empty() && input.attachment_json.is_none())
        || input.body.len() > MAX_BODY_BYTES
    {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            format!(
                "body must fit in {MAX_BODY_BYTES} bytes and may be empty only with an attachment"
            ),
        ));
    }
    Ok(())
}

fn validate_reply_id(reply_to_id: Option<i64>) -> Result<(), ApiError> {
    if reply_to_id.is_some_and(|id| id <= 0) {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "reply_to_id must be positive".into(),
        ));
    }
    Ok(())
}

fn message_not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "message not found".into())
}

fn store_message(conn: &mut Connection, input: &SendRequest) -> Result<(i64, bool), StoreError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let inserted = tx.execute(
        "INSERT INTO messages (sender_id, recipient_id, client_msg_id, body, created_at_ms, attachment_json, reply_to_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(sender_id, client_msg_id) DO NOTHING",
        params![
            input.sender_id,
            input.recipient_id,
            input.client_msg_id,
            input.body,
            now_ms(),
            input.attachment_json,
            input.reply_to_id
        ],
    )? == 1;
    let (id, recipient, body, attachment, reply_to_id) = tx.query_row(
        "SELECT server_msg_id, recipient_id, body, attachment_json, reply_to_id FROM messages
         WHERE sender_id = ?1 AND client_msg_id = ?2",
        params![input.sender_id, input.client_msg_id],
        |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<i64>>(4)?,
            ))
        },
    )?;
    if !inserted
        && (recipient != input.recipient_id
            || body != input.body
            || attachment != input.attachment_json
            || reply_to_id != input.reply_to_id)
    {
        return Err(StoreError::IdempotencyConflict);
    }
    if let Some(reply_to_id) = input.reply_to_id.filter(|_| inserted) {
        let visible: bool = tx.query_row(
            "SELECT EXISTS (
                 SELECT 1 FROM messages WHERE server_msg_id = ?1 AND server_msg_id < ?2 AND (
                     (sender_id = ?3 AND recipient_id = ?4)
                     OR (sender_id = ?4 AND recipient_id = ?3)
                 )
             )",
            params![reply_to_id, id, input.sender_id, input.recipient_id],
            |row| row.get(0),
        )?;
        if !visible {
            return Err(StoreError::ReplyTargetNotFound);
        }
    }
    tx.commit()?;
    Ok((id, inserted))
}

fn ensure_device_cursor(
    tx: &Transaction<'_>,
    recipient_id: &str,
    device_id: &str,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO device_cursors (recipient_id, device_id, ack_cursor, updated_at_ms)
         VALUES (?1, ?2, 0, ?3) ON CONFLICT(recipient_id, device_id) DO NOTHING",
        params![recipient_id, device_id, now_ms()],
    )?;
    Ok(())
}

fn sync_messages(
    conn: &mut Connection,
    recipient_id: &str,
    device_id: &str,
    limit: i64,
    adaptive: bool,
    watermark_receipts: bool,
    ack_through: Option<i64>,
) -> Result<(i64, Vec<Message>, i64, bool), StoreError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_device_cursor(&tx, recipient_id, device_id)?;
    if let Some(server_msg_id) = ack_through {
        acknowledge_in_transaction(
            &tx,
            recipient_id,
            device_id,
            server_msg_id,
            watermark_receipts,
        )?;
    }
    let cursor = tx.query_row(
        "SELECT ack_cursor FROM device_cursors WHERE recipient_id = ?1 AND device_id = ?2",
        params![recipient_id, device_id],
        |row| row.get::<_, i64>(0),
    )?;
    let (backlog, oldest_created_at): (i64, Option<i64>) = tx.query_row(
        "SELECT COUNT(*), MIN(created_at_ms) FROM messages
         WHERE recipient_id = ?1 AND server_msg_id > ?2",
        params![recipient_id, cursor],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let effective_limit = if adaptive {
        adaptive_batch_limit(
            backlog,
            oldest_created_at.map(|t| now_ms() - t).unwrap_or(0),
            limit,
        )
    } else {
        limit
    };
    let has_more = backlog > effective_limit;
    let messages = {
        let mut stmt = tx.prepare(
            "SELECT server_msg_id, sender_id, recipient_id, client_msg_id, body, created_at_ms, attachment_json, reply_to_id
             FROM messages WHERE recipient_id = ?1 AND server_msg_id > ?2
             ORDER BY server_msg_id ASC LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![recipient_id, cursor, effective_limit], |row| {
            Message::from_row(row, 0)
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    if let Some(last_message) = messages.last() {
        if watermark_receipts {
            tx.execute(
                "UPDATE device_cursors
                 SET delivered_through = MAX(delivered_through, ?3), updated_at_ms = ?4
                 WHERE recipient_id = ?1 AND device_id = ?2",
                params![
                    recipient_id,
                    device_id,
                    last_message.server_msg_id,
                    now_ms()
                ],
            )?;
        } else {
            for message in &messages {
                tx.execute(
                    "INSERT INTO device_deliveries (recipient_id, device_id, server_msg_id, delivered_at_ms)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(recipient_id, device_id, server_msg_id) DO NOTHING",
                    params![recipient_id, device_id, message.server_msg_id, now_ms()],
                )?;
            }
        }
    }
    tx.commit()?;
    Ok((cursor, messages, effective_limit, has_more))
}

fn acknowledge(
    conn: &mut Connection,
    recipient_id: &str,
    device_id: &str,
    server_msg_id: i64,
    watermark_receipts: bool,
) -> Result<(i64, bool), StoreError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_device_cursor(&tx, recipient_id, device_id)?;
    let result = acknowledge_in_transaction(
        &tx,
        recipient_id,
        device_id,
        server_msg_id,
        watermark_receipts,
    )?;
    tx.commit()?;
    Ok(result)
}

fn acknowledge_in_transaction(
    tx: &Transaction<'_>,
    recipient_id: &str,
    device_id: &str,
    server_msg_id: i64,
    watermark_receipts: bool,
) -> Result<(i64, bool), StoreError> {
    let (current, delivered_through): (i64, i64) = tx.query_row(
        "SELECT ack_cursor, delivered_through FROM device_cursors
         WHERE recipient_id = ?1 AND device_id = ?2",
        params![recipient_id, device_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if server_msg_id <= current {
        return Ok((current, true));
    }
    if watermark_receipts {
        // Server IDs are global, so a recipient queue may contain gaps. Require an
        // actual message for this recipient as well as a returned-page watermark.
        let belongs_to_recipient: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM messages WHERE recipient_id = ?1 AND server_msg_id = ?2)",
            params![recipient_id, server_msg_id],
            |row| row.get(0),
        )?;
        if server_msg_id > delivered_through || !belongs_to_recipient {
            return Err(StoreError::AckNotDelivered);
        }
    } else {
        let was_delivered: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM device_deliveries
             WHERE recipient_id = ?1 AND device_id = ?2 AND server_msg_id = ?3)",
            params![recipient_id, device_id, server_msg_id],
            |row| row.get(0),
        )?;
        if !was_delivered {
            return Err(StoreError::AckNotDelivered);
        }
    }
    tx.execute(
        "UPDATE device_cursors SET ack_cursor = ?3, updated_at_ms = ?4
         WHERE recipient_id = ?1 AND device_id = ?2",
        params![recipient_id, device_id, server_msg_id, now_ms()],
    )?;
    tx.execute(
        "DELETE FROM device_deliveries
         WHERE recipient_id = ?1 AND device_id = ?2 AND server_msg_id <= ?3",
        params![recipient_id, device_id, server_msg_id],
    )?;
    Ok((server_msg_id, false))
}

fn validate_device_fields(recipient_id: &str, device_id: &str) -> Result<(), ApiError> {
    if recipient_id.trim().is_empty()
        || recipient_id.len() > MAX_ID_BYTES
        || device_id.trim().is_empty()
        || device_id.len() > MAX_ID_BYTES
    {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            format!("recipient_id and device_id must be 1..={MAX_ID_BYTES} UTF-8 bytes"),
        ));
    }
    Ok(())
}

fn store_error_to_api(error: StoreError) -> ApiError {
    match error {
        StoreError::IdempotencyConflict => ApiError(
            StatusCode::CONFLICT,
            "client_msg_id was already used with different message data".into(),
        ),
        StoreError::ReplyTargetNotFound => message_not_found(),
        StoreError::AckNotDelivered => ApiError(
            StatusCode::CONFLICT,
            "device cannot acknowledge a message that was not delivered to it".into(),
        ),
        StoreError::Sql(error) => ApiError(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()),
        StoreError::Internal(message) => ApiError(StatusCode::INTERNAL_SERVER_ERROR, message),
    }
}

fn cors_origin_allowed(origin: &str) -> bool {
    let Ok(uri) = origin.parse::<Uri>() else {
        return false;
    };
    if uri.query().is_some() {
        return false;
    }
    if !uri.path().is_empty() && uri.path() != "/" {
        return false;
    }
    let scheme = uri.scheme_str().unwrap_or("");
    let Some(host) = uri.host() else {
        return false;
    };
    if host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1" || host == "::1" {
        return scheme == "http" || scheme == "https";
    }
    scheme == "https" && host.eq_ignore_ascii_case("g.aikissgo.com")
}

fn apply_cors_headers(res: &mut Response, origin: Option<&str>) {
    let Some(origin) = origin else {
        return;
    };
    if let Ok(value) = HeaderValue::from_str(origin) {
        res.headers_mut()
            .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
    }
    res.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, DELETE, OPTIONS"),
    );
    res.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type, Accept"),
    );
    res.headers_mut().insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("86400"),
    );
    res.headers_mut()
        .insert(header::VARY, HeaderValue::from_static("Origin"));
}

async fn cors_middleware(req: Request, next: Next) -> Response {
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .filter(|value| cors_origin_allowed(value))
        .map(str::to_owned);
    if req.method() == Method::OPTIONS {
        let mut res = StatusCode::NO_CONTENT.into_response();
        apply_cors_headers(&mut res, origin.as_deref());
        return res;
    }
    let mut res = next.run(req).await;
    apply_cors_headers(&mut res, origin.as_deref());
    res
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "globalchat-rust-server-test",
        "environment": "experimental-test-only",
        "mode": if state.account_api { "account" } else { "benchmark" },
        "client_integrated": false,
        "client_integration_status": "not_connected",
        "protocol_stable": false,
        "receipt_mode": if state.watermark_receipts { "watermark" } else { "legacy" },
        "database_connections": state.db.len()
    }))
}

async fn diagnostics(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "operations": state.metrics.snapshot(),
        "test_only": true
    }))
}

async fn reset_diagnostics(State(state): State<AppState>) -> Json<Value> {
    state.metrics.reset();
    Json(json!({
        "reset": true,
        "test_only": true
    }))
}

#[derive(Default)]
struct LiveNotifications {
    recipients: Mutex<HashMap<String, watch::Sender<u64>>>,
}

struct LiveSubscription {
    live: Arc<LiveNotifications>,
    recipient_id: String,
    receiver: Option<watch::Receiver<u64>>,
}

impl LiveNotifications {
    fn subscribe(self: &Arc<Self>, recipient_id: String) -> LiveSubscription {
        let mut recipients = self.recipients.lock().expect("notification registry lock");
        let sender = recipients.entry(recipient_id.clone()).or_insert_with(|| {
            let (sender, _) = watch::channel(0);
            sender
        });
        LiveSubscription {
            live: self.clone(),
            recipient_id,
            receiver: Some(sender.subscribe()),
        }
    }

    fn notify(&self, recipient_id: &str) {
        let recipients = self.recipients.lock().expect("notification registry lock");
        if let Some(sender) = recipients.get(recipient_id) {
            sender.send_modify(|revision| *revision = revision.wrapping_add(1));
        }
    }
}

impl Drop for LiveSubscription {
    fn drop(&mut self) {
        let mut recipients = self
            .live
            .recipients
            .lock()
            .expect("notification registry lock");
        drop(self.receiver.take());
        if recipients
            .get(&self.recipient_id)
            .is_some_and(|sender| sender.receiver_count() == 0)
        {
            recipients.remove(&self.recipient_id);
        }
    }
}

#[derive(Deserialize)]
struct LiveQuery {
    recipient_id: String,
    device_id: String,
}

async fn live_upgrade(
    State(state): State<AppState>,
    Query(query): Query<LiveQuery>,
    upgrade: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    validate_device_fields(&query.recipient_id, &query.device_id)?;
    Ok(upgrade
        .max_frame_size(1024)
        .max_message_size(1024)
        .on_upgrade(move |socket| {
            live_socket(socket, state.live.subscribe(query.recipient_id), None)
        }))
}

async fn send_live(socket: &mut WebSocket, message: WsMessage) -> bool {
    matches!(
        timeout(Duration::from_secs(5), socket.send(message)).await,
        Ok(Ok(()))
    )
}

async fn live_socket(
    mut socket: WebSocket,
    mut subscription: LiveSubscription,
    guard: Option<auth::LiveGuard>,
) {
    let receiver = subscription.receiver.as_mut().expect("active subscription");
    if !send_live(&mut socket, WsMessage::Text(r#"{"type":"ready"}"#.into())).await {
        return;
    }
    let heartbeat_period = Duration::from_secs(15);
    let mut heartbeat = interval_at(TokioInstant::now() + heartbeat_period, heartbeat_period);
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut awaiting_pong = false;
    loop {
        tokio::select! {
            message = socket.recv() => match message {
                Some(Ok(WsMessage::Pong(_))) => awaiting_pong = false,
                Some(Ok(WsMessage::Ping(_))) => {}
                _ => break,
            },
            changed = receiver.changed() => {
                if changed.is_err() || !live_session_active(guard.as_ref()).await || !send_live(
                    &mut socket,
                    WsMessage::Text(r#"{"type":"sync_required"}"#.into()),
                ).await {
                    break;
                }
            },
            _ = heartbeat.tick() => {
                if awaiting_pong || !live_session_active(guard.as_ref()).await || !send_live(&mut socket, WsMessage::Ping(Default::default())).await {
                    break;
                }
                awaiting_pong = true;
            },
        }
    }
}

async fn live_session_active(guard: Option<&auth::LiveGuard>) -> bool {
    match guard {
        Some(guard) => guard.active().await,
        None => true,
    }
}

async fn send_message(
    State(state): State<AppState>,
    Json(input): Json<SendRequest>,
) -> Result<Json<Value>, ApiError> {
    validate(&input)?;
    let db = state.db.clone();
    let metrics = state.metrics.clone();
    let live = state.live.clone();
    let stored = tokio::task::spawn_blocking(move || {
        let lock_started = Instant::now();
        let mut conn = db
            .next()
            .lock()
            .map_err(|_| StoreError::Internal("database lock poisoned".into()))?;
        let lock_wait = lock_started.elapsed();
        let work_started = Instant::now();
        let result = store_message(&mut conn, &input);
        let lock_hold = work_started.elapsed();
        drop(conn);
        metrics.send.record(lock_wait, lock_hold);
        if matches!(&result, Ok((_, true))) {
            live.notify(&input.recipient_id);
        }
        result
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let (server_msg_id, inserted) = stored.map_err(store_error_to_api)?;

    // The transaction has committed before this ACK is returned.
    Ok(Json(json!({
        "accepted": true,
        "server_msg_id": server_msg_id,
        "duplicate_retry": !inserted,
        "test_only": true
    })))
}

async fn list_messages(
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
) -> Result<Json<Value>, ApiError> {
    if query.recipient_id.trim().is_empty() || query.recipient_id.len() > MAX_ID_BYTES {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "invalid recipient_id".into(),
        ));
    }
    let after = query.after.unwrap_or(0).max(0);
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let db = state.db.clone();
    let metrics = state.metrics.clone();
    let recipient = query.recipient_id;
    let messages = tokio::task::spawn_blocking(move || {
        let lock_started = Instant::now();
        let db = db
            .next()
            .lock()
            .map_err(|_| "database lock poisoned".to_string())?;
        let lock_wait = lock_started.elapsed();
        let work_started = Instant::now();
        let result = (|| -> Result<Vec<Message>, String> {
            let mut stmt = db
                .prepare(
                    "SELECT server_msg_id, sender_id, recipient_id, client_msg_id, body, created_at_ms, attachment_json, reply_to_id
                     FROM messages WHERE recipient_id = ?1 AND server_msg_id > ?2
                     ORDER BY server_msg_id ASC LIMIT ?3",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![recipient, after, limit], |row| { Message::from_row(row, 0) })
                .map_err(|e| e.to_string())?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| e.to_string())
        })();
        let lock_hold = work_started.elapsed();
        drop(db);
        metrics.list.record(lock_wait, lock_hold);
        result
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let next_after = messages_last_id(&messages, after);
    Ok(Json(json!({
        "messages": messages,
        "next_after": next_after,
        "test_only": true
    })))
}

async fn sync_device(
    State(state): State<AppState>,
    Query(query): Query<SyncQuery>,
) -> Result<Json<Value>, ApiError> {
    sync_device_page(state, query, None).await
}

async fn advance_device_sync(
    State(state): State<AppState>,
    Json(input): Json<SyncAdvanceRequest>,
) -> Result<Json<Value>, ApiError> {
    if input.ack_through.is_some_and(|id| id <= 0) {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "ack_through must be positive".into(),
        ));
    }
    sync_device_page(state, input.sync, input.ack_through).await
}

async fn sync_device_page(
    state: AppState,
    query: SyncQuery,
    ack_through: Option<i64>,
) -> Result<Json<Value>, ApiError> {
    validate_device_fields(&query.recipient_id, &query.device_id)?;
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let db = state.db.clone();
    let recipient_id = query.recipient_id;
    let device_id = query.device_id;
    let worker_recipient_id = recipient_id.clone();
    let worker_device_id = device_id.clone();
    let watermark_receipts = state.watermark_receipts;
    let metrics = state.metrics.clone();
    let adaptive = match query.policy.as_deref().unwrap_or("fixed") {
        "fixed" => false,
        "adaptive" => true,
        _ => {
            return Err(ApiError(
                StatusCode::BAD_REQUEST,
                "policy must be fixed or adaptive".into(),
            ));
        }
    };
    let result = tokio::task::spawn_blocking(move || {
        let lock_started = Instant::now();
        let mut db = db
            .next()
            .lock()
            .map_err(|_| StoreError::Internal("database lock poisoned".into()))?;
        let lock_wait = lock_started.elapsed();
        let work_started = Instant::now();
        let result = sync_messages(
            &mut db,
            &worker_recipient_id,
            &worker_device_id,
            limit,
            adaptive,
            watermark_receipts,
            ack_through,
        );
        let lock_hold = work_started.elapsed();
        drop(db);
        metrics.sync.record(lock_wait, lock_hold);
        result
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(store_error_to_api)?;
    let (ack_cursor, messages, batch_limit, has_more) = result;
    let next_ack_candidate = messages_last_id(&messages, ack_cursor);
    Ok(Json(json!({
        "recipient_id": recipient_id,
        "device_id": device_id,
        "ack_cursor": ack_cursor,
        "next_ack_candidate": next_ack_candidate,
        "has_more": has_more,
        "policy": if adaptive { "adaptive" } else { "fixed" },
        "batch_limit": batch_limit,
        "messages": messages,
        "test_only": true
    })))
}

async fn acknowledge_device(
    State(state): State<AppState>,
    Json(input): Json<AckRequest>,
) -> Result<Json<Value>, ApiError> {
    validate_device_fields(&input.recipient_id, &input.device_id)?;
    if input.server_msg_id <= 0 {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "server_msg_id must be positive".into(),
        ));
    }
    let db = state.db.clone();
    let watermark_receipts = state.watermark_receipts;
    let metrics = state.metrics.clone();
    let result = tokio::task::spawn_blocking(move || {
        let lock_started = Instant::now();
        let mut db = db
            .next()
            .lock()
            .map_err(|_| StoreError::Internal("database lock poisoned".into()))?;
        let lock_wait = lock_started.elapsed();
        let work_started = Instant::now();
        let result = acknowledge(
            &mut db,
            &input.recipient_id,
            &input.device_id,
            input.server_msg_id,
            watermark_receipts,
        );
        let lock_hold = work_started.elapsed();
        drop(db);
        metrics.ack.record(lock_wait, lock_hold);
        result
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(store_error_to_api)?;
    Ok(Json(json!({
        "ack_cursor": result.0,
        "duplicate_ack": result.1,
        "test_only": true
    })))
}

/// Backlog-age adaptive replay page sizing. `requested_max` is a hard client/server cap.
/// The square-root backlog term grows pages sublinearly; age pressure raises the
/// service rate for old queues, capped at 5x so one stale queue cannot request unbounded work.
fn adaptive_batch_limit(backlog: i64, oldest_age_ms: i64, requested_max: i64) -> i64 {
    if backlog <= 0 {
        return 1;
    }
    let backlog_scale = (backlog as f64).sqrt().ceil() as i64;
    let age_multiplier = 1 + (oldest_age_ms.max(0) / 1_000).min(4);
    (8 * backlog_scale * age_multiplier).clamp(1, requested_max.max(1))
}

fn messages_last_id(messages: &[Message], fallback: i64) -> i64 {
    messages.last().map(|m| m.server_msg_id).unwrap_or(fallback)
}

fn initialize_schema(conn: &mut Connection) -> rusqlite::Result<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS messages (
            server_msg_id INTEGER PRIMARY KEY AUTOINCREMENT,
            sender_id TEXT NOT NULL,
            recipient_id TEXT NOT NULL,
            client_msg_id TEXT NOT NULL,
            body TEXT NOT NULL,
            created_at_ms INTEGER NOT NULL,
            UNIQUE(sender_id, client_msg_id)
         );
         CREATE INDEX IF NOT EXISTS idx_messages_recipient_cursor
             ON messages(recipient_id, server_msg_id);
         CREATE TABLE IF NOT EXISTS device_cursors (
            recipient_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            ack_cursor INTEGER NOT NULL DEFAULT 0,
            delivered_through INTEGER NOT NULL DEFAULT 0,
            updated_at_ms INTEGER NOT NULL,
            PRIMARY KEY(recipient_id, device_id)
         );
         CREATE TABLE IF NOT EXISTS device_deliveries (
            recipient_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            server_msg_id INTEGER NOT NULL,
            delivered_at_ms INTEGER NOT NULL,
            PRIMARY KEY(recipient_id, device_id, server_msg_id)
         );",
    )?;
    attachments::ensure_message_column(&tx, "messages")?;
    ensure_message_reply_column(&tx, "messages")?;
    let has_delivered_through = {
        let mut statement = tx.prepare("PRAGMA table_info(device_cursors)")?;
        let names = statement.query_map([], |row| row.get::<_, String>(1))?;
        names
            .collect::<rusqlite::Result<Vec<_>>>()?
            .iter()
            .any(|name| name == "delivered_through")
    };
    if !has_delivered_through {
        tx.execute(
            "ALTER TABLE device_cursors ADD COLUMN delivered_through INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    // Preserve any in-flight per-message receipts when upgrading an older test DB.
    tx.execute(
        "UPDATE device_cursors SET delivered_through = MAX(
            ack_cursor,
            COALESCE((SELECT MAX(server_msg_id) FROM device_deliveries d
                      WHERE d.recipient_id = device_cursors.recipient_id
                        AND d.device_id = device_cursors.device_id), ack_cursor)
         )",
        [],
    )?;
    tx.commit()
}

fn ensure_message_reply_column(conn: &Connection, table: &str) -> rusqlite::Result<()> {
    let present: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = 'reply_to_id')",
        [table],
        |row| row.get(0),
    )?;
    if !present {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN reply_to_id INTEGER"),
            [],
        )?;
    }
    Ok(())
}

fn open_database(path: &Path, account_api: bool) -> Result<Connection, Box<dyn std::error::Error>> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let mut conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    auth::prepare_database(&mut conn, account_api)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "FULL")?;
    initialize_schema(&mut conn)?;
    if account_api {
        attachments::initialize(&conn)?;
        conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_messages_direct_history
             ON messages(sender_id, recipient_id, server_msg_id);",
        )?;
    }
    Ok(conn)
}

fn open_database_pool(
    path: &Path,
    connection_count: usize,
    account_api: bool,
) -> Result<DatabasePool, Box<dyn std::error::Error>> {
    if connection_count == 0 || connection_count > 64 {
        return Err("--db-connections must be between 1 and 64".into());
    }
    let mut connections = Vec::with_capacity(connection_count);
    connections.push(open_database(path, account_api)?);
    for _ in 1..connection_count {
        let conn = Connection::open(path)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.pragma_update(None, "synchronous", "FULL")?;
        connections.push(conn);
    }
    Ok(DatabasePool::new(connections))
}

fn parse_arg(name: &str, fallback: &str) -> String {
    let args: Vec<String> = env::args().collect();
    args.windows(2)
        .find(|pair| pair[0] == name)
        .map(|pair| pair[1].clone())
        .unwrap_or_else(|| fallback.to_owned())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mode = parse_arg("--mode", "benchmark");
    let (account_api, default_listen, default_db) = match mode.as_str() {
        "account" => (
            true,
            "127.0.0.1:8788",
            "./data/globalchat-account-test.sqlite3",
        ),
        "benchmark" => (false, DEFAULT_LISTEN, "./data/globalchat-test.sqlite3"),
        _ => return Err("--mode must be account or benchmark".into()),
    };
    let listen: SocketAddr = parse_arg("--listen", default_listen).parse()?;
    if !listen.ip().is_loopback() {
        return Err("test server refuses non-loopback bind addresses".into());
    }
    let db_path = PathBuf::from(parse_arg("--db", default_db));
    let default_media = db_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
        .join("media");
    let media_root = PathBuf::from(parse_arg(
        "--media-dir",
        default_media.to_str().unwrap_or("./media"),
    ));
    let db_connections = parse_arg("--db-connections", "1").parse::<usize>()?;
    let receipt_mode = parse_arg("--receipt-mode", "watermark");
    let watermark_receipts = match receipt_mode.as_str() {
        "watermark" => true,
        "legacy" => false,
        _ => return Err("--receipt-mode must be legacy or watermark".into()),
    };
    let db = open_database_pool(&db_path, db_connections, account_api)?;
    if account_api {
        std::fs::create_dir_all(&media_root)?;
        let migrate_conn = Connection::open(&db_path)?;
        migrate_conn.busy_timeout(Duration::from_secs(5))?;
        attachments::migrate_blobs_to_disk(&migrate_conn, &media_root)?;
    }
    let state = AppState {
        db: Arc::new(db),
        account_api,
        watermark_receipts,
        metrics: Arc::new(ServerMetrics::default()),
        live: Arc::new(LiveNotifications::default()),
        media_root: media_root.clone(),
    };
    let routes = if account_api {
        auth::routes()
    } else {
        Router::new()
            .route(
                "/test/v1/diagnostics",
                get(diagnostics).post(reset_diagnostics),
            )
            .route("/test/v1/messages", post(send_message).get(list_messages))
            .route("/test/v1/sync", get(sync_device).post(advance_device_sync))
            .route("/test/v1/acks", post(acknowledge_device))
            .route("/test/v1/live", get(live_upgrade))
    };
    let app = routes
        .route("/healthz", get(health))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES + 1024))
        .layer(middleware::from_fn(cors_middleware))
        .with_state(state);
    let listener = TcpListener::bind(listen).await?;
    eprintln!(
        "TEST ONLY: listening on http://{listen}; client integration is disabled; database={}, media={}, connections={}, receipt_mode={}",
        db_path.display(),
        media_root.display(),
        db_connections,
        receipt_mode
    );
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_connection() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&mut conn).unwrap();
        conn
    }

    fn req(id: &str, body: &str) -> SendRequest {
        SendRequest {
            sender_id: "alice-test".into(),
            recipient_id: "bob-test".into(),
            client_msg_id: id.into(),
            body: body.into(),
            attachment_json: None,
            reply_to_id: None,
        }
    }

    #[test]
    fn duplicate_retry_returns_same_server_id_and_stores_once() {
        let mut conn = test_connection();
        let first = store_message(&mut conn, &req("tx-1", "hello")).unwrap();
        let retry = store_message(&mut conn, &req("tx-1", "hello")).unwrap();
        assert_eq!(first.0, retry.0);
        assert!(first.1);
        assert!(!retry.1);
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn different_client_ids_create_distinct_ordered_messages() {
        let mut conn = test_connection();
        let a = store_message(&mut conn, &req("tx-a", "one")).unwrap();
        let b = store_message(&mut conn, &req("tx-b", "two")).unwrap();
        assert!(a.0 < b.0);
        assert!(a.1 && b.1);
    }

    #[test]
    fn reused_id_with_different_content_is_rejected() {
        let mut conn = test_connection();
        store_message(&mut conn, &req("tx-same", "original")).unwrap();
        let result = store_message(&mut conn, &req("tx-same", "changed"));
        assert!(matches!(result, Err(StoreError::IdempotencyConflict)));
    }

    #[test]
    fn device_sync_replays_until_ack_and_cursors_are_independent() {
        let mut conn = test_connection();
        let first = store_message(&mut conn, &req("tx-1", "one")).unwrap().0;
        let second = store_message(&mut conn, &req("tx-2", "two")).unwrap().0;

        let (cursor, first_page, _, _) =
            sync_messages(&mut conn, "bob-test", "device-a", 1, false, true, None).unwrap();
        assert_eq!(cursor, 0);
        assert_eq!(first_page.len(), 1);
        assert_eq!(first_page[0].server_msg_id, first);

        let (_, replay, _, _) =
            sync_messages(&mut conn, "bob-test", "device-a", 1, false, true, None).unwrap();
        assert_eq!(replay[0].server_msg_id, first);

        let (ack_cursor, duplicate) =
            acknowledge(&mut conn, "bob-test", "device-a", first, true).unwrap();
        assert_eq!(ack_cursor, first);
        assert!(!duplicate);
        let (ack_cursor, duplicate) =
            acknowledge(&mut conn, "bob-test", "device-a", first, true).unwrap();
        assert_eq!(ack_cursor, first);
        assert!(duplicate);

        let (cursor, next_page, _, _) =
            sync_messages(&mut conn, "bob-test", "device-a", 10, false, true, None).unwrap();
        assert_eq!(cursor, first);
        assert_eq!(next_page.len(), 1);
        assert_eq!(next_page[0].server_msg_id, second);

        let (other_cursor, other_device_page, _, _) =
            sync_messages(&mut conn, "bob-test", "device-b", 10, false, true, None).unwrap();
        assert_eq!(other_cursor, 0);
        assert_eq!(other_device_page.len(), 2);
    }

    #[test]
    fn device_ack_is_limited_to_persisted_delivery_watermark() {
        let mut conn = test_connection();
        let first = store_message(&mut conn, &req("watermark-1", "one"))
            .unwrap()
            .0;
        let other_recipient = SendRequest {
            sender_id: "alice-test".into(),
            recipient_id: "other-test".into(),
            client_msg_id: "watermark-gap".into(),
            body: "gap".into(),
            attachment_json: None,
            reply_to_id: None,
        };
        let _gap = store_message(&mut conn, &other_recipient).unwrap().0;
        let second = store_message(&mut conn, &req("watermark-2", "two"))
            .unwrap()
            .0;
        let (_, page, _, _) = sync_messages(
            &mut conn,
            "bob-test",
            "device-watermark",
            1,
            false,
            true,
            None,
        )
        .unwrap();
        assert_eq!(page[0].server_msg_id, first);
        assert!(matches!(
            acknowledge(&mut conn, "bob-test", "device-watermark", second, true),
            Err(StoreError::AckNotDelivered)
        ));
        assert!(matches!(
            acknowledge(&mut conn, "bob-test", "device-watermark", second - 1, true),
            Err(StoreError::AckNotDelivered)
        ));
        assert_eq!(
            acknowledge(&mut conn, "bob-test", "device-watermark", first, true)
                .unwrap()
                .0,
            first
        );
    }

    #[test]
    fn legacy_receipts_record_each_message_and_reject_unsent_acks() {
        let mut conn = test_connection();
        let first = store_message(&mut conn, &req("legacy-1", "one")).unwrap().0;
        let second = store_message(&mut conn, &req("legacy-2", "two")).unwrap().0;
        let (_, page, _, _) = sync_messages(
            &mut conn,
            "bob-test",
            "legacy-device",
            2,
            false,
            false,
            None,
        )
        .unwrap();
        assert_eq!(page.len(), 2);
        let markers: i64 = conn.query_row(
            "SELECT COUNT(*) FROM device_deliveries WHERE recipient_id = 'bob-test' AND device_id = 'legacy-device'",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(markers, 2);
        assert!(matches!(
            acknowledge(&mut conn, "bob-test", "legacy-device", second + 1, false),
            Err(StoreError::AckNotDelivered)
        ));
        assert_eq!(
            acknowledge(&mut conn, "bob-test", "legacy-device", second, false)
                .unwrap()
                .0,
            second
        );
        let remaining: i64 = conn.query_row(
            "SELECT COUNT(*) FROM device_deliveries WHERE recipient_id = 'bob-test' AND device_id = 'legacy-device'",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(remaining, 0);
        assert!(first < second);
    }

    #[test]
    fn schema_migration_preserves_legacy_messages_and_backfills_watermark() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE messages (
                server_msg_id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id TEXT NOT NULL,
                recipient_id TEXT NOT NULL, client_msg_id TEXT NOT NULL, body TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL, UNIQUE(sender_id, client_msg_id));
             CREATE TABLE device_cursors (
                recipient_id TEXT NOT NULL, device_id TEXT NOT NULL,
                ack_cursor INTEGER NOT NULL DEFAULT 0, updated_at_ms INTEGER NOT NULL,
                PRIMARY KEY(recipient_id, device_id));
             CREATE TABLE device_deliveries (
                recipient_id TEXT NOT NULL, device_id TEXT NOT NULL, server_msg_id INTEGER NOT NULL,
                delivered_at_ms INTEGER NOT NULL, PRIMARY KEY(recipient_id, device_id, server_msg_id));
             INSERT INTO messages (server_msg_id, sender_id, recipient_id, client_msg_id, body, created_at_ms)
             VALUES (7, 'alice-test', 'bob-test', 'legacy-message', 'original', 10);
             INSERT INTO device_cursors VALUES ('bob-test', 'legacy-device', 2, 10);
             INSERT INTO device_deliveries VALUES ('bob-test', 'legacy-device', 7, 11);"
        ).unwrap();
        initialize_schema(&mut conn).unwrap();
        let watermark: i64 = conn
            .query_row(
                "SELECT delivered_through FROM device_cursors
                 WHERE recipient_id = 'bob-test' AND device_id = 'legacy-device'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(watermark, 7);
        let reply = SendRequest {
            reply_to_id: Some(7),
            ..req("legacy-reply", "reply")
        };
        let (reply_id, _) = store_message(&mut conn, &reply).unwrap();
        let (_, messages, _, _) =
            sync_messages(&mut conn, "bob-test", "new-device", 10, false, true, None).unwrap();
        assert_eq!(messages[0].server_msg_id, 7);
        assert_eq!(messages[0].body, "original");
        assert_eq!(messages[0].reply_to_id, None);
        assert_eq!(messages[1].server_msg_id, reply_id);
        assert_eq!(messages[1].reply_to_id, Some(7));
    }

    #[test]
    fn adaptive_batch_is_bounded_and_increases_with_backlog_age() {
        assert_eq!(adaptive_batch_limit(0, 9_000, 500), 1);
        assert_eq!(adaptive_batch_limit(1, 0, 500), 8);
        assert!(adaptive_batch_limit(400, 0, 500) > adaptive_batch_limit(25, 0, 500));
        assert!(adaptive_batch_limit(25, 4_000, 500) > adaptive_batch_limit(25, 0, 500));
        assert_eq!(adaptive_batch_limit(100_000, 100_000, 500), 500);
    }

    #[test]
    fn operation_metrics_track_lock_wait_and_reset() {
        let metrics = OperationMetrics::default();
        metrics.record(Duration::from_micros(12), Duration::from_micros(34));
        metrics.record(Duration::from_micros(7), Duration::from_micros(21));
        let snapshot = metrics.snapshot();
        assert_eq!(snapshot["calls"], 2);
        assert_eq!(snapshot["lock_wait_total_us"], 19);
        assert_eq!(snapshot["lock_wait_max_us"], 12);
        assert_eq!(snapshot["lock_hold_total_us"], 55);
        assert_eq!(snapshot["lock_hold_max_us"], 34);
        metrics.reset();
        assert_eq!(metrics.snapshot()["calls"], 0);
        assert_eq!(metrics.snapshot()["lock_wait_total_us"], 0);
    }

    #[test]
    fn database_pool_selects_connections_round_robin() {
        let pool = DatabasePool::new(vec![
            Connection::open_in_memory().unwrap(),
            Connection::open_in_memory().unwrap(),
            Connection::open_in_memory().unwrap(),
        ]);
        assert_eq!(pool.len(), 3);
        assert!(std::ptr::eq(pool.next(), &pool.connections[0]));
        assert!(std::ptr::eq(pool.next(), &pool.connections[1]));
        assert!(std::ptr::eq(pool.next(), &pool.connections[2]));
        assert!(std::ptr::eq(pool.next(), &pool.connections[0]));
    }

    #[test]
    fn device_cannot_ack_a_message_it_was_not_sent() {
        let mut conn = test_connection();
        let id = store_message(&mut conn, &req("tx-1", "one")).unwrap().0;
        let result = acknowledge(&mut conn, "bob-test", "device-never-synced", id, true);
        assert!(matches!(result, Err(StoreError::AckNotDelivered)));
    }
}
