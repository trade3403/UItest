#!/usr/bin/env python3
"""3-account real Rust/SQLite Me profile, avatar isolation, and own Moments."""
import sqlite3
from account_smoke_test import account_server, http_client
from media_phase2_test import binary

PASSWORD = "phase-4-profile-password-2026"


def run(base, database):
    call = http_client(base)
    accounts = {}
    for username in ("alice", "bob", "carol"):
        identity = {"username": username, "password": PASSWORD}
        call("/api/v1/register", body=identity, status=201)
        accounts[username] = call("/api/v1/login", body=identity)["access_token"]
    a, b, c = [accounts[name] for name in ("alice","bob","carol")]
    url = "/api/v1/profile/me"
    call(url, status=401)
    call(url, body={"display_name":"bad","bio":"","region":""}, status=401)
    initial = call(url, token=a)
    assert initial["username"] == initial["display_name"] == "alice"
    assert initial["avatar"] is None
    assert initial["stats"] == {"friends": 0,"groups": 0,"moments": 0}
    call(url, token=a, body={"display_name":"","bio":"","region":""}, status=400)
    call(url, token=a, body={"display_name":"字"*30,"bio":"","region":""}, status=400)
    call(url, token=a, body={"display_name":"Alice","bio":"字"*90,"region":""}, status=400)
    call(url, token=a, body={"display_name":"Alice","bio":"","region":"字"*30}, status=400)
    image = bytes.fromhex("89504e470d0a1a0a0000000d49484452") + b"profile image fixture" * 7
    avatar = binary(base, "/api/v1/attachments", token=a, data=image, kind="image",
                    filename="alice-photo.png", mime="image/png", status=201)
    aid = avatar["id"]
    file_ref = binary(base, "/api/v1/attachments", token=a, data=b"%PDF-1.4",
                      kind="file", filename="document.pdf",
                      mime="application/pdf", status=201)["id"]
    update = {"display_name":"Alice 山风","bio":"探索世界，记录生活","region":"Tokyo","avatar_id":aid}
    call(url, token=b, body=update, status=404)
    call(url, token=a, body={**update,"avatar_id":file_ref}, status=400)
    call(url, token=a, body={**update,"clear_avatar":True}, status=400)
    saved = call(url, token=a, body=update)
    assert saved["display_name"] == update["display_name"]
    assert saved["bio"] == update["bio"]
    assert saved["region"] == "Tokyo"
    assert saved["avatar"]["id"] == aid
    assert binary(base, "/api/v1/attachments/" + aid, a) == image
    binary(base, "/api/v1/attachments/" + aid, b, status=404)
    binary(base, "/api/v1/attachments/" + aid, c, status=404)
    assert call(url, token=b)["display_name"] == "bob"
    print("PASS: authenticated profile update, avatar ownership and stranger isolation")

    request = call("/api/v1/friend-requests", token=b, body={
        "recipient_id":"alice","message":"Hi, let's add each other",
    })["id"]
    call("/api/v1/friend-requests/" + request + "/response", token=a,
         body={"decision":"accept"})
    assert binary(base, "/api/v1/attachments/" + aid, b) == image
    binary(base, "/api/v1/attachments/" + aid, c, status=404)
    group = call("/api/v1/groups", token=a, body={"name":"Profile room"}, status=201)
    assert len(group["id"]) == 32
    first = call("/api/v1/moments", token=a, body={
        "body":"我的第一条朋友圈", "image_ids":[],
    }, status=201)
    assert len(first["id"]) == 32
    mine = call("/api/v1/moments?mine=1", token=a)["moments"]
    assert [item["id"] for item in mine] == [first["id"]]
    assert call("/api/v1/moments?mine=1", token=b)["moments"] == []
    assert [item["id"] for item in call("/api/v1/moments", token=b)["moments"]] == [first["id"]]
    call("/api/v1/moments?mine=2", token=a, status=400)
    assert call(url, token=a)["stats"] == {"friends":1,"groups":1,"moments":1}
    assert call(url, token=b)["stats"]["friends"] == 1
    print("PASS: friends/groups/own-posts real counts and own-only Moments filtering")

    call("/api/v1/logout", token=a, body={}, status=204)
    call(url, token=a, status=401)
    identity = {"username":"alice","password":PASSWORD}
    new_token = call("/api/v1/login", body=identity)["access_token"]
    persisted = call(url, token=new_token)
    assert persisted["display_name"] == "Alice 山风"
    assert persisted["avatar"]["id"] == aid
    assert persisted["stats"] == {"friends":1,"groups":1,"moments":1}
    updated = call(url, token=new_token, body={
        "display_name":"Alice 新昵称","bio":"New signature","region":"Osaka",
        "clear_avatar":True,
    })
    assert updated["avatar"] is None
    binary(base, "/api/v1/attachments/" + aid, b, status=404)
    with sqlite3.connect(database) as db:
        row = db.execute(
            "SELECT display_name,bio,region,avatar_attachment_id FROM account_profiles WHERE username='alice'"
        ).fetchone()
        assert row == ("Alice 新昵称","New signature","Osaka",None)
    print("PASS: server persistence across logout/login; avatar removal revokes friend access")


if __name__ == "__main__":
    with account_server() as (base, db):
        run(base, db)
