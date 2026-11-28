#!/usr/bin/env python3
"""Actual Rust/SQLite binary media integration; no HTTP stubs or fake uploads."""
import json
import sqlite3
import urllib.error
import urllib.request
from urllib.parse import urlencode

from account_smoke_test import account_server, http_client

PASSWORD = "phase-2-test-password-2026"


def binary(base, path, token=None, *, data=None, kind=None, filename=None,
           mime="application/octet-stream", status=200):
    if filename is not None:
        path += "?" + urlencode({"kind": kind, "filename": filename})
    headers = {"Accept": "application/octet-stream"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if data is not None:
        headers["Content-Type"] = mime
    request = urllib.request.Request(base + path, headers=headers, data=data,
                                     method="POST" if data is not None else "GET")
    try:
        response = urllib.request.urlopen(request, timeout=20)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        raw = response.read()
        assert response.status == status, (path, response.status, status, raw[:500])
        return json.loads(raw) if status == 201 else raw


def run(base, database):
    call = http_client(base)
    tokens = {}
    for user in ("alice", "bob", "carol"):
        account = {"username": user, "password": PASSWORD}
        call("/api/v1/register", body=account, status=201)
        tokens[user] = call("/api/v1/login", body=account)["access_token"]
    alice, bob, carol = [tokens[user] for user in ("alice", "bob", "carol")]

    png = bytes.fromhex("89504e470d0a1a0a0000000d49484452") + b"\x00" * 96
    audio = b"\x1a\x45\xdf\xa3" + b"real voice bytes from the test fixture"
    document = b"%PDF-1.4\n1 0 obj\nendobj\n%%EOF\n"
    uploads = [
        ("image", "test-photo.png", "image/png", png),
        ("voice", "test-voice.webm", "audio/webm", audio),
        ("file", "report.pdf", "application/pdf", document),
    ]
    ids = []
    attachment = "/api/v1/attachments"
    binary(base, attachment, data=png, kind="image", filename="photo.png", mime="image/png", status=401)
    binary(base, attachment, token=alice, data=png,
           kind="image", filename="photo.png", mime="text/plain", status=415)
    for kind, filename, mime, raw in uploads:
        item = binary(base, attachment, token=alice, data=raw, kind=kind,
                      filename=filename, mime=mime, status=201)
        assert item["kind"] == kind and item["size_bytes"] == len(raw)
        aid = item["id"]
        ids.append(aid)
        assert binary(base, attachment + "/" + aid, alice) == raw
        binary(base, attachment + "/" + aid, bob, status=404)
        binary(base, attachment + "/" + aid, carol, status=404)
    print("PASS: three real binary uploads, MIME checks, ownership and no premature sharing")

    for index, ((kind, name, mime, raw), aid) in enumerate(zip(uploads, ids)):
        payload = {"recipient_id": "bob", "client_msg_id": f"dm-media-{index}",
                   "attachment_id": aid, "body": ""}
        mid = call("/api/v1/messages", token=alice, body=payload)["server_msg_id"]
        assert call("/api/v1/messages", token=alice, body=payload)["server_msg_id"] == mid
        latest = call("/api/v1/conversations/alice/messages", token=bob)["messages"][0]
        assert latest["attachment"]["id"] == aid
        assert latest["attachment"]["content_type"] == mime
        assert binary(base, attachment + "/" + aid, bob) == raw
        binary(base, attachment + "/" + aid, carol, status=404)
        call("/api/v1/messages", token=bob, body={
            "recipient_id": "carol", "client_msg_id": f"stolen-media-{index}",
            "attachment_id": aid, "body": "",
        }, status=404)
    assert len(call("/api/v1/conversations/alice/messages", token=bob)["messages"]) == 3
    print("PASS: DM photo, voice and document bytes persisted; non-recipient and cross-account access denied")

    owner_group = call("/api/v1/groups", token=alice, body={"name": "media-room"}, status=201)["id"]
    path = "/api/v1/groups/" + owner_group + "/messages"
    pre_join = binary(base, attachment, token=alice, data=b"pre-join-secret",
                      kind="file", filename="secret.bin", mime="application/octet-stream", status=201)["id"]
    call(path, token=alice, body={"client_msg_id": "before-bob", "attachment_id": pre_join, "body": ""})
    join = call("/api/v1/group-join-requests", token=bob, body={"group_id": owner_group})["id"]
    call("/api/v1/group-join-requests/" + join + "/response", token=alice,
         body={"decision": "accept"})
    assert call(path, token=bob)["messages"] == []
    binary(base, attachment + "/" + pre_join, bob, status=404)

    group_media = binary(base, attachment, token=bob, data=png, kind="image",
                         filename="in-group.png", mime="image/png", status=201)["id"]
    call(path, token=bob, body={"client_msg_id": "group-photo", "attachment_id": group_media, "body": ""})
    assert call(path, token=alice)["messages"][0]["attachment"]["id"] == group_media
    assert binary(base, attachment + "/" + group_media, alice) == png
    binary(base, attachment + "/" + group_media, carol, status=404)
    call(path, token=carol, body={"client_msg_id": "not-member",
                                 "attachment_id": group_media, "body": ""}, status=404)

    invite = call("/api/v1/groups/" + owner_group + "/invitations", token=alice,
                  body={"username": "carol"})["id"]
    call("/api/v1/group-invitations/" + invite + "/response", token=carol,
         body={"decision": "accept"})
    binary(base, attachment + "/" + group_media, carol, status=404)
    after = binary(base, attachment, token=alice, data=audio, kind="voice",
                   filename="new-voice.webm", mime="audio/webm", status=201)["id"]
    call(path, token=alice, body={"client_msg_id": "post-join-voice", "attachment_id": after, "body": ""})
    assert binary(base, attachment + "/" + after, carol) == audio
    assert [m["attachment"]["kind"] for m in call(path, token=carol)["messages"]] == ["voice"]
    print("PASS: group media access restricted to post-join messages; new member sees only authorized files")

    with sqlite3.connect(database) as conn:
        assert conn.execute("SELECT COUNT(*) FROM attachments").fetchone()[0] == 6
        assert conn.execute("SELECT COUNT(*) FROM messages WHERE attachment_json IS NOT NULL").fetchone()[0] == 3
        assert conn.execute("SELECT COUNT(*) FROM group_messages WHERE attachment_json IS NOT NULL").fetchone()[0] == 3
        assert conn.execute("SELECT content FROM attachments WHERE id=?", (ids[0],)).fetchone()[0] == png
    print("PASS: SQLite stores original binary contents and references")


if __name__ == "__main__":
    with account_server() as (base, database):
        run(base, database)
