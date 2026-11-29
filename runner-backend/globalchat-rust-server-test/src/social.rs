//! Account-authorized friend requests and owner-reviewed joins.
//! All mutations are committed in SQLite before a live notification is sent.
use super::{bad_request, hex_id, internal, random_bytes, session, validate_username, with_db, AppState};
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
        "CREATE TABLE IF NOT EXISTS friend_requests (
            id TEXT PRIMARY KEY NOT NULL,
            sender TEXT NOT NULL REFERENCES accounts(username),
            recipient TEXT NOT NULL REFERENCES accounts(username),
            message TEXT NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('pending','accepted','rejected')),
            created_at_ms INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_pending
          ON friend_requests(sender, recipient) WHERE state = 'pending';
        CREATE INDEX IF NOT EXISTS friend_requests_incoming
          ON friend_requests(recipient, state, created_at_ms);
        CREATE TABLE IF NOT EXISTS friendships (
            user_a TEXT NOT NULL REFERENCES accounts(username),
            user_b TEXT NOT NULL REFERENCES accounts(username),
            accepted_at_ms INTEGER NOT NULL,
            PRIMARY KEY (user_a, user_b),
            CHECK (user_a < user_b)
        );
        CREATE INDEX IF NOT EXISTS friendships_b ON friendships(user_b, user_a);
        CREATE TABLE IF NOT EXISTS group_join_requests (
            id TEXT PRIMARY KEY NOT NULL,
            group_id TEXT NOT NULL REFERENCES chat_groups(id),
            requester TEXT NOT NULL REFERENCES accounts(username),
            state TEXT NOT NULL CHECK (state IN ('pending','accepted','rejected')),
            created_at_ms INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS group_join_pending
          ON group_join_requests(group_id, requester) WHERE state = 'pending';
        CREATE INDEX IF NOT EXISTS group_join_by_requester
          ON group_join_requests(requester, state, created_at_ms);"
    )
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/friends", get(friends))
        .route("/api/v1/friend-requests", get(friend_requests).post(request_friend))
        .route("/api/v1/friend-requests/{id}/response", post(friend_response))
        .route("/api/v1/group-join-requests", get(join_requests).post(request_join))
        .route("/api/v1/group-join-requests/{id}/response", post(join_response))
}

fn pair(a: &str, b: &str) -> (String, String) {
    if a < b { (a.to_owned(), b.to_owned()) } else { (b.to_owned(), a.to_owned()) }
}

fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "request not found".into())
}

fn conflict(message: &str) -> ApiError {
    ApiError(StatusCode::CONFLICT, message.into())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewFriendRequest {
    recipient_id: String,
    message: Option<String>,
}

async fn request_friend(
    State(state): State<AppState>, headers: HeaderMap, Json(input): Json<NewFriendRequest>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    let peer = input.recipient_id;
    let message = input.message.unwrap_or_default().trim().to_owned();
    if !validate_username(&peer) || actor == peer || message.len() > 300 {
        return Err(bad_request("invalid friend request"));
    }
    let target = peer.clone();
    let (id, created, notify) = with_db(state.db, move |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| internal())?;
        let exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM accounts WHERE username=?1)", [&peer], |r| r.get(0)
        ).map_err(|_| internal())?;
        if !exists { return Err(ApiError(StatusCode::NOT_FOUND, "account not found".into())); }
        let (allowed, notify): (bool,bool) = tx.query_row(
            "SELECT COALESCE((SELECT allow_friend_requests FROM account_preferences WHERE username=?1),1),
                    COALESCE((SELECT notify_friend_requests FROM account_preferences WHERE username=?1),1)",
            [&peer], |r| Ok((r.get(0)?,r.get(1)?))
        ).map_err(|_| internal())?;
        if !allowed { return Err(ApiError(StatusCode::FORBIDDEN,"recipient disabled friend requests".into())); }
        let (a,b) = pair(&actor, &peer);
        let friends: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM friendships WHERE user_a=?1 AND user_b=?2)",
            params![a,b], |r| r.get(0),
        ).map_err(|_| internal())?;
        if friends { return Err(conflict("already friends")); }
        let reverse: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM friend_requests WHERE sender=?1 AND recipient=?2 AND state='pending')",
            params![peer, actor], |r| r.get(0),
        ).map_err(|_| internal())?;
        if reverse { return Err(conflict("please respond to the incoming friend request")); }
        let pending: Option<String> = tx.query_row(
            "SELECT id FROM friend_requests WHERE sender=?1 AND recipient=?2 AND state='pending'",
            params![actor, peer], |r| r.get(0),
        ).optional().map_err(|_| internal())?;
        if let Some(id) = pending { return Ok((id,false,notify)); }
        let id = hex::encode(random_bytes::<16>()?);
        tx.execute(
            "INSERT INTO friend_requests(id,sender,recipient,message,state,created_at_ms)
             VALUES (?1,?2,?3,?4,'pending',?5)",
            params![id, actor, peer, message, now_ms()],
        ).map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok((id,true,notify))
    }).await?;
    if created && notify { state.live.notify(&target); }
    Ok(Json(json!({"id":id,"state":"pending"})))
}

