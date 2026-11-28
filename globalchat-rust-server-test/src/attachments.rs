use super::{
    bad_request, hex_id, internal, random_bytes, session, session_for_media, with_db,
};
use crate::{ApiError, AppState};
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path as FsPath};

/// Match nginx `client_max_body_size 20m` on g.aikissgo.com; phone videos need headroom.
const MAX_ATTACHMENT_BYTES: usize = 20 * 1024 * 1024;

pub(crate) fn ensure_message_column(conn: &Connection, table: &str) -> rusqlite::Result<()> {
    let present: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = 'attachment_json')",
        [table],
        |row| row.get(0),
    )?;
    if !present {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN attachment_json TEXT"),
            [],
        )?;
    }
    Ok(())
}

fn column_exists(conn: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
        params![table, column],
        |row| row.get(0),
    )
}

pub(crate) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS attachments (
             id TEXT PRIMARY KEY NOT NULL,
             owner TEXT NOT NULL,
             metadata TEXT NOT NULL,
             storage_path TEXT NOT NULL
         );
         CREATE INDEX IF NOT EXISTS dm_attachment
             ON messages(json_extract(attachment_json, '$.id')) WHERE attachment_json IS NOT NULL;
         CREATE INDEX IF NOT EXISTS group_attachment
             ON group_messages(json_extract(attachment_json, '$.id')) WHERE attachment_json IS NOT NULL;",
    )?;
    if !column_exists(conn, "attachments", "storage_path")? {
        conn.execute(
            "ALTER TABLE attachments ADD COLUMN storage_path TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    Ok(())
}

/// Move legacy SQLite BLOBs onto disk and clear `content` so the DB only keeps URL metadata.
pub(crate) fn migrate_blobs_to_disk(
    conn: &Connection,
    media_root: &FsPath,
) -> Result<(), Box<dyn std::error::Error>> {
    fs::create_dir_all(media_root)?;
    if !column_exists(conn, "attachments", "content")? {
        return Ok(());
    }
    let mut stmt = conn.prepare(
        "SELECT id, content FROM attachments
         WHERE (storage_path IS NULL OR storage_path = '') AND content IS NOT NULL AND length(content) > 0",
    )?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (id, bytes) in rows {
        if !hex_id(&id, 32) || bytes.is_empty() {
            continue;
        }
        let relative = relative_storage_path(&id);
        let absolute = media_root.join(&relative);
        if let Some(parent) = absolute.parent() {
            fs::create_dir_all(parent)?;
        }
        if !absolute.exists() {
            fs::write(&absolute, &bytes)?;
        }
        conn.execute(
            "UPDATE attachments SET storage_path = ?1 WHERE id = ?2",
            params![relative, id],
        )?;
    }
    // Drop binary payloads from SQLite; keep the column nullable empty for older schemas.
    let _ = conn.execute("UPDATE attachments SET content = X'' WHERE length(content) > 0", []);
    // Rebuild without the legacy BLOB column so new installs and upgraded DBs match.
    if column_exists(conn, "attachments", "content")? {
        conn.execute_batch(
            "PRAGMA foreign_keys=OFF;
             CREATE TABLE attachments_fs (
                 id TEXT PRIMARY KEY NOT NULL,
                 owner TEXT NOT NULL,
                 metadata TEXT NOT NULL,
                 storage_path TEXT NOT NULL
             );
             INSERT INTO attachments_fs(id, owner, metadata, storage_path)
             SELECT id, owner, metadata, storage_path FROM attachments
             WHERE storage_path IS NOT NULL AND storage_path != '';
             DROP TABLE attachments;
             ALTER TABLE attachments_fs RENAME TO attachments;
             CREATE INDEX IF NOT EXISTS dm_attachment
                 ON messages(json_extract(attachment_json, '$.id')) WHERE attachment_json IS NOT NULL;
             CREATE INDEX IF NOT EXISTS group_attachment
                 ON group_messages(json_extract(attachment_json, '$.id')) WHERE attachment_json IS NOT NULL;
             PRAGMA foreign_keys=ON;",
        )?;
    }
    Ok(())
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/attachments",
            post(upload).layer(DefaultBodyLimit::max(MAX_ATTACHMENT_BYTES)),
        )
        .route("/api/v1/attachments/{id}", get(download))
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Image,
    File,
    Voice,
    Video,
}

#[derive(Deserialize)]
struct Upload {
    filename: String,
    kind: Kind,
}

