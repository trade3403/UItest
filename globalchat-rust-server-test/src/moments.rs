//! Friends-only Moments feed using the same authenticated Rust/SQLite account store.
//! Posts, image references, reactions and comments are persisted. No public feed.
use super::{attachments, bad_request, hex_id, internal, random_bytes, session, with_db, AppState};
use crate::{now_ms, ApiError};
use axum::{extract::{Path, Query, State}, http::{HeaderMap, StatusCode}, routing::{get, post}, Json, Router};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

pub(super) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS moments (
           id TEXT PRIMARY KEY NOT NULL,
           author TEXT NOT NULL REFERENCES accounts(username),
           body TEXT NOT NULL,
           created_at_ms INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS moments_by_author ON moments(author, created_at_ms DESC);
         CREATE TABLE IF NOT EXISTS moment_images (
           moment_id TEXT NOT NULL REFERENCES moments(id),
           attachment_id TEXT NOT NULL REFERENCES attachments(id),
           position INTEGER NOT NULL,
           PRIMARY KEY (moment_id, attachment_id),
           UNIQUE(moment_id, position)
         );
         CREATE INDEX IF NOT EXISTS moment_images_attachment ON moment_images(attachment_id);
         CREATE TABLE IF NOT EXISTS moment_likes (
           moment_id TEXT NOT NULL REFERENCES moments(id),
           username TEXT NOT NULL REFERENCES accounts(username),
           created_at_ms INTEGER NOT NULL,
           PRIMARY KEY(moment_id, username)
         );
         CREATE TABLE IF NOT EXISTS moment_comments (
           id TEXT PRIMARY KEY NOT NULL,
           moment_id TEXT NOT NULL REFERENCES moments(id),
           author TEXT NOT NULL REFERENCES accounts(username),
           body TEXT NOT NULL,
           created_at_ms INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS comments_moment ON moment_comments(moment_id, created_at_ms, id);"
    )
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/moments", get(feed).post(publish))
        .route("/api/v1/moments/{id}", axum::routing::delete(remove))
        .route("/api/v1/moments/{id}/like", post(set_like))
        .route("/api/v1/moments/{id}/comments", post(comment))
}

fn missing() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "moment not found".into())
}
fn visible(conn: &Connection, viewer: &str, id: &str) -> Result<bool, ApiError> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM moments m WHERE m.id = ?1 AND
             (m.author = ?2 OR EXISTS
               (SELECT 1 FROM friendships f WHERE
                 (f.user_a = m.author AND f.user_b = ?2) OR
                 (f.user_b = m.author AND f.user_a = ?2))))",
        params![id, viewer],
        |r| r.get(0),
    ).map_err(|_| internal())
}
fn ensure_visible(conn: &Connection, viewer: &str, id: &str) -> Result<(), ApiError> {
    if !hex_id(id, 32) || !visible(conn, viewer, id)? { return Err(missing()); }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewMoment {
    body: String,
    image_ids: Vec<String>,
}

async fn publish(
    State(state): State<AppState>, headers: HeaderMap, Json(input): Json<NewMoment>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let author = session(&state, &headers).await?.username;
    let body = input.body.trim().to_owned();
    if body.len() > 2000 || input.image_ids.len() > 9 ||
        (body.is_empty() && input.image_ids.is_empty()) {
        return Err(bad_request("moments require text or images, max 2000 bytes and nine photos"));
    }
    let mut seen = HashSet::new();
    if !input.image_ids.iter().all(|id| hex_id(id, 32) && seen.insert(id.clone())) {
        return Err(bad_request("invalid or duplicate image reference"));
    }
    let id = hex::encode(random_bytes::<16>()?);
    let created = now_ms();
    let post_id = id.clone();
    with_db(state.db, move |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        for image_id in &input.image_ids {
            let metadata = attachments::owned_metadata(&tx, Some(image_id), &author)?
                .ok_or_else(missing)?;
            let json: Value = serde_json::from_str(&metadata).map_err(|_| internal())?;
            if json.get("kind").and_then(Value::as_str) != Some("image") {
                return Err(bad_request("moments may only contain image attachments"));
            }
        }
        tx.execute("INSERT INTO moments(id, author, body, created_at_ms) VALUES (?1,?2,?3,?4)",
            params![post_id, author, body, created]).map_err(|_| internal())?;
        for (position, image_id) in input.image_ids.iter().enumerate() {
            tx.execute("INSERT INTO moment_images(moment_id,attachment_id,position) VALUES (?1,?2,?3)",
                params![post_id, image_id, position as i64]).map_err(|_| internal())?;
        }
        tx.commit().map_err(|_| internal())?;
        Ok(())
    }).await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id,"created_at_ms":created}))))
}

#[derive(Deserialize, Default)]
struct FeedFilter { mine: Option<u8> }