async fn friend_requests(
    State(state): State<AppState>, headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    let result = with_db(state.db, move |conn| {
        let mut stmt = conn.prepare(
            "SELECT id,sender,recipient,message,state,created_at_ms FROM friend_requests
             WHERE (recipient=?1 AND state='pending') OR (sender=?1 AND state='pending')
             ORDER BY created_at_ms DESC,id",
        ).map_err(|_| internal())?;
        let rows = stmt.query_map([&actor], |r| {
            Ok((
                r.get::<_,String>(0)?,r.get::<_,String>(1)?,
                r.get::<_,String>(2)?,r.get::<_,String>(3)?,
                r.get::<_,String>(4)?,r.get::<_,i64>(5)?
            ))
        }).map_err(|_| internal())?;
        let mut incoming = Vec::new();
        let mut outgoing = Vec::new();
        for row in rows {
            let (id,sender,recipient,message,state,created_at_ms) = row.map_err(|_| internal())?;
            if recipient == actor {
                incoming.push(json!({"id":id,"username":sender,"message":message,
                    "state":state,"created_at_ms":created_at_ms}));
            } else {
                outgoing.push(json!({"id":id,"username":recipient,"message":message,
                    "state":state,"created_at_ms":created_at_ms}));
            }
        }
        Ok(json!({"incoming":incoming,"outgoing":outgoing}))
    }).await?;
    Ok(Json(result))
}

async fn friends(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    let result = with_db(state.db, move |conn| {
        let mut stmt = conn.prepare(
            "SELECT CASE WHEN user_a=?1 THEN user_b ELSE user_a END, accepted_at_ms
             FROM friendships WHERE user_a=?1 OR user_b=?1 ORDER BY accepted_at_ms DESC"
        ).map_err(|_| internal())?;
        let rows = stmt.query_map([actor], |r| {
            Ok(json!({"username":r.get::<_,String>(0)?,"since_ms":r.get::<_,i64>(1)?}))
        }).map_err(|_| internal())?;
        let friends = rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|_| internal())?;
        Ok(json!({"friends":friends}))
    }).await?;
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(rename_all="snake_case")]
enum Decision { Accept, Reject }

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Review { decision: Decision }

async fn friend_response(
    State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>,
    Json(input): Json<Review>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state, &headers).await?.username;
    if !hex_id(&id, 32) { return Err(not_found()); }
    let outcome = match input.decision { Decision::Accept => "accepted", Decision::Reject => "rejected" };
    let (sender, changed) = with_db(state.db, move |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| internal())?;
        let found: Option<(String,String)> = tx.query_row(
            "SELECT sender,state FROM friend_requests WHERE id=?1 AND recipient=?2",
            params![id,actor], |r| Ok((r.get(0)?,r.get(1)?)),
        ).optional().map_err(|_| internal())?;
        let (sender,current) = found.ok_or_else(not_found)?;
        if current == outcome { return Ok((sender,false)); }
        if current != "pending" { return Err(conflict("request already resolved")); }
        if outcome == "accepted" {
            let (a,b)=pair(&sender,&actor);
            tx.execute(
                "INSERT OR IGNORE INTO friendships(user_a,user_b,accepted_at_ms) VALUES (?1,?2,?3)",
                params![a,b,now_ms()],
            ).map_err(|_| internal())?;
        }
        tx.execute("UPDATE friend_requests SET state=?1 WHERE id=?2",params![outcome,id])
            .map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok((sender,true))
    }).await?;
    if changed { state.live.notify(&sender); }
    Ok(Json(json!({"state":outcome,"username":sender})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewJoin { group_id: String }

async fn request_join(
    State(state): State<AppState>, headers: HeaderMap, Json(input): Json<NewJoin>,
) -> Result<Json<Value>, ApiError> {
    let actor = session(&state,&headers).await?.username;
    let group = input.group_id;
    if !hex_id(&group,32) { return Err(bad_request("invalid group id")); }
    let (id, owner, created) = with_db(state.db, move |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| internal())?;
        let owner: String = tx.query_row("SELECT owner FROM chat_groups WHERE id=?1", [&group], |r| r.get(0))
            .optional().map_err(|_| internal())?
            .ok_or(ApiError(StatusCode::NOT_FOUND, "group not found".into()))?;
        let member: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM group_members WHERE group_id=?1 AND username=?2)",
            params![group,actor], |r| r.get(0)
        ).map_err(|_| internal())?;
        if member { return Err(conflict("already a group member")); }
        let pending: Option<String> = tx.query_row(
            "SELECT id FROM group_join_requests WHERE group_id=?1 AND requester=?2 AND state='pending'",
            params![group,actor], |r| r.get(0),
        ).optional().map_err(|_| internal())?;
        if let Some(id) = pending { return Ok((id,owner,false)); }
        let id=hex::encode(random_bytes::<16>()?);
        tx.execute(
            "INSERT INTO group_join_requests(id,group_id,requester,state,created_at_ms)
             VALUES (?1,?2,?3,'pending',?4)",
            params![id,group,actor,now_ms()],
        ).map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok((id,owner,true))
    }).await?;
    if created { state.live.notify(&owner); }
    Ok(Json(json!({"id":id,"state":"pending"})))
}