#[derive(Deserialize)]
struct DownloadQuery {
    access_token: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Metadata {
    id: String,
    filename: String,
    kind: Kind,
    content_type: String,
    size_bytes: usize,
    /// API path clients use to fetch the file; binary lives on disk, not in SQLite.
    #[serde(default)]
    url: String,
}

fn media_url(id: &str) -> String {
    format!("/api/v1/attachments/{id}")
}

fn with_url(mut metadata: Metadata) -> Metadata {
    metadata.url = media_url(&metadata.id);
    metadata
}

fn relative_storage_path(id: &str) -> String {
    format!("{}/{}/{}", &id[0..2], &id[2..4], id)
}

fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "attachment not found".into())
}

fn write_media_file(root: &FsPath, id: &str, bytes: &[u8]) -> Result<String, ApiError> {
    let relative = relative_storage_path(id);
    let absolute = root.join(&relative);
    if let Some(parent) = absolute.parent() {
        fs::create_dir_all(parent).map_err(|_| internal())?;
    }
    let tmp = absolute.with_extension("part");
    fs::write(&tmp, bytes).map_err(|_| internal())?;
    fs::rename(&tmp, &absolute).map_err(|_| internal())?;
    Ok(relative)
}

fn read_media_file(root: &FsPath, relative: &str) -> Result<Vec<u8>, ApiError> {
    if relative.is_empty()
        || relative.contains("..")
        || relative.starts_with('/')
        || relative.contains('\\')
    {
        return Err(not_found());
    }
    let absolute = root.join(relative);
    fs::read(&absolute).map_err(|_| not_found())
}

async fn upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<Upload>,
    content: Bytes,
) -> Result<(StatusCode, Json<Metadata>), ApiError> {
    let owner = session(&state, &headers).await?.username;
    let filename = query.filename.trim();
    if filename.is_empty()
        || filename.len() > 255
        || filename.contains(['/', '\\'])
        || filename.chars().any(char::is_control)
    {
        return Err(bad_request("invalid filename"));
    }
    if content.is_empty() {
        return Err(bad_request("attachment must not be empty"));
    }
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/octet-stream");
    let allowed = match query.kind {
        Kind::File => true,
        Kind::Image => matches!(
            content_type,
            "image/jpeg" | "image/png" | "image/gif" | "image/webp"
        ),
        Kind::Voice => matches!(
            content_type,
            "audio/ogg" | "audio/mpeg" | "audio/mp4" | "audio/wav" | "audio/webm" | "audio/aac"
        ),
        Kind::Video => {
            content_type.starts_with("video/")
                || matches!(content_type, "application/octet-stream" | "application/mp4")
        }
    };
    if !allowed {
        return Err(ApiError(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported attachment type".into(),
        ));
    }
    let id = hex::encode(random_bytes::<16>()?);
    let metadata = with_url(Metadata {
        id: id.clone(),
        filename: filename.to_owned(),
        kind: query.kind,
        content_type: content_type.to_owned(),
        size_bytes: content.len(),
        url: String::new(),
    });
    let encoded = serde_json::to_string(&metadata).map_err(|_| internal())?;
    let media_root = state.media_root.clone();
    let bytes = content.to_vec();
    let storage_path = tokio::task::spawn_blocking(move || write_media_file(&media_root, &id, &bytes))
        .await
        .map_err(|_| internal())??;
    let row_id = metadata.id.clone();
    with_db(state.db, move |conn| {
        conn.execute(
            "INSERT INTO attachments(id, owner, metadata, storage_path)
             VALUES (?1, ?2, ?3, ?4)",
            params![row_id, owner, encoded, storage_path],
        )
        .map_err(|_| internal())?;
        Ok(())
    })
    .await?;
    Ok((StatusCode::CREATED, Json(metadata)))
}

pub(super) fn owned_metadata(
    conn: &Connection,
    id: Option<&str>,
    owner: &str,
) -> Result<Option<String>, ApiError> {
    let Some(id) = id else { return Ok(None) };
    if !hex_id(id, 32) {
        return Err(not_found());
    }
    let raw: String = conn
        .query_row(
            "SELECT metadata FROM attachments WHERE id = ?1 AND owner = ?2",
            params![id, owner],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| internal())?
        .ok_or_else(not_found)?;
    let metadata: Metadata = serde_json::from_str(&raw).map_err(|_| internal())?;
    serde_json::to_string(&with_url(metadata))
        .map(Some)
        .map_err(|_| internal())
}

