use super::{
    bad_request, hex_id, internal, random_bytes, session, validate_username, with_db, AppState,
    Session,
};
use crate::{now_ms, ApiError, MAX_ID_BYTES};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};

const RING_MS: i64 = 30_000;
const SIGNAL_LIMIT: i64 = 256;
const SIGNAL_BYTES: usize = 16 * 1024;
const CALL_COLUMNS: &str =
    "id, caller, caller_device, callee, callee_device, media, status, ring_until_ms";

pub(super) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS rtc_calls (
             id TEXT PRIMARY KEY NOT NULL,
             caller TEXT NOT NULL,
             caller_device TEXT NOT NULL,
             callee TEXT NOT NULL,
             callee_device TEXT,
             media TEXT NOT NULL,
             status TEXT NOT NULL,
             ring_until_ms INTEGER NOT NULL,
             request_id TEXT NOT NULL,
             UNIQUE (caller, caller_device, request_id)
         );
         CREATE INDEX IF NOT EXISTS rtc_calls_caller ON rtc_calls(caller, status, ring_until_ms);
         CREATE INDEX IF NOT EXISTS rtc_calls_callee ON rtc_calls(callee, status, ring_until_ms);
         CREATE TABLE IF NOT EXISTS rtc_signals (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             call_id TEXT NOT NULL,
             sender_device TEXT NOT NULL,
             request_id TEXT NOT NULL,
             kind TEXT NOT NULL,
             payload TEXT NOT NULL,
             UNIQUE (call_id, sender_device, request_id)
         );
         CREATE INDEX IF NOT EXISTS rtc_signals_call ON rtc_signals(call_id, id);",
    )
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/calls", post(create).get(list))
        .route("/api/v1/calls/{id}", get(details))
        .route("/api/v1/calls/{id}/actions", post(transition))
        .route("/api/v1/calls/{id}/signals", post(send_signal).get(signals))
}

struct Call {
    id: String,
    caller: String,
    caller_device: String,
    callee: String,
    callee_device: Option<String>,
    media: String,
    status: String,
    ring_until_ms: i64,
}

impl Call {
    fn state(&self) -> &str {
        if self.status == "ringing" && self.ring_until_ms <= now_ms() {
            "missed"
        } else {
            &self.status
        }
    }

    fn caller_device(&self, actor: &Session) -> bool {
        self.caller == actor.username && self.caller_device == actor.device_id
    }

    fn selected_device(&self, actor: &Session) -> bool {
        self.caller_device(actor)
            || (self.callee == actor.username
                && self.callee_device.as_deref() == Some(actor.device_id.as_str()))
    }

    fn response(&self, actor: &Session) -> Value {
        let created_at_ms = self.ring_until_ms.saturating_sub(RING_MS);
        json!({
            "id": self.id,
            "caller": self.caller,
            "callee": self.callee,
            "media": self.media,
            "state": self.state(),
            "ring_until_ms": self.ring_until_ms,
            "created_at_ms": created_at_ms,
            "selected_device": self.selected_device(actor)
        })
    }
}

fn read_call(row: &Row<'_>) -> rusqlite::Result<Call> {
    Ok(Call {
        id: row.get(0)?,
        caller: row.get(1)?,
        caller_device: row.get(2)?,
        callee: row.get(3)?,
        callee_device: row.get(4)?,
        media: row.get(5)?,
        status: row.get(6)?,
        ring_until_ms: row.get(7)?,
    })
}

fn load_call(conn: &Connection, id: &str, username: &str) -> Result<Call, ApiError> {
    if !hex_id(id, 32) {
        return Err(not_found());
    }
    conn.query_row(
        &format!(
            "SELECT {CALL_COLUMNS} FROM rtc_calls WHERE id = ?1 AND (caller = ?2 OR callee = ?2)"
        ),
        params![id, username],
        read_call,
    )
    .optional()
    .map_err(|_| internal())?
    .ok_or_else(not_found)
}

fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "call not found".into())
}

fn conflict(message: &str) -> ApiError {
    ApiError(StatusCode::CONFLICT, message.into())
}

