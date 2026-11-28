#!/usr/bin/env python3
"""Phase 1 three-account social integration against a real local Rust/SQLite server.

Never uses mocks or a public endpoint. Account fixture and database are temporary.
"""
import sqlite3
from account_smoke_test import account_server, http_client

PASSWORD = "globalchat-test-password-2026"

def run(base, database):
    call = http_client(base)
    tokens = {}
    for username in ("alice", "bob", "carol"):
        account = {"username": username, "password": PASSWORD}
        call("/api/v1/register", body=account, status=201)
        tokens[username] = call("/api/v1/login", body=account)["access_token"]

    alice, bob, carol = (tokens[name] for name in ("alice", "bob", "carol"))
    friend_path = "/api/v1/friend-requests"
    call(friend_path, token=None, status=401)
    call(friend_path, token=alice, body={"recipient_id": "alice"}, status=400)
    created = call(friend_path, token=alice, body={"recipient_id": "bob", "message": "please add"})
    fid = created["id"]
    assert call(friend_path, token=alice, body={
        "recipient_id": "bob", "message": "please add"
    })["id"] == fid
    assert len(call(friend_path, token=bob)["incoming"]) == 1
    response = friend_path + "/" + fid + "/response"
    call(response, token=carol, body={"decision": "accept"}, status=404)
    assert call(response, token=bob, body={"decision": "accept"})["state"] == "accepted"
    assert call(response, token=bob, body={"decision": "accept"})["state"] == "accepted"
    assert call("/api/v1/friends", token=alice)["friends"][0]["username"] == "bob"
    assert call("/api/v1/friends", token=bob)["friends"][0]["username"] == "alice"
    assert not call("/api/v1/friends", token=carol)["friends"]
    assert call(friend_path, token=alice, body={"recipient_id": "bob"}, status=409) is not None

    declined = call(friend_path, token=alice, body={"recipient_id": "carol"})["id"]
    assert call(friend_path + "/" + declined + "/response", token=carol,
                body={"decision": "reject"})["state"] == "rejected"
    assert not call("/api/v1/friends", token=carol)["friends"]
    print("PASS: friend request, idempotency, accept/reject, and account isolation")

    created_group = call("/api/v1/groups", token=alice, body={"name": "three-account-room"}, status=201)
    gid = created_group["id"]
    assert gid in [item["id"] for item in call("/api/v1/groups", token=alice)["groups"]]
    assert call("/api/v1/groups", token=bob)["groups"] == []
    group_messages = "/api/v1/groups/" + gid + "/messages"
    before = call(group_messages, token=alice, body={
        "client_msg_id": "msg-before-join", "body": "owner history"
    })["server_msg_id"]
    call(group_messages, token=bob, status=404)
    call(group_messages, token=carol, body={
        "client_msg_id": "unauthorized", "body": "should fail"
    }, status=404)
    request_path = "/api/v1/group-join-requests"
    join = call(request_path, token=bob, body={"group_id": gid})["id"]
    assert call(request_path, token=bob, body={"group_id": gid})["id"] == join
    assert len(call(request_path, token=alice)["incoming"]) == 1
    assert call(request_path, token=carol)["incoming"] == []
    review = request_path + "/" + join + "/response"
    call(review, token=carol, body={"decision": "accept"}, status=404)
    call(review, token=bob, body={"decision": "accept"}, status=404)
    assert call(review, token=alice, body={"decision": "accept"})["state"] == "accepted"
    assert call(review, token=alice, body={"decision": "accept"})["state"] == "accepted"
    assert gid in [item["id"] for item in call("/api/v1/groups", token=bob)["groups"]]
    assert call(group_messages, token=bob)["messages"] == []
    after = call(group_messages, token=bob, body={
        "client_msg_id": "msg-after-join", "body": "hello group"
    })["server_msg_id"]
    assert after > before
    assert [item["server_msg_id"] for item in call(group_messages, token=bob)["messages"]] == [after]
    assert [item["server_msg_id"] for item in call(group_messages, token=alice)["messages"]] == [after, before]
    call(group_messages, token=carol, status=404)
    print("PASS: group join approval, message send, pre-join privacy and nonmember isolation")

    invite = call("/api/v1/groups/" + gid + "/invitations", token=alice, body={
        "username": "carol"
    })["id"]
    assert len(call("/api/v1/group-invitations", token=carol)["invitations"]) == 1
    assert call("/api/v1/group-invitations/" + invite + "/response", token=carol, body={
        "decision": "accept"
    })["state"] == "accepted"
    assert call(group_messages, token=carol)["messages"] == []
    call(group_messages, token=alice, body={
        "client_msg_id": "post-carol-join", "body": "welcome carol"
    })
    assert [item["body"] for item in call(group_messages, token=carol)["messages"]] == ["welcome carol"]
    call("/api/v1/groups/" + gid + "/members/bob", token=carol, method="DELETE", status=403)

    with sqlite3.connect(database) as conn:
        assert conn.execute("SELECT COUNT(*) FROM friendships").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM friend_requests WHERE state='rejected'").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM group_join_requests WHERE state='accepted'").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM group_members WHERE group_id=?", (gid,)).fetchone()[0] == 3
        assert conn.execute("SELECT COUNT(*) FROM group_messages WHERE group_id=?", (gid,)).fetchone()[0] == 3
    print("PASS: SQLite relationships and messages persisted after committed requests")

if __name__ == "__main__":
    with account_server() as (base, database):
        run(base, database)