pub(crate) fn read_metadata(row: &Row<'_>, index: usize) -> rusqlite::Result<Option<Metadata>> {
    row.get::<_, Option<String>>(index)?
        .map(|value| {
            serde_json::from_str::<Metadata>(&value)
                .map(with_url)
                .map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        index,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })
        })
        .transpose()
}

/// Parse stored attachment JSON and always expose a relative `url` field.
pub(crate) fn metadata_value(raw: &str) -> Result<serde_json::Value, ApiError> {
    let metadata: Metadata = serde_json::from_str(raw).map_err(|_| internal())?;
    serde_json::to_value(with_url(metadata)).map_err(|_| internal())
}

async fn download(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<DownloadQuery>,
) -> Result<Response, ApiError> {
    let username = session_for_media(&state, &headers, query.access_token.as_deref())
        .await?
        .username;
    if !hex_id(&id, 32) {
        return Err(not_found());
    }
    let media_root = state.media_root.clone();
    let (content_type, kind, filename, storage_path): (String, String, String, String) =
        with_db(state.db, move |conn| {
            conn.query_row(
                "SELECT a.metadata, a.storage_path FROM attachments a WHERE a.id = ?1 AND (
                EXISTS (SELECT 1 FROM messages m WHERE m.attachment_json IS NOT NULL
                    AND json_extract(m.attachment_json, '$.id') = ?1
                    AND (m.sender_id = ?2 OR m.recipient_id = ?2))
                OR EXISTS (SELECT 1 FROM group_messages gm
                    JOIN group_members member ON member.group_id = gm.group_id
                    WHERE gm.attachment_json IS NOT NULL
                      AND json_extract(gm.attachment_json, '$.id') = ?1
                      AND member.username = ?2 AND gm.id > member.joined_after)
                OR EXISTS (
                    SELECT 1 FROM moment_images mi JOIN moments p ON p.id = mi.moment_id
                    WHERE mi.attachment_id = ?1 AND
                      (p.author = ?2 OR EXISTS (
                        SELECT 1 FROM friendships f WHERE
                        (f.user_a = p.author AND f.user_b = ?2) OR
                        (f.user_b = p.author AND f.user_a = ?2))))
                OR EXISTS (
                    SELECT 1 FROM account_profiles p WHERE p.avatar_attachment_id=?1 AND
                      (p.username=?2 OR EXISTS (
                        SELECT 1 FROM friendships f WHERE
                        (f.user_a=p.username AND f.user_b=?2) OR
                        (f.user_b=p.username AND f.user_a=?2))))
                OR (a.owner = ?2
                    AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.attachment_json IS NOT NULL
                        AND json_extract(m.attachment_json, '$.id') = ?1)
                    AND NOT EXISTS (SELECT 1 FROM group_messages gm WHERE gm.attachment_json IS NOT NULL
                        AND json_extract(gm.attachment_json, '$.id') = ?1)
                    AND NOT EXISTS (SELECT 1 FROM moment_images mi WHERE mi.attachment_id = ?1))
            )",
                params![id, username],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()
            .map_err(|_| internal())?
            .ok_or_else(not_found)
            .and_then(|(raw, path)| {
                let metadata: Metadata =
                    serde_json::from_str(&raw).map_err(|_| internal())?;
                let kind = match metadata.kind {
                    Kind::Image => "image",
                    Kind::File => "file",
                    Kind::Voice => "voice",
                    Kind::Video => "video",
                };
                Ok((
                    metadata.content_type,
                    kind.to_owned(),
                    metadata.filename,
                    path,
                ))
            })
        })
        .await?;

    let content = tokio::task::spawn_blocking(move || read_media_file(&media_root, &storage_path))
        .await
        .map_err(|_| internal())??;

    let inline = kind == "image" || kind == "voice" || kind == "video";
    let disposition = if inline {
        "inline".to_owned()
    } else {
        format!(
            "attachment; filename=\"{}\"",
            filename.replace(['\\', '"'], "_")
        )
    };
    let content_type_header = HeaderValue::from_str(&content_type)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    let disposition_header = HeaderValue::from_str(&disposition)
        .unwrap_or_else(|_| HeaderValue::from_static("inline"));

    Ok((
        [
            (header::CONTENT_TYPE, content_type_header),
            (header::CONTENT_DISPOSITION, disposition_header),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, no-store"),
            ),
        ],
        content,
    )
        .into_response())
}