fn valid_request_id(id: &str) -> bool {
    !id.trim().is_empty() && id.len() <= MAX_ID_BYTES
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Media {
    Voice,
    Video,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    callee: String,
    media: Media,
    request_id: String,
}

async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Create>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?;
    if !validate_username(&input.callee)
        || input.callee == actor.username
        || !valid_request_id(&input.request_id)
    {
        return Err(bad_request("invalid callee or request_id"));
    }
    let media = match input.media {
        Media::Voice => "voice",
        Media::Video => "video",
    };
    let caller = actor.username.clone();
    let callee = input.callee.clone();
    let (result, created) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let existing: Option<Call> = tx
            .query_row(
                &format!(
                    "SELECT {CALL_COLUMNS} FROM rtc_calls
                     WHERE caller = ?1 AND caller_device = ?2 AND request_id = ?3"
                ),
                params![actor.username, actor.device_id, input.request_id],
                read_call,
            )
            .optional()
            .map_err(|_| internal())?;
        if let Some(existing) = existing {
            if existing.callee != input.callee || existing.media != media {
                return Err(conflict("request_id already used"));
            }
            return Ok((existing.response(&actor), false));
        }
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM accounts WHERE username = ?1)",
                [&input.callee],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if !exists {
            return Err(ApiError(StatusCode::NOT_FOUND, "callee not found".into()));
        }
        let id = hex::encode(random_bytes::<16>()?);
        tx.execute(
            "INSERT INTO rtc_calls(id, caller, caller_device, callee, media, status, ring_until_ms, request_id)
             VALUES (?1, ?2, ?3, ?4, ?5, 'ringing', ?6, ?7)",
            params![id, actor.username, actor.device_id, input.callee, media, now_ms() + RING_MS, input.request_id],
        )
        .map_err(|_| internal())?;
        let result = load_call(&tx, &id, &actor.username)?.response(&actor);
        tx.commit().map_err(|_| internal())?;
        Ok((result, true))
    })
    .await?;
    if created {
        state.live.notify(&caller);
        state.live.notify(&callee);
    }
    Ok(Json(result))
}

#[derive(Deserialize)]
struct ListQuery {
    /// history=1 返回近期全部通话（含已结束/未接），供通话记录页使用
    history: Option<u8>,
}

async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListQuery>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?;
    let history = query.history.unwrap_or(0) == 1;
    let result = with_db(state.db, move |conn| {
        let sql = if history {
            format!(
                "SELECT {CALL_COLUMNS} FROM rtc_calls
                 WHERE caller = ?1 OR callee = ?1
                 ORDER BY ring_until_ms DESC, id DESC LIMIT 100"
            )
        } else {
            format!(
                "SELECT {CALL_COLUMNS} FROM rtc_calls
                 WHERE (caller = ?1 OR callee = ?1) AND (
                    status = 'accepted' OR (status = 'ringing' AND ring_until_ms > ?2)
                 )
                 ORDER BY ring_until_ms DESC, id LIMIT 100"
            )
        };
        let mut stmt = conn.prepare(&sql).map_err(|_| internal())?;
        let rows = if history {
            stmt.query_map(params![actor.username], read_call)
                .map_err(|_| internal())?
        } else {
            stmt.query_map(params![actor.username, now_ms()], read_call)
                .map_err(|_| internal())?
        };
        rows.map(|row| row.map(|call| call.response(&actor)))
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())
    })
    .await?;
    Ok(Json(json!({"calls": result})))
}

