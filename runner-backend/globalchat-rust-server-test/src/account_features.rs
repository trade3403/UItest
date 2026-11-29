//! Authenticated saved items and account/security preferences for the 73-page app.
//! Favorites are references, not copied private data. Every listing checks access again.
use super::{bad_request, hex_id, internal, password_work, random_bytes, session, with_db, AppState};
use crate::{now_ms, ApiError};
use argon2::{Argon2, password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString}};
use axum::{extract::{Path, State}, http::{HeaderMap, StatusCode}, routing::{get, post}, Json, Router};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS account_favorites (
            id TEXT PRIMARY KEY NOT NULL,
            username TEXT NOT NULL REFERENCES accounts(username),
            kind TEXT NOT NULL CHECK(kind IN ('moment','dm','group')),
            reference_id TEXT NOT NULL,
            group_id TEXT NOT NULL DEFAULT '',
            created_at_ms INTEGER NOT NULL,
            UNIQUE(username,kind,reference_id,group_id)
         );
         CREATE INDEX IF NOT EXISTS favorites_by_account
             ON account_favorites(username,created_at_ms DESC);
         CREATE TABLE IF NOT EXISTS account_preferences (
            username TEXT PRIMARY KEY NOT NULL REFERENCES accounts(username),
            allow_friend_requests INTEGER NOT NULL DEFAULT 1,
            notify_friend_requests INTEGER NOT NULL DEFAULT 1,
            notify_group_invites INTEGER NOT NULL DEFAULT 1
         );"
    )
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
      .route("/api/v1/favorites", get(favorites).post(add_favorite))
      .route("/api/v1/favorites/{id}", axum::routing::delete(remove_favorite))
      .route("/api/v1/account/devices", get(devices))
      .route("/api/v1/account/devices/{id}", axum::routing::delete(revoke_device))
      .route("/api/v1/account/devices/revoke-others", post(revoke_others))
      .route("/api/v1/account/password", post(change_password))
      .route("/api/v1/account/preferences", get(get_preferences).post(save_preferences))
}
fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "item not available".into())
}
fn resolve_favorite(
    conn: &Connection, username: &str, kind: &str, reference_id: &str, group_id: &str
) -> Result<Option<Value>, ApiError> {
    let result = match kind {
        "moment" => {
            let result: Option<(String,String,String,i64)> = conn.query_row(
                "SELECT id,author,body,created_at_ms FROM moments m WHERE m.id=?1
                 AND (m.author=?2 OR EXISTS
                  (SELECT 1 FROM friendships f WHERE
                   (f.user_a=m.author AND f.user_b=?2) OR
                   (f.user_b=m.author AND f.user_a=?2)))",
                params![reference_id,username],
                |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)),
            ).optional().map_err(|_| internal())?;
            if let Some((id,author,body,created)) = result {
                let mut stmt=conn.prepare(
                    "SELECT a.metadata FROM moment_images mi JOIN attachments a
                     ON mi.attachment_id=a.id WHERE mi.moment_id=?1 ORDER BY mi.position"
                ).map_err(|_| internal())?;
                let raw=stmt.query_map([&id],|r|r.get::<_,String>(0))
                    .map_err(|_|internal())?.collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(|_|internal())?;
                let photos=raw.into_iter().map(|s|serde_json::from_str::<Value>(&s).map_err(|_|internal()))
                    .collect::<Result<Vec<_>,_>>()?;
                Some(json!({"author":author,"body":body,"created_at_ms":created,
                             "images":photos,"attachment":null}))
            }else{None}
        }
        "dm" => {
            let id: i64 = reference_id.parse().map_err(|_|bad_request("invalid message id"))?;
            let row: Option<(String,String,i64,Option<String>)> = conn.query_row(
                "SELECT sender_id,body,created_at_ms,attachment_json FROM messages
                 WHERE server_msg_id=?1 AND (sender_id=?2 OR recipient_id=?2)",
                params![id,username],
                |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)),
            ).optional().map_err(|_|internal())?;
            row.map(|(author,body,created,attachment)| Ok(json!({
                "author":author,"body":body,"created_at_ms":created,
                "images":[],"attachment":attachment.map(|v|serde_json::from_str::<Value>(&v))
                    .transpose().map_err(|_|internal())?
            }))).transpose()?
        }
        "group" => {
            let id: i64 = reference_id.parse().map_err(|_|bad_request("invalid message id"))?;
            let row: Option<(String,String,i64,Option<String>)> = conn.query_row(
                "SELECT m.sender,m.body,m.created_at_ms,m.attachment_json
                 FROM group_messages m JOIN group_members member
                 ON member.group_id=m.group_id AND member.username=?1
                 WHERE m.id=?2 AND m.group_id=?3 AND m.id>member.joined_after",
                params![username,id,group_id],
                |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)),
            ).optional().map_err(|_|internal())?;
            row.map(|(author,body,created,attachment)| Ok(json!({
                "author":author,"body":body,"created_at_ms":created,
                "images":[],"attachment":attachment.map(|v|serde_json::from_str::<Value>(&v))
                    .transpose().map_err(|_|internal())?
            }))).transpose()?
        }
        _ => return Err(bad_request("unsupported favorite source")),
    };
    Ok(result)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewFavorite { kind:String, reference_id:String, group_id:Option<String> }