async fn join_requests(
    State(state): State<AppState>, headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let actor=session(&state,&headers).await?.username;
    let result=with_db(state.db,move |conn| {
        let mut stmt=conn.prepare(
            "SELECT r.id,r.group_id,g.name,r.requester,r.created_at_ms
             FROM group_join_requests r JOIN chat_groups g ON g.id=r.group_id
             WHERE g.owner=?1 AND r.state='pending' ORDER BY r.created_at_ms DESC"
        ).map_err(|_| internal())?;
        let incoming=stmt.query_map([&actor], |r| Ok(json!({
            "id":r.get::<_,String>(0)?,"group_id":r.get::<_,String>(1)?,
            "group_name":r.get::<_,String>(2)?,"username":r.get::<_,String>(3)?,
            "created_at_ms":r.get::<_,i64>(4)?
        }))).map_err(|_| internal())?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(|_| internal())?;
        let mut sent=conn.prepare(
            "SELECT r.id,r.group_id,g.name,r.state,r.created_at_ms FROM group_join_requests r
             JOIN chat_groups g ON g.id=r.group_id
             WHERE r.requester=?1 ORDER BY r.created_at_ms DESC LIMIT 50",
        ).map_err(|_| internal())?;
        let outgoing=sent.query_map([actor],|r| Ok(json!({
            "id":r.get::<_,String>(0)?,"group_id":r.get::<_,String>(1)?,
            "group_name":r.get::<_,String>(2)?,"state":r.get::<_,String>(3)?,
            "created_at_ms":r.get::<_,i64>(4)?
        }))).map_err(|_| internal())?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(|_| internal())?;
        Ok(json!({"incoming":incoming,"outgoing":outgoing}))
    }).await?;
    Ok(Json(result))
}

async fn join_response(
    State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>,
    Json(input): Json<Review>,
) -> Result<Json<Value>, ApiError> {
    let actor=session(&state,&headers).await?.username;
    if !hex_id(&id,32) { return Err(not_found()); }
    let outcome=match input.decision {Decision::Accept=>"accepted",Decision::Reject=>"rejected"};
    let (requester,group,changed)=with_db(state.db,move |conn| {
        let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| internal())?;
        let found: Option<(String,String,String)>=tx.query_row(
            "SELECT r.requester,r.group_id,r.state FROM group_join_requests r
             JOIN chat_groups g ON g.id=r.group_id WHERE r.id=?1 AND g.owner=?2",
            params![id,actor], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
        ).optional().map_err(|_| internal())?;
        let (requester,group,current)=found.ok_or_else(not_found)?;
        if current==outcome { return Ok((requester,group,false)); }
        if current!="pending" { return Err(conflict("join request already resolved")); }
        if outcome=="accepted" {
            tx.execute(
                "INSERT INTO group_members(group_id,username,joined_after)
                 VALUES (?1,?2,(SELECT COALESCE(MAX(id),0) FROM group_messages WHERE group_id=?1))
                 ON CONFLICT(group_id,username) DO NOTHING",
                params![group,requester],
            ).map_err(|_| internal())?;
            tx.execute(
                "UPDATE group_invitations SET state='superseded'
                 WHERE group_id=?1 AND invitee=?2 AND state='pending'",
                params![group,requester],
            ).map_err(|_| internal())?;
        }
        tx.execute("UPDATE group_join_requests SET state=?1 WHERE id=?2",params![outcome,id])
            .map_err(|_| internal())?;
        tx.commit().map_err(|_| internal())?;
        Ok((requester,group,true))
    }).await?;
    if changed { state.live.notify(&requester); }
    Ok(Json(json!({"group_id":group,"state":outcome})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn canonical_friend_pair() {
        assert_eq!(pair("bob", "alice"), ("alice".to_string(), "bob".to_string()));
        assert_eq!(pair("alice", "bob"), ("alice".to_string(), "bob".to_string()));
    }
}