async fn details(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?;
    with_db(state.db, move |conn| {
        Ok(Json(
            load_call(conn, &id, &actor.username)?.response(&actor),
        ))
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    Accept,
    Reject,
    Cancel,
    Hangup,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Transition {
    action: Action,
}

async fn transition(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Transition>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?;
    let (call, result, changed) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let mut call = load_call(&tx, &id, &actor.username)?;
        let (previous, next, allowed) = match input.action {
            Action::Accept => ("ringing", "accepted", call.callee == actor.username),
            Action::Reject => ("ringing", "rejected", call.callee == actor.username),
            Action::Cancel => ("ringing", "cancelled", call.caller_device(&actor)),
            Action::Hangup => ("accepted", "ended", call.selected_device(&actor)),
        };
        if !allowed {
            return Err(ApiError(
                StatusCode::FORBIDDEN,
                "action not allowed on this device".into(),
            ));
        }
        if call.state() == next {
            if next == "accepted" && !call.selected_device(&actor) {
                return Err(conflict("call already answered on another device"));
            }
            let result = call.response(&actor);
            return Ok((call, result, false));
        }
        if call.state() != previous {
            return Err(conflict("action not allowed in current call state"));
        }
        if next == "accepted" {
            call.callee_device = Some(actor.device_id.clone());
        }
        tx.execute(
            "UPDATE rtc_calls SET status = ?2, callee_device = ?3 WHERE id = ?1",
            params![id, next, call.callee_device],
        )
        .map_err(|_| internal())?;
        if next == "ended" {
            tx.execute("DELETE FROM rtc_signals WHERE call_id = ?1", [&id])
                .map_err(|_| internal())?;
        }
        tx.commit().map_err(|_| internal())?;
        call.status = next.to_owned();
        let result = call.response(&actor);
        Ok((call, result, true))
    })
    .await?;
    if changed {
        state.live.notify(&call.caller);
        state.live.notify(&call.callee);
    }
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum SignalKind {
    Offer,
    Answer,
    Ice,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Signal {
    request_id: String,
    kind: SignalKind,
    payload: Value,
}

fn require_signal_device(call: &Call, actor: &Session) -> Result<(), ApiError> {
    if !call.selected_device(actor) {
        return Err(ApiError(
            StatusCode::FORBIDDEN,
            "device not selected for signaling".into(),
        ));
    }
    if call.state() != "accepted" {
        return Err(conflict("call is not accepted"));
    }
    Ok(())
}

async fn send_signal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Signal>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?;
    let (kind, required) = match input.kind {
        SignalKind::Offer => ("offer", "sdp"),
        SignalKind::Answer => ("answer", "sdp"),
        SignalKind::Ice => ("ice", "candidate"),
    };
    if !valid_request_id(&input.request_id)
        || !input.payload.get(required).is_some_and(Value::is_string)
    {
        return Err(bad_request("invalid request_id or signal payload"));
    }
    let payload = input.payload.to_string();
    if payload.len() > SIGNAL_BYTES {
        return Err(bad_request("signal payload too large"));
    }
    let (signal_id, changed, peer) = with_db(state.db, move |conn| {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let call = load_call(&tx, &id, &actor.username)?;
        require_signal_device(&call, &actor)?;
        let caller = call.caller_device(&actor);
        if (kind == "offer" && !caller) || (kind == "answer" && caller) {
            return Err(ApiError(
                StatusCode::FORBIDDEN,
                "incorrect SDP direction".into(),
            ));
        }
        let peer = if caller { call.callee } else { call.caller };
        let existing: Option<(i64, String, String)> = tx
            .query_row(
                "SELECT id, kind, payload FROM rtc_signals
                 WHERE call_id = ?1 AND sender_device = ?2 AND request_id = ?3",
                params![id, actor.device_id, input.request_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|_| internal())?;
        if let Some((signal_id, old_kind, old_payload)) = existing {
            if old_kind != kind || old_payload != payload {
                return Err(conflict("request_id already used"));
            }
            return Ok((signal_id, false, peer));
        }
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM rtc_signals WHERE call_id = ?1",
                [&id],
                |row| row.get(0),
            )
            .map_err(|_| internal())?;
        if count >= SIGNAL_LIMIT {
            return Err(conflict("call signaling limit reached"));
        }
        tx.execute(
            "INSERT INTO rtc_signals(call_id, sender_device, request_id, kind, payload)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, actor.device_id, input.request_id, kind, payload],
        )
        .map_err(|_| internal())?;
        let signal_id = tx.last_insert_rowid();
        tx.commit().map_err(|_| internal())?;
        Ok((signal_id, true, peer))
    })
    .await?;
    if changed {
        state.live.notify(&peer);
    }
    Ok(Json(json!({"id": signal_id})))
}

#[derive(Deserialize)]
struct SignalPage {
    after: Option<i64>,
}

async fn signals(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(page): Query<SignalPage>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?;
    let after = page.after.unwrap_or_default();
    if after < 0 {
        return Err(bad_request("after must not be negative"));
    }
    let result = with_db(state.db, move |conn| {
        let tx = conn.transaction().map_err(|_| internal())?;
        let call = load_call(&tx, &id, &actor.username)?;
        require_signal_device(&call, &actor)?;
        let mut stmt = tx
            .prepare(
                "SELECT id, kind, payload FROM rtc_signals
                 WHERE call_id = ?1 AND sender_device != ?2 AND id > ?3 ORDER BY id LIMIT 32",
            )
            .map_err(|_| internal())?;
        let rows = stmt
            .query_map(params![id, actor.device_id, after], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|_| internal())?;
        let mut signals = Vec::new();
        let mut cursor = after;
        for row in rows {
            let (id, kind, payload) = row.map_err(|_| internal())?;
            let payload: Value = serde_json::from_str(&payload).map_err(|_| internal())?;
            signals.push(json!({"id": id, "kind": kind, "payload": payload}));
            cursor = id;
        }
        Ok(json!({"signals": signals, "next_after": cursor}))
    })
    .await?;
    Ok(Json(result))
}