fn valid_source(item: &NewFavorite) -> bool {
    if item.kind == "moment" {
        item.group_id.is_none() && hex_id(&item.reference_id,32)
    } else if item.kind == "dm" || item.kind == "group" {
        let number=item.reference_id.parse::<i64>();
        let valid=number.is_ok_and(|id|id>0);
        valid && if item.kind=="group" {
            item.group_id.as_ref().is_some_and(|s|hex_id(s,32))
        } else {item.group_id.is_none()}
    } else {false}
}
async fn add_favorite(
    State(state):State<AppState>,headers:HeaderMap,Json(item):Json<NewFavorite>
) -> Result<(StatusCode,Json<Value>),ApiError> {
    let username=session(&state,&headers).await?.username;
    if !valid_source(&item){return Err(bad_request("invalid favorite source"));}
    let id=hex::encode(random_bytes::<16>()?);
    let result=with_db(state.db,move |conn|{
        let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|internal())?;
        let group_id=item.group_id.unwrap_or_default();
        if resolve_favorite(&tx,&username,&item.kind,&item.reference_id,&group_id)?.is_none(){
            return Err(not_found());
        }
        tx.execute("INSERT OR IGNORE INTO account_favorites
                (id,username,kind,reference_id,group_id,created_at_ms)
                VALUES (?1,?2,?3,?4,?5,?6)",
                params![id,username,item.kind,item.reference_id,group_id,now_ms()])
            .map_err(|_|internal())?;
        let favorite_id: String=tx.query_row(
            "SELECT id FROM account_favorites WHERE username=?1 AND kind=?2
             AND reference_id=?3 AND group_id=?4",
            params![username,item.kind,item.reference_id,group_id],|r|r.get(0)
        ).map_err(|_|internal())?;
        tx.commit().map_err(|_|internal())?;
        Ok(favorite_id)
    }).await?;
    Ok((StatusCode::CREATED,Json(json!({"id":result}))))
}
async fn favorites(State(state):State<AppState>,headers:HeaderMap) -> Result<Json<Value>,ApiError>{
    let username=session(&state,&headers).await?.username;
    let items=with_db(state.db,move|conn|{
        let mut stmt=conn.prepare(
            "SELECT id,kind,reference_id,group_id,created_at_ms
             FROM account_favorites WHERE username=?1
             ORDER BY created_at_ms DESC,id DESC LIMIT 100"
        ).map_err(|_|internal())?;
        let raws=stmt.query_map([&username],|r|Ok((
            r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,
            r.get::<_,String>(3)?,r.get::<_,i64>(4)?
        ))).map_err(|_|internal())?
          .collect::<rusqlite::Result<Vec<_>>>().map_err(|_|internal())?;
        let mut out=Vec::new();
        for(id,kind,reference_id,group_id,created_at_ms) in raws {
            if let Some(content)=resolve_favorite(conn,&username,&kind,&reference_id,&group_id)?{
                out.push(json!({"id":id,"kind":kind,"reference_id":reference_id,
                    "group_id":group_id,"saved_at_ms":created_at_ms,"content":content}));
            }
        }
        Ok(out)
    }).await?;
    Ok(Json(json!({"favorites":items})))
}
async fn remove_favorite(
    State(state):State<AppState>,headers:HeaderMap,Path(id):Path<String>
) -> Result<Json<Value>,ApiError> {
    let username=session(&state,&headers).await?.username;
    if !hex_id(&id,32){return Err(not_found());}
    let changed=with_db(state.db,move|conn|{
        conn.execute("DELETE FROM account_favorites WHERE id=?1 AND username=?2",
           params![id,username]).map_err(|_|internal())
    }).await?;
    if changed==0{return Err(not_found());}
    Ok(Json(json!({"deleted":true})))
}
async fn devices(State(state):State<AppState>,headers:HeaderMap)->Result<Json<Value>,ApiError>{
    let current=session(&state,&headers).await?;
    let rows=with_db(state.db,move |conn|{
        let mut stmt=conn.prepare(
            "SELECT device_id,expires_at_ms FROM account_sessions
             WHERE username=?1 AND expires_at_ms>?2 ORDER BY expires_at_ms DESC,device_id"
        ).map_err(|_|internal())?;
        let rows=stmt.query_map(params![current.username,now_ms()],|r|
            Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?))
        ).map_err(|_|internal())?
          .collect::<rusqlite::Result<Vec<_>>>().map_err(|_|internal())?;
        Ok(rows.into_iter().map(|(id,expires)|
            json!({"device_id":id,"expires_at_ms":expires,"current":id==current.device_id})
        ).collect::<Vec<_>>())
    }).await?;
    Ok(Json(json!({"devices":rows})))
}
async fn revoke_device(
    State(state):State<AppState>,headers:HeaderMap,Path(id):Path<String>
)->Result<Json<Value>,ApiError>{
    let current=session(&state,&headers).await?;
    if !hex_id(&id,32){return Err(not_found());}
    if id==current.device_id{return Err(bad_request("use logout for current session"));}
    let changed=with_db(state.db,move|conn|
        conn.execute("DELETE FROM account_sessions WHERE username=?1 AND device_id=?2",
            params![current.username,id]).map_err(|_|internal())
    ).await?;
    if changed==0{return Err(not_found());}
    Ok(Json(json!({"revoked":true})))
}
async fn revoke_others(State(state):State<AppState>,headers:HeaderMap)
    ->Result<Json<Value>,ApiError>{
    let current=session(&state,&headers).await?;
    let count=with_db(state.db,move|conn|
        conn.execute("DELETE FROM account_sessions WHERE username=?1 AND device_id<>?2",
            params![current.username,current.device_id]).map_err(|_|internal())
    ).await?;
    Ok(Json(json!({"revoked_count":count})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PasswordUpdate { old_password:String,new_password:String }
async fn change_password(
    State(state):State<AppState>,headers:HeaderMap,Json(input):Json<PasswordUpdate>
)->Result<Json<Value>,ApiError>{
    let current=session(&state,&headers).await?;
    if !(6..=256).contains(&input.old_password.len()) ||
       !(12..=256).contains(&input.new_password.len()) ||
       input.old_password==input.new_password {
        return Err(bad_request("new password must differ and contain 12-256 bytes"));
    }
    let username=current.username;
    let account=username.clone();
    let previous=with_db(state.db.clone(),move|conn|{
        conn.query_row("SELECT password_hash FROM accounts WHERE username=?1",
            [&account],|r|r.get::<_,String>(0)).map_err(|_|internal())
    }).await?;
    let compare=previous.clone();
    let replacement=password_work(move||{
        let parsed=PasswordHash::new(&compare).map_err(|_|internal())?;
        Argon2::default().verify_password(input.old_password.as_bytes(),&parsed)
          .map_err(|_|ApiError(StatusCode::FORBIDDEN,"wrong current password".into()))?;
        let salt=SaltString::encode_b64(&random_bytes::<16>()?).map_err(|_|internal())?;
        Argon2::default().hash_password(input.new_password.as_bytes(),&salt)
          .map(|x|x.to_string()).map_err(|_|internal())
    }).await?;
    let device=current.device_id;
    with_db(state.db,move|conn|{
        let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|internal())?;
        let changed=tx.execute(
            "UPDATE accounts SET password_hash=?1 WHERE username=?2 AND password_hash=?3",
            params![replacement,username,previous]
        ).map_err(|_|internal())?;
        if changed!=1{return Err(ApiError(StatusCode::CONFLICT,"password changed on another device".into()));}
        tx.execute("DELETE FROM account_sessions WHERE username=?1 AND device_id<>?2",
            params![username,device]).map_err(|_|internal())?;
        tx.commit().map_err(|_|internal())?;
        Ok(())
    }).await?;
    Ok(Json(json!({"changed":true,"other_sessions_revoked":true})))
}
fn preferences(conn:&Connection,username:&str)->Result<Value,ApiError>{
    let pref:Option<(bool,bool,bool)>=conn.query_row(
        "SELECT allow_friend_requests,notify_friend_requests,notify_group_invites
         FROM account_preferences WHERE username=?1",[username],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))
    ).optional().map_err(|_|internal())?;
    let (allow,friend,group)=pref.unwrap_or((true,true,true));
    Ok(json!({"allow_friend_requests":allow,
              "notify_friend_requests":friend,"notify_group_invites":group}))
}
async fn get_preferences(State(state):State<AppState>,headers:HeaderMap)
->Result<Json<Value>,ApiError>{
    let account=session(&state,&headers).await?.username;
    Ok(Json(with_db(state.db,move|conn|preferences(conn,&account)).await?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PreferenceUpdate{
    allow_friend_requests:bool,notify_friend_requests:bool,notify_group_invites:bool
}
async fn save_preferences(
    State(state):State<AppState>,headers:HeaderMap,Json(input):Json<PreferenceUpdate>
)->Result<Json<Value>,ApiError>{
    let account=session(&state,&headers).await?.username;
    let data=with_db(state.db,move|conn|{
        conn.execute(
            "INSERT INTO account_preferences(username,allow_friend_requests,notify_friend_requests,notify_group_invites)
             VALUES (?1,?2,?3,?4)
             ON CONFLICT(username) DO UPDATE SET
               allow_friend_requests=excluded.allow_friend_requests,
               notify_friend_requests=excluded.notify_friend_requests,
               notify_group_invites=excluded.notify_group_invites",
            params![account,input.allow_friend_requests,input.notify_friend_requests,input.notify_group_invites]
        ).map_err(|_|internal())?;
        preferences(conn,&account)
    }).await?;
    Ok(Json(data))
}