async fn feed(
    State(state): State<AppState>, headers: HeaderMap, Query(filter): Query<FeedFilter>,
) -> Result<Json<Value>, ApiError> {
    let viewer = session(&state, &headers).await?.username;
    let mine = match filter.mine.unwrap_or(0) {
        0 => 0,
        1 => 1,
        _ => return Err(bad_request("invalid moments filter")),
    };
    let posts = with_db(state.db, move |conn| {
        let mut stmt = conn.prepare(
            "SELECT m.id, m.author, m.body, m.created_at_ms FROM moments m
             WHERE m.author = ?1 OR (?2 = 0 AND EXISTS (
               SELECT 1 FROM friendships f WHERE
               (f.user_a = m.author AND f.user_b = ?1) OR
               (f.user_b = m.author AND f.user_a = ?1)))
             ORDER BY m.created_at_ms DESC, m.id DESC LIMIT 50"
        ).map_err(|_| internal())?;
        let rows = stmt.query_map(params![viewer,mine], |r| Ok((
            r.get::<_,String>(0)?, r.get::<_,String>(1)?,
            r.get::<_,String>(2)?, r.get::<_,i64>(3)?,
        ))).map_err(|_| internal())?;
        let items = rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| internal())?;
        let mut result = Vec::with_capacity(items.len());
        for (id, author, body, created_at_ms) in items {
            let mut images_stmt = conn.prepare(
                "SELECT a.metadata FROM moment_images i JOIN attachments a ON a.id = i.attachment_id
                 WHERE i.moment_id = ?1 ORDER BY i.position"
            ).map_err(|_| internal())?;
            let images = images_stmt.query_map([&id], |r| r.get::<_,String>(0))
                .map_err(|_| internal())?.collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|_| internal())?
                .into_iter()
                .map(|s| attachments::metadata_value(&s))
                .collect::<Result<Vec<_>,_>>()?;
            let likes: i64 = conn.query_row(
                "SELECT COUNT(*) FROM moment_likes WHERE moment_id=?1",
                [&id], |r| r.get(0)
            ).map_err(|_| internal())?;
            let liked: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM moment_likes WHERE moment_id=?1 AND username=?2)",
                params![id, viewer], |r| r.get(0)
            ).map_err(|_| internal())?;
            let mut comments_stmt = conn.prepare(
                "SELECT id, author, body, created_at_ms FROM moment_comments
                 WHERE moment_id=?1 ORDER BY created_at_ms,id LIMIT 30"
            ).map_err(|_| internal())?;
            let comments = comments_stmt.query_map([&id], |r| Ok(json!({
                "id":r.get::<_,String>(0)?, "author":r.get::<_,String>(1)?,
                "body":r.get::<_,String>(2)?, "created_at_ms":r.get::<_,i64>(3)?
            }))).map_err(|_| internal())?
              .collect::<rusqlite::Result<Vec<_>>>()
              .map_err(|_| internal())?;
            result.push(json!({
                "id":id,"author":author,"body":body,"created_at_ms":created_at_ms,
                "images":images,"likes_count":likes,"liked_by_me":liked,"comments":comments
            }));
        }
        Ok(result)
    }).await?;
    Ok(Json(json!({"moments":posts})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Like { liked: bool }
async fn set_like(
    State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>,
    Json(input): Json<Like>,
) -> Result<Json<Value>, ApiError> {
    let viewer = session(&state, &headers).await?.username;
    let liked = input.liked;
    with_db(state.db, move |conn| {
        ensure_visible(conn, &viewer, &id)?;
        if liked {
            conn.execute("INSERT OR IGNORE INTO moment_likes(moment_id,username,created_at_ms) VALUES (?1,?2,?3)",
                params![id,viewer,now_ms()]).map_err(|_| internal())?;
        } else {
            conn.execute("DELETE FROM moment_likes WHERE moment_id=?1 AND username=?2",
                params![id,viewer]).map_err(|_| internal())?;
        }
        Ok(())
    }).await?;
    Ok(Json(json!({"liked":liked})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewComment { body: String }
async fn comment(
    State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>,
    Json(input): Json<NewComment>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let author = session(&state, &headers).await?.username;
    let body = input.body.trim().to_owned();
    if body.is_empty() || body.len() > 500 { return Err(bad_request("comment must contain 1-500 bytes")); }
    let comment_id = hex::encode(random_bytes::<16>()?);
    let created = now_ms();
    let cid = comment_id.clone();
    with_db(state.db, move |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| internal())?;
        ensure_visible(&tx, &author, &id)?;
        tx.execute("INSERT INTO moment_comments(id,moment_id,author,body,created_at_ms) VALUES (?1,?2,?3,?4,?5)",
            params![cid,id,author,body,created]).map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok(())
    }).await?;
    Ok((StatusCode::CREATED, Json(json!({"id":comment_id,"created_at_ms":created}))))
}

async fn remove(
    State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    if !hex_id(&id,32) { return Err(missing()); }
    with_db(state.db, move |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| internal())?;
        let owned: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM moments WHERE id=?1 AND author=?2)",
            params![id,actor], |r| r.get(0),
        ).map_err(|_| internal())?;
        if !owned { return Err(missing()); }
        tx.execute("DELETE FROM moment_images WHERE moment_id=?1", [&id]).map_err(|_| internal())?;
        tx.execute("DELETE FROM moment_likes WHERE moment_id=?1", [&id]).map_err(|_| internal())?;
        tx.execute("DELETE FROM moment_comments WHERE moment_id=?1", [&id]).map_err(|_| internal())?;
        tx.execute("DELETE FROM moments WHERE id=?1", [&id]).map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok(())
    }).await?;
    Ok(Json(json!({"deleted":true})))
}
