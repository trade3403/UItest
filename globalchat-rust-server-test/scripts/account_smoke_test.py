#!/usr/bin/env python3
"""Exercise the isolated account API, using a disposable local database."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import base64
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlencode, urlsplit

from multi_device_scale_test import ROOT, free_port, stop_server


def connect_live(base, token):
    port = urlsplit(base).port
    connection = socket.create_connection(("127.0.0.1", port), timeout=4)
    key = base64.b64encode(os.urandom(16)).decode()
    connection.sendall((
        f"GET /api/v1/live HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
        "Upgrade: websocket\r\nConnection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
        f"Authorization: Bearer {token}\r\n\r\n"
    ).encode())
    return connection


def read_notification(stream):
    opcode, size = stream.read(2)
    assert opcode == 0x81 and size < 126
    return json.loads(stream.read(size))["type"]


def http_client(base):
    def call(path, *, body=None, token=None, status=200, method=None):
        headers = {}
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode()
        request = urllib.request.Request(base + path, data=data, headers=headers, method=method)
        try:
            response = urllib.request.urlopen(request, timeout=10)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            raw = response.read()
            expected = status if isinstance(status, tuple) else (status,)
            assert response.status in expected, (path, response.status, status)
            return json.loads(raw) if raw else None

    return call


def run(base, database):
    call = http_client(base)
    password = "Functional-test-password"
    alice = {"username": "alice", "password": password}
    bob = {"username": "bob", "password": password}
    carol = {"username": "carol", "password": password}
    call("/api/v1/session", status=401)
    call("/test/v1/messages", status=404)
    call("/api/v1/register", body=alice, status=201)
    call("/api/v1/register", body=bob, status=201)
    call("/api/v1/register", body=alice, status=409)
    call("/api/v1/login", body={**bob, "password": password + "-wrong"}, status=401)
    alice_token = call("/api/v1/login", body=alice)["access_token"]
    first = call("/api/v1/login", body=bob)
    first_token = first["access_token"]
    second_token = call("/api/v1/login", body=bob)["access_token"]
    assert call("/api/v1/session", token=first_token)["username"] == "bob"

    message = {"recipient_id": "bob", "client_msg_id": "first", "body": "hello"}
    call("/api/v1/messages", body=message, status=401)
    sent = call("/api/v1/messages", body=message, token=alice_token)
    retry = call("/api/v1/messages", body=message, token=alice_token)
    mid = sent["server_msg_id"]
    assert retry["server_msg_id"] == mid and retry["duplicate_retry"]
    assert not call("/api/v1/messages", token=alice_token)["messages"]
    assert call("/api/v1/messages", token=first_token)["messages"][0]["sender_id"] == "alice"
    ack = {"server_msg_id": mid}
    call("/api/v1/acks", body=ack, token=first_token, status=409)
    assert call("/api/v1/sync", token=first_token)["messages"][0]["server_msg_id"] == mid
    assert call("/api/v1/acks", body=ack, token=first_token)["ack_cursor"] == mid
    assert call("/api/v1/sync", token=second_token)["messages"][0]["server_msg_id"] == mid

    call("/api/v1/logout", body={}, token=first_token, status=204)
    call("/api/v1/sync", token=first_token, status=401)
    renewed = call("/api/v1/login", body={**bob, "device_id": first["device_id"]})
    assert renewed["device_id"] == first["device_id"]
    assert not call("/api/v1/sync", token=renewed["access_token"])["messages"]
    assert call("/api/v1/session", token=second_token)["username"] == "bob"
    print("PASS: account registration, login, message isolation, ACK, and session renewal")

    call("/api/v1/register", body=carol, status=201)
    carol_token = call("/api/v1/login", body=carol)["access_token"]
    calls = "/api/v1/conversations"
    bob_history = calls + "/bob/messages"
    call(calls, status=401)
    call(bob_history, status=401)
    call(calls + "?before=0", token=alice_token, status=400)
    call(bob_history + "?limit=101", token=alice_token, status=400)
    assert call(calls, token=carol_token)["conversations"] == []

    reply = call("/api/v1/messages", token=second_token, body={
        "recipient_id": "alice", "client_msg_id": "reply", "body": "reply",
    })["server_msg_id"]
    other = call("/api/v1/messages", token=alice_token, body={
        "recipient_id": "carol", "client_msg_id": "other", "body": "other chat",
    })["server_msg_id"]
    latest = call(calls + "?limit=1", token=alice_token)
    assert latest["conversations"][0]["peer"] == "carol"
    assert latest["conversations"][0]["last_message"]["server_msg_id"] == other
    older = call(f"{calls}?limit=1&before={latest['next_before']}", token=alice_token)
    assert older["conversations"][0]["peer"] == "bob"
    assert older["conversations"][0]["last_message"]["server_msg_id"] == reply
    assert older["next_before"] is None

    newest = call(bob_history + "?limit=1", token=alice_token)
    assert [msg["server_msg_id"] for msg in newest["messages"]] == [reply]
    next_page = call(f"{bob_history}?before={newest['next_before']}", token=alice_token)
    assert [msg["server_msg_id"] for msg in next_page["messages"]] == [mid]
    assert next_page["next_before"] is None
    mirrored = call(calls + "/alice/messages", token=second_token)
    assert [msg["server_msg_id"] for msg in mirrored["messages"]] == [reply, mid]

    assert call(bob_history, token=carol_token)["messages"] == []
    only_own = call(calls + "/alice/messages", token=carol_token)
    assert [msg["server_msg_id"] for msg in only_own["messages"]] == [other]
    assert not call("/api/v1/sync", token=renewed["access_token"])["messages"]
    print("PASS: conversation recency, bidirectional history, pagination, and account isolation")

    read = calls + "/alice/read"
    bob_details = lambda token: call(calls, token=token)
    assert bob_details(second_token)["conversations"][0]["unread_count"] == 1
    newer = call("/api/v1/messages", token=alice_token, body={
        "recipient_id": "bob", "client_msg_id": "newer", "body": "second incoming",
    })["server_msg_id"]
    call(read, body={"server_msg_id": mid}, status=401)
    call(read, body={"server_msg_id": mid}, token=carol_token, status=404)
    call(read, body={"server_msg_id": reply}, token=second_token, status=404)
    call(calls + "/carol/read", body={"server_msg_id": newer}, token=second_token, status=404)
    before = bob_details(second_token)
    assert before["read_state_version"] == 0
    assert before["conversations"][0]["unread_count"] == 2

    marked = call(read, body={"server_msg_id": newer}, token=renewed["access_token"])
    assert marked == {"read_through_id": newer, "read_state_version": 1}
    refreshed = bob_details(second_token)
    assert refreshed["read_state_version"] == 1
    assert refreshed["conversations"][0]["unread_count"] == 0
    assert refreshed["conversations"][0]["read_through_id"] == newer
    assert call(read, body={"server_msg_id": mid}, token=second_token) == marked
    assert call(read, body={"server_msg_id": newer}, token=second_token) == marked

    pending = call("/api/v1/sync", token=second_token)
    assert pending["read_state_version"] == 1
    assert [msg["server_msg_id"] for msg in pending["messages"]] == [mid, newer]
    other_device = call("/api/v1/sync", token=renewed["access_token"])
    assert [msg["server_msg_id"] for msg in other_device["messages"]] == [newer]
    assert call("/api/v1/acks", body={"server_msg_id": newer}, token=second_token)["ack_cursor"] == newer
    assert call("/api/v1/sync", token=second_token)["messages"] == []
    print("PASS: shared read state, monotonic marks, and independent device delivery cursors")


    groups = "/api/v1/groups"
    group = groups + "/" + call(groups, body={"name": "CI group"}, token=alice_token, status=201)["id"]
    messages = group + "/messages"
    members = group + "/members"
    group_sync = group + "/sync"
    group_ack = group + "/acks"
    bob_device = renewed["access_token"]

    def group_send(sequence, token, status=200):
        return call(messages, body={"client_msg_id": sequence, "body": sequence},
                    token=token, status=status)

    old_mid = group_send("before-join", alice_token)["server_msg_id"]
    call(members, body={"username": "bob"}, token=alice_token, status=204)
    call(members, body={"username": "carol"}, token=second_token, status=403)
    assert call(groups, token=second_token)["groups"][0]["name"] == "CI group"
    assert call(groups, token=carol_token)["groups"] == []
    assert call(messages, token=second_token)["messages"] == []
    assert call(group_sync, token=second_token)["messages"] == []
    call(messages, token=carol_token, status=404)
    call(group_sync, token=carol_token, status=404)
    group_send("outsider-attempt", carol_token, status=404)
    with connect_live(base, second_token) as connection, connection.makefile("rb") as stream:
        assert stream.readline().split()[1] == b"101"
        for line in stream:
            if line == b"\r\n":
                break
        else:
            raise AssertionError("WebSocket upgrade headers ended early")
        assert read_notification(stream) == "ready"
        group_mid = group_send("new-for-bob", alice_token)["server_msg_id"]
        assert read_notification(stream) == "sync_required"

    retry = group_send("new-for-bob", alice_token)
    assert retry == {"server_msg_id": group_mid, "duplicate_retry": True}
    response = group_send("new-for-alice", second_token)
    reply_mid = response["server_msg_id"]
    assert reply_mid > group_mid > old_mid
    newest = call(messages + "?limit=1", token=second_token)
    assert [m["server_msg_id"] for m in newest["messages"]] == [reply_mid]
    older = call(f"{messages}?before={newest['next_before']}", token=second_token)
    assert [m["server_msg_id"] for m in older["messages"]] == [group_mid]

    group_read = group + "/read"
    summary = call(groups, token=second_token)["groups"][0]
    assert summary["unread_count"] == 1 and summary["read_through_id"] == 0
    call(group_read, body={"server_msg_id": group_mid}, status=401)
    call(group_read, body={"server_msg_id": group_mid}, token=carol_token, status=404)
    call(group_read, body={"server_msg_id": old_mid}, token=bob_device, status=404)
    call(group_read, body={"server_msg_id": reply_mid + 99}, token=bob_device, status=404)
    accepted_read = call(group_read, body={"server_msg_id": reply_mid}, token=bob_device)
    assert accepted_read == {"read_through_id": reply_mid}
    assert call(group_read, body={"server_msg_id": group_mid}, token=second_token) == accepted_read
    assert call(group_read, body={"server_msg_id": reply_mid}, token=second_token) == accepted_read
    summary = call(groups, token=second_token)["groups"][0]
    assert summary["unread_count"] == 0 and summary["read_through_id"] == reply_mid
    assert call(groups, token=alice_token)["groups"][0]["unread_count"] == 1

    ack_body = {"server_msg_id": group_mid}
    call(group_ack, body=ack_body, token=second_token, status=409)
    first_page = call(group_sync + "?limit=1", token=second_token)
    assert first_page["has_more"] and first_page["read_through_id"] == reply_mid
    assert [m["server_msg_id"] for m in first_page["messages"]] == [group_mid]
    assert call(group_ack, body=ack_body, token=second_token)["ack_cursor"] == group_mid
    pending = call(group_sync, token=bob_device)
    assert [m["server_msg_id"] for m in pending["messages"]] == [group_mid, reply_mid]
    assert pending["read_through_id"] == reply_mid

    call(members + "/bob", token=alice_token, method="DELETE", status=204)
    assert call(groups, token=second_token)["groups"] == []
    call(messages, token=second_token, status=404)
    call(group_sync, token=second_token, status=404)
    call(group_ack, body=ack_body, token=second_token, status=404)
    call(group_read, body={"server_msg_id": reply_mid}, token=second_token, status=404)
    group_send("removed-attempt", second_token, status=404)

    group_send("while-removed", alice_token)
    call(members, body={"username": "bob"}, token=alice_token, status=204)
    assert call(messages, token=second_token)["messages"] == []
    after_rejoin = call(group_sync, token=bob_device)
    assert after_rejoin["messages"] == [] and after_rejoin["read_through_id"] == 0
    assert call(groups, token=bob_device)["groups"][0]["unread_count"] == 0
    call(members + "/bob", token=second_token, method="DELETE", status=204)
    call(messages, token=bob_device, status=404)
    print("PASS: group membership, join boundary, notifications, and device-specific replay")

    invitations = "/api/v1/group-invitations"
    invite = group + "/invitations"
    call(members, token=second_token, status=404)
    pending = call(invite, body={"username": "bob"}, token=alice_token)
    assert call(invite, body={"username": "bob"}, token=alice_token) == pending
    assert call(invitations, token=carol_token)["invitations"] == []
    assert call(invitations, token=bob_device)["invitations"][0]["id"] == pending["id"]
    respond = f"{invitations}/{pending['id']}/response"
    call(respond, body={"decision": "accept"}, token=carol_token, status=404)
    call(messages, token=bob_device, status=404)
    call(members, token=bob_device, status=404)
    group_send("during-invitation", alice_token)
    accepted = call(respond, body={"decision": "accept"}, token=bob_device)
    assert accepted["state"] == "accepted"
    assert call(invitations, token=second_token)["invitations"] == []
    assert call(messages, token=second_token)["messages"] == []
    assert call(members, token=second_token)["members"] == [
        {"username": "alice", "role": "owner"}, {"username": "bob", "role": "member"},
    ]
    call(invite, body={"username": "carol"}, token=second_token, status=403)
    call(respond, body={"decision": "decline"}, token=bob_device, status=409)
    call(members + "/bob", token=alice_token, method="DELETE", status=204)
    assert call(respond, body={"decision": "accept"}, token=second_token) == accepted
    call(members, token=second_token, status=404)

    pending = call(invite, body={"username": "carol"}, token=alice_token)
    respond = f"{invitations}/{pending['id']}/response"
    declined = call(respond, body={"decision": "decline"}, token=carol_token)
    assert declined["state"] == "declined"
    assert call(respond, body={"decision": "decline"}, token=carol_token) == declined
    call(respond, body={"decision": "accept"}, token=carol_token, status=409)
    assert call(invitations, token=carol_token)["invitations"] == []
    call(members, token=carol_token, status=404)
    fresh = call(invite, body={"username": "carol"}, token=alice_token)
    assert fresh["id"] != pending["id"]
    call(members, body={"username": "carol"}, token=alice_token, status=204)
    assert call(invitations, token=carol_token)["invitations"] == []
    call(members + "/carol", token=alice_token, method="DELETE", status=204)
    call(f"{invitations}/{fresh['id']}/response", body={"decision": "accept"},
         token=carol_token, status=409)
    call(messages, token=carol_token, status=404)
    print("PASS: group invite consent, role listing, and safe retries after membership removal")

    transfer = group + "/ownership"
    assert call(group, token=alice_token)["announcement"] == ""
    call(group, token=carol_token, status=404)
    call(members, body={"username": "bob"}, token=alice_token, status=204)
    settings = {"name": " New Group Name ", "announcement": "Meeting at eight"}
    call(group, token=second_token, body=settings, method="PATCH", status=403)
    call(group, token=alice_token, body={}, method="PATCH", status=400)
    call(group, token=alice_token, body={"name": "   "}, method="PATCH", status=400)
    call(group, token=alice_token, body={"announcement": "x" * 2001},
         method="PATCH", status=400)
    updated = call(group, token=alice_token, body=settings, method="PATCH")
    assert updated["name"] == "New Group Name" and updated["announcement"] == "Meeting at eight"
    assert call(group, token=bob_device) == updated
    assert call(group, token=alice_token, body=settings, method="PATCH") == updated
    assert call(groups, token=second_token)["groups"][0]["name"] == updated["name"]
    call(transfer, token=second_token, body={"new_owner": "alice"}, status=403)
    call(transfer, token=alice_token, body={"new_owner": "carol"}, status=404)
    call(transfer, token=alice_token, body={"new_owner": "alice"}, status=400)

    assert call(transfer, token=alice_token, body={"new_owner": "bob"})["owner"] == "bob"
    assert call(members, token=alice_token)["members"] == [
        {"username": "alice", "role": "member"}, {"username": "bob", "role": "owner"},
    ]
    call(group, token=alice_token, body={"announcement": ""}, method="PATCH", status=403)
    call(members, token=alice_token, body={"username": "carol"}, status=403)
    cleared = call(group, token=bob_device, body={"announcement": ""}, method="PATCH")
    assert cleared["owner"] == "bob" and cleared["announcement"] == ""
    assert cleared["name"] == "New Group Name"
    call(members + "/bob", token=bob_device, method="DELETE", status=409)
    call(members + "/alice", token=alice_token, method="DELETE", status=204)
    call(group, token=alice_token, status=404)
    assert call(group, token=second_token)["owner"] == "bob"
    print("PASS: group details, announcements, and atomic ownership transfer")

    attachments = "/api/v1/attachments"

    def upload(token, kind, filename, mime, content):
        query = urlencode({"kind": kind, "filename": filename})
        request = urllib.request.Request(
            base + attachments + "?" + query, data=content,
            headers={"Authorization": f"Bearer {token}", "Content-Type": mime},
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            assert response.status == 201
            return json.load(response)

    def download(token, asset):
        request = urllib.request.Request(
            base + attachments + "/" + asset,
            headers={"Authorization": f"Bearer {token}"},
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            assert response.headers["Content-Disposition"] == "attachment"
            return response.read()

    image_bytes = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9kAAAAASUVORK5CYII="
    )
    image = upload(alice_token, "image", "图像.png", "image/png", image_bytes)
    image_path = attachments + "/" + image["id"]
    call(image_path, token=second_token, status=404)
    outgoing = {"recipient_id": "bob", "client_msg_id": "image", "attachment_id": image["id"]}
    call("/api/v1/messages", token=carol_token, body=outgoing, status=404)
    sent_image = call("/api/v1/messages", token=alice_token, body=outgoing)
    retried_image = call("/api/v1/messages", token=alice_token, body=outgoing)
    assert retried_image["server_msg_id"] == sent_image["server_msg_id"]
    assert retried_image["duplicate_retry"] is True
    assert call(bob_history, token=alice_token)["messages"][0]["attachment"] == image
    synced = call("/api/v1/sync", token=second_token)
    assert synced["messages"][-1]["attachment"] == image
    assert download(second_token, image["id"]) == image_bytes
    call(image_path, token=carol_token, status=404)

    file_bytes = b"file content" * 6500
    document = upload(second_token, "file", "file.bin", "application/octet-stream", file_bytes)
    assert download(bob_device, document["id"]) == file_bytes
    call("/api/v1/messages", token=alice_token,
         body={**outgoing, "attachment_id": document["id"]}, status=404)
    audio_bytes = (b"RIFF\x26\x00\x00\x00WAVEfmt "
                   b"\x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00"
                   b"\x40\x1f\x00\x00\x01\x00\x08\x00data\x02\x00\x00\x00\x80\x80")
    voice = upload(second_token, "voice", "voice.wav", "audio/wav", audio_bytes)
    call(members, body={"username": "carol"}, token=second_token, status=204)
    voice_msg = {"client_msg_id": "voice", "attachment_id": voice["id"]}
    call(messages, token=second_token, body=voice_msg)
    call(messages, token=second_token, body={**voice_msg, "attachment_id": document["id"]},
         status=409)
    call(messages, token=second_token, body={"client_msg_id": "file", "attachment_id": document["id"]})
    group_page = call(group_sync, token=carol_token)
    assert [item["attachment"]["kind"] for item in group_page["messages"]] == ["voice", "file"]
    assert download(carol_token, voice["id"]) == audio_bytes
    assert download(carol_token, document["id"]) == file_bytes
    call(members + "/carol", token=second_token, method="DELETE", status=204)
    call(attachments + "/" + voice["id"], token=carol_token, status=404)
    call(members, body={"username": "carol"}, token=second_token, status=204)
    call(attachments + "/" + document["id"], token=carol_token, status=404)
    print("PASS: image, file, voice, attachment replay and group download boundaries")


    private_messages = "/api/v1/messages"
    alice_history = "/api/v1/conversations/alice/messages"
    target = {"recipient_id": "bob", "client_msg_id": "reply-target", "body": "original private"}
    original = call(private_messages, token=alice_token, body=target)["server_msg_id"]
    reply = {"recipient_id": "alice", "client_msg_id": "reply-private", "body": "private reply",
             "reply_to_id": original}
    call(private_messages, token=second_token, body={**reply, "reply_to_id": 0}, status=400)
    call(private_messages, token=second_token, body={**reply, "recipient_id": "carol"}, status=404)
    call(private_messages, token=second_token, body={**reply, "reply_to_id": 9_000_000}, status=404)
    with ThreadPoolExecutor(max_workers=2) as pool:
        def send_reply(_):
            return call(private_messages, token=second_token, body=reply)
        retries = list(pool.map(send_reply, range(2)))
    private_reply = retries[0]["server_msg_id"]
    assert {item["server_msg_id"] for item in retries} == {private_reply}
    assert sum(item["duplicate_retry"] for item in retries) == 1
    call(private_messages, token=second_token, body={**reply, "reply_to_id": None}, status=409)
    assert call(f"{alice_history}/{original}", token=second_token)["body"] == target["body"]
    call(f"{alice_history}/{original}", token=carol_token, status=404)
    call(f"/api/v1/conversations/carol/messages/{original}", token=alice_token, status=404)
    assert call(alice_history, token=second_token)["messages"][0]["reply_to_id"] == original
    unread = call("/api/v1/conversations", token=alice_token)["conversations"][0]["last_message"]
    assert unread["server_msg_id"] == private_reply and unread["reply_to_id"] == original
    for path in (private_messages, "/api/v1/sync"):
        delivered = call(path, token=alice_token)["messages"]
        assert [item["reply_to_id"] for item in delivered if item["server_msg_id"] == private_reply] == [original]
    assert "reply_to_id" not in call(f"{alice_history}/{original}", token=second_token)

    reply_group_id = call("/api/v1/groups", token=alice_token,
                          body={"name": "Reply scope"}, status=201)["id"]
    reply_group = f"/api/v1/groups/{reply_group_id}"
    reply_group_messages = f"{reply_group}/messages"
    reply_group_members = f"{reply_group}/members"
    call(reply_group_members, token=alice_token, body={"username": "bob"}, status=204)
    original = call(reply_group_messages, token=alice_token,
                    body={"client_msg_id": "original", "body": "before carol joined"})["server_msg_id"]
    call(reply_group_members, token=alice_token, body={"username": "carol"}, status=204)
    group_reply = {"client_msg_id": "group-reply", "body": "group reply", "reply_to_id": original}
    call(reply_group_messages, token=carol_token, body=group_reply, status=404)
    call(messages, token=second_token, body=group_reply, status=404)
    group_reply_id = call(reply_group_messages, token=second_token, body=group_reply)["server_msg_id"]
    duplicate = call(reply_group_messages, token=second_token, body=group_reply)
    assert duplicate == {"server_msg_id": group_reply_id, "duplicate_retry": True}
    call(reply_group_messages, token=second_token, body={**group_reply, "reply_to_id": None}, status=409)
    old_message = f"{reply_group_messages}/{original}"
    call(old_message, token=carol_token, status=404)
    assert call(old_message, token=second_token)["body"] == "before carol joined"
    detail = f"{reply_group_messages}/{group_reply_id}"
    assert call(detail, token=alice_token)["reply_to_id"] == original
    assert "reply_to_id" not in call(detail, token=carol_token)
    for path in (reply_group_messages, f"{reply_group}/sync"):
        history = call(path, token=carol_token)["messages"]
        assert len(history) == 1 and history[0]["server_msg_id"] == group_reply_id
        assert "reply_to_id" not in history[0]
        assert any(item.get("reply_to_id") == original for item in call(path, token=second_token)["messages"])
    call(f"{reply_group_members}/bob", token=alice_token, method="DELETE", status=204)
    call(reply_group_members, token=alice_token, body={"username": "bob"}, status=204)
    call(old_message, token=second_token, status=404)
    call(reply_group_messages, token=second_token, body=group_reply, status=409)
    print("PASS: private and group message replies, idempotency and history boundaries")

    calls = "/api/v1/calls"

    def ring(request_id, media="video"):
        return call(calls, token=alice_token, body={
            "callee": "bob", "media": media, "request_id": request_id,
        })

    def action(path, token, decision, status=200):
        return call(path + "/actions", token=token, body={"action": decision}, status=status)

    with connect_live(base, second_token) as connection, connection.makefile("rb") as stream:
        assert stream.readline().split()[1] == b"101"
        for line in stream:
            if line == b"\r\n":
                break
        else:
            raise AssertionError("WebSocket upgrade headers ended early")
        assert read_notification(stream) == "ready"
        ringing = ring("videocall")
        assert read_notification(stream) == "sync_required"

    assert ringing["state"] == "ringing"
    assert ring("videocall")["id"] == ringing["id"]
    call(calls, token=alice_token, body={
        "callee": "bob", "media": "voice", "request_id": "videocall",
    }, status=409)
    path = calls + "/" + ringing["id"]
    for device in (second_token, bob_device):
        assert call(calls, token=device)["calls"][0]["state"] == "ringing"
    assert call(calls, token=carol_token)["calls"] == []
    call(path, token=carol_token, status=404)
    action(path, carol_token, "accept", status=404)

    devices = (second_token, bob_device)
    allowed_race = (200, 409)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(action, path, token, "accept", allowed_race) for token in devices]
        outcomes = [future.result() for future in futures]
    winners = [index for index, outcome in enumerate(outcomes) if outcome.get("state") == "accepted"]
    assert len(winners) == 1, outcomes
    winner, loser = devices[winners[0]], devices[1 - winners[0]]
    assert action(path, winner, "accept")["selected_device"] is True
    assert call(path, token=loser)["state"] == "accepted"
    assert call(path, token=loser)["selected_device"] is False
    action(path, loser, "hangup", status=403)
    signal_path = path + "/signals"
    offer = {"kind": "offer", "request_id": "offer", "payload": {"sdp": "v=0"}}
    answer = {"kind": "answer", "request_id": "answer", "payload": {"sdp": "v=0"}}
    ice = {"kind": "ice", "request_id": "ice-1", "payload": {"candidate": "candidate:ci"}}
    call(signal_path, token=carol_token, status=404)
    call(signal_path, token=loser, status=403)
    call(signal_path, token=loser, body=answer, status=403)
    call(signal_path, token=winner, body=offer, status=403)
    sent_offer = call(signal_path, token=alice_token, body=offer)
    assert call(signal_path, token=alice_token, body=offer) == sent_offer
    assert call(signal_path, token=winner)["signals"][0]["payload"] == offer["payload"]
    assert call(signal_path, token=alice_token)["signals"] == []
    call(signal_path, token=winner, body=answer)
    call(signal_path, token=winner, body=ice)
    incoming = call(signal_path, token=alice_token)
    assert [entry["kind"] for entry in incoming["signals"]] == ["answer", "ice"]
    assert call(f"{signal_path}?after={incoming['next_after']}", token=alice_token)["signals"] == []
    assert action(path, winner, "hangup")["state"] == "ended"
    assert action(path, winner, "hangup")["state"] == "ended"
    call(signal_path, token=alice_token, status=409)

    racing = calls + "/" + ring("cancel-race", "voice")["id"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        accept = pool.submit(action, racing, second_token, "accept", allowed_race)
        cancel = pool.submit(action, racing, alice_token, "cancel", allowed_race)
        results = [accept.result().get("state"), cancel.result().get("state")]
    assert sum(result in ("accepted", "cancelled") for result in results) == 1
    if "accepted" in results:
        action(racing, alice_token, "hangup")
    assert action(calls + "/" + ring("reject", "voice")["id"], second_token, "reject")["state"] == "rejected"
    expired = ring("timeout", "voice")["id"]
    # Advance the deadline in the smoke test's disposable database.
    with sqlite3.connect(database) as conn:
        conn.execute("UPDATE rtc_calls SET ring_until_ms = 0 WHERE id = ?", (expired,))
    assert call(calls + "/" + expired, token=second_token)["state"] == "missed"
    action(calls + "/" + expired, second_token, "accept", status=409)
    assert call(calls, token=bob_device)["calls"] == []
    print("PASS: call ringing, concurrent acceptance and cancellation, SDP/ICE isolation, and timeouts")


@contextmanager
def account_server():
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="globalchat-account-smoke-") as tmp:
        with tempfile.TemporaryFile(mode="w+") as log:
            database = Path(tmp) / "accounts.sqlite3"
            proc = subprocess.Popen(
                ["cargo", "run", "--quiet", "--", "--mode", "account",
                 "--listen", f"127.0.0.1:{port}", "--db", str(database)],
                cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
            )
            try:
                deadline = time.monotonic() + 90
                while time.monotonic() < deadline and proc.poll() is None:
                    try:
                        with urllib.request.urlopen(base + "/healthz", timeout=2) as response:
                            assert json.load(response)["mode"] == "account"
                        break
                    except OSError:
                        time.sleep(0.2)
                else:
                    log.seek(0)
                    raise RuntimeError(f"Account server failed to initialize:\n{log.read()}")
                yield base, database
            finally:
                stop_server(proc)


if __name__ == "__main__":
    with account_server() as (base, database):
        run(base, database)
