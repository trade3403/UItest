#!/usr/bin/env python3
"""Real three-account friends-only Moments integration against Rust/SQLite."""
import sqlite3
from account_smoke_test import account_server, http_client
from media_phase2_test import binary

PASSWORD = "moments-phase3-password-2026"


def run(base, database):
    call = http_client(base)
    tokens = {}
    for user in ("alice", "bob", "carol"):
        details = {"username": user, "password": PASSWORD}
        call("/api/v1/register", body=details, status=201)
        tokens[user] = call("/api/v1/login", body=details)["access_token"]
    a, b, c = [tokens[x] for x in ("alice", "bob", "carol")]
    endpoint = "/api/v1/moments"
    assert call(endpoint, token=a)["moments"] == []
    call(endpoint, status=401)
    call(endpoint, body={"body": "invalid", "image_ids": []}, status=401)
    call(endpoint, token=a, body={"body": " ", "image_ids": []}, status=400)
    call(endpoint, token=a, body={"body": "x" * 2001, "image_ids": []}, status=400)
    raw = bytes.fromhex("89504e470d0a1a0a0000000d49484452") + b"moment-example" * 6
    photo = binary(base, "/api/v1/attachments", token=a, data=raw, kind="image",
                   filename="sunset.png", mime="image/png", status=201)
    pdf = binary(base, "/api/v1/attachments", token=a, data=b"%PDF-1.4\n",
                 kind="file", filename="report.pdf", mime="application/pdf", status=201)
    call(endpoint, token=a, body={"body": "wrong", "image_ids": [pdf["id"]]}, status=400)
    call(endpoint, token=a, body={"body": "wrong", "image_ids": [photo["id"]]*2}, status=400)
    call(endpoint, token=b, body={"body": "stolen", "image_ids": [photo["id"]]}, status=404)
    post = call(endpoint, token=a, body={
        "body": "今天的晚霞真好看！", "image_ids": [photo["id"]],
    }, status=201)["id"]
    posts = call(endpoint, token=a)["moments"]
    assert len(posts) == 1 and posts[0]["id"] == post
    assert posts[0]["images"][0]["id"] == photo["id"]
    assert posts[0]["likes_count"] == 0 and not posts[0]["liked_by_me"]
    assert call(endpoint, token=b)["moments"] == []
    assert call(endpoint, token=c)["moments"] == []
    binary(base, "/api/v1/attachments/" + photo["id"], b, status=404)
    binary(base, "/api/v1/attachments/" + photo["id"], c, status=404)
    call(f"{endpoint}/{post}/like", token=b, body={"liked": True}, status=404)
    call(f"{endpoint}/{post}/comments", token=b, body={"body": "hi"}, status=404)
    print("PASS: private post, image ownership, type checks and no pre-friend access")

    request = call("/api/v1/friend-requests", token=b,
                   body={"recipient_id": "alice", "message": "let's be friends"})["id"]
    call("/api/v1/friend-requests/" + request + "/response", token=a,
         body={"decision": "accept"})
    bob_post = call(endpoint, token=b)["moments"][0]
    assert bob_post["id"] == post
    assert binary(base, "/api/v1/attachments/" + photo["id"], b) == raw
    binary(base, "/api/v1/attachments/" + photo["id"], c, status=404)
    assert call(endpoint, token=c)["moments"] == []
    call(f"{endpoint}/{post}/like", token=b, body={"liked": True})
    call(f"{endpoint}/{post}/like", token=b, body={"liked": True})
    comment = call(f"{endpoint}/{post}/comments", token=b,
                   body={"body": "真的太漂亮了！"}, status=201)
    assert len(comment["id"]) == 32
    updated = call(endpoint, token=a)["moments"][0]
    assert updated["likes_count"] == 1
    assert updated["comments"][0]["author"] == "bob"
    assert updated["comments"][0]["body"] == "真的太漂亮了！"
    assert call(endpoint, token=b)["moments"][0]["liked_by_me"]
    call(f"{endpoint}/{post}/comments", token=b, body={"body": " "}, status=400)
    call(f"{endpoint}/{post}/like", token=b, body={"liked": False})
    assert call(endpoint, token=a)["moments"][0]["likes_count"] == 0
    print("PASS: accepted friends see photo and interact, outsider remains isolated")

    call(f"{endpoint}/{post}", token=b, method="DELETE", status=404)
    with sqlite3.connect(database) as db:
        assert db.execute("SELECT COUNT(*) FROM moments").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM moment_images").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM moment_comments").fetchone()[0] == 1
    call(f"{endpoint}/{post}", token=a, method="DELETE")
    assert call(endpoint, token=a)["moments"] == []
    assert call(endpoint, token=b)["moments"] == []
    with sqlite3.connect(database) as db:
        assert db.execute("SELECT COUNT(*) FROM moments").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM moment_images").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM moment_likes").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM moment_comments").fetchone()[0] == 0
    binary(base, "/api/v1/attachments/" + photo["id"], b, status=404)
    print("PASS: persisted post/comment, owner-only deletion, image access revoked")


if __name__ == "__main__":
    with account_server() as (url, database):
        run(url, database)
