def summarize(messages):
    """Return inbox summary; starter implementation intentionally incomplete."""
    rooms = {}
    for m in messages:
        room = rooms.setdefault(m["room"], {"room": m["room"], "unread": 0, "latest": 0})
        room["unread"] += 1
        room["latest"] = m["timestamp"]
    return list(rooms.values())
