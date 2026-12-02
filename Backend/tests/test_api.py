import os
import sys
import tempfile
from datetime import timedelta

DB_FILE = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["DATABASE_URL"] = f"sqlite:///{DB_FILE}"
os.environ["SECRET_KEY"] = "test-secret-key-for-pytest-only-0123456789"
os.environ.pop("SETUP_CODE", None)
os.environ["HOUSEKEEPING_SECONDS"] = "0"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Message, utcnow  # noqa: E402

client = TestClient(app)
STATE: dict = {}


def auth(name: str) -> dict:
    return {"Authorization": f"Bearer {STATE[name]['token']}"}


def register(username: str, invite: str | None = None, **extra):
    body = {"username": username, "email": f"{username}@corp.test", "password": "supersecret1", "display_name": username.title(), "invite_code": invite, **extra}
    return client.post("/api/auth/register", json=body)


def test_health():
    assert client.get("/api/health").json()["status"] == "ok"


def test_setup_and_invites():
    pub = client.get("/api/workspace/public").json()
    assert pub["needs_setup"] is True

    r = register("alice", workspace_name="Acme Corp")
    assert r.status_code == 201, r.text
    data = r.json()
    assert data["user"]["role"] == "owner"
    assert data["workspace"]["name"] == "Acme Corp"
    invite = data["workspace"]["invite_code"]
    STATE["alice"] = {"token": data["access_token"], "id": data["user"]["id"]}

    assert register("mallory", invite="WRONG").status_code == 403
    for name in ("bob", "carol"):
        r = register(name, invite=invite.lower())
        assert r.status_code == 201, r.text
        assert "invite_code" not in r.json()["workspace"]
        STATE[name] = {"token": r.json()["access_token"], "id": r.json()["user"]["id"]}

    assert register("bob", invite=invite).status_code == 409
    bad = client.post("/api/auth/register", json={"username": "x", "email": "bad", "password": "short", "display_name": "X"})
    assert bad.status_code == 422 and "detail" in bad.json()


def test_login_and_lockout():
    r = client.post("/api/auth/login", json={"login": "BOB@corp.test", "password": "supersecret1"})
    assert r.status_code == 200
    for _ in range(5):
        assert client.post("/api/auth/login", json={"login": "carol", "password": "nope"}).status_code == 401
    assert client.post("/api/auth/login", json={"login": "carol", "password": "supersecret1"}).status_code == 429
    assert client.get("/api/auth/me").status_code == 401


def test_saved_messages_and_direct_chat():
    chats = client.get("/api/chats", headers=auth("alice")).json()
    assert {c["title"] for c in chats} == {"Избранное", "Новости компании"}
    news = next(c for c in chats if c["type"] == "channel")
    assert news["auto_join"] and news["members_count"] == 3  # alice + bob + carol вступили автоматически
    STATE["news"] = news["id"]
    bob_news = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == news["id"])
    assert bob_news["can_post"] is False
    assert client.post(f"/api/chats/{news['id']}/messages", json={"text": "hi"}, headers=auth("bob")).status_code == 403

    r = client.post("/api/chats/direct", json={"user_id": STATE["bob"]["id"]}, headers=auth("alice"))
    assert r.status_code == 201
    chat = r.json()
    assert chat["title"] == "Bob" and chat["members_count"] == 2
    again = client.post("/api/chats/direct", json={"user_id": STATE["alice"]["id"]}, headers=auth("bob")).json()
    assert again["id"] == chat["id"]
    STATE["direct"] = chat["id"]


def test_messages_flow_and_encryption():
    cid = STATE["direct"]
    m = client.post(f"/api/chats/{cid}/messages", json={"text": "Квартальный отчёт готов"}, headers=auth("alice"))
    assert m.status_code == 201, m.text
    msg = m.json()
    assert msg["text"] == "Квартальный отчёт готов" and msg["read_count"] == 0

    # В базе текст хранится зашифрованным.
    with SessionLocal() as db:
        raw = db.get(Message, msg["id"])
        assert "отчёт" not in raw.text_enc

    bob_chats = client.get("/api/chats", headers=auth("bob")).json()
    direct = next(c for c in bob_chats if c["id"] == cid)
    assert direct["unread_count"] == 1 and direct["last_message"]["text"] == "Квартальный отчёт готов"

    client.post(f"/api/chats/{cid}/typing", headers=auth("bob"))
    upd = client.get(f"/api/chats/{cid}/updates", params={"since": "2000-01-01T00:00:00Z"}, headers=auth("alice")).json()
    assert upd["typing"] == ["Bob"]

    client.post(f"/api/chats/{cid}/read", json={"message_id": msg["id"]}, headers=auth("bob"))
    upd = client.get(f"/api/chats/{cid}/updates", params={"since": "2000-01-01T00:00:00Z"}, headers=auth("alice")).json()
    assert upd["read_state"][STATE["bob"]["id"]] == msg["id"]
    assert upd["messages"][-1]["read_count"] == 1
    assert next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == cid)["unread_count"] == 0

    reply = client.post(f"/api/chats/{cid}/messages", json={"text": "Спасибо!", "reply_to_id": msg["id"]}, headers=auth("bob")).json()
    assert reply["reply_to"]["text"] == "Квартальный отчёт готов"

    r = client.post(f"/api/messages/{msg['id']}/reactions", json={"emoji": "👍"}, headers=auth("bob")).json()
    assert r["reactions"][0]["count"] == 1
    assert client.patch(f"/api/messages/{msg['id']}", json={"text": "x"}, headers=auth("bob")).status_code == 403
    edited = client.patch(f"/api/messages/{msg['id']}", json={"text": "Отчёт v2"}, headers=auth("alice")).json()
    assert edited["edited_at"] and edited["text"] == "Отчёт v2"

    assert client.delete(f"/api/messages/{msg['id']}", headers=auth("bob")).status_code == 403
    assert client.delete(f"/api/messages/{reply['id']}", headers=auth("bob")).status_code == 200
    page = client.get(f"/api/chats/{cid}/messages", headers=auth("alice")).json()
    deleted = next(m for m in page["messages"] if m["id"] == reply["id"])
    assert deleted["deleted"] and deleted["text"] is None

    # Чужой не видит чат.
    assert client.get(f"/api/chats/{cid}/messages", headers=auth("carol")).status_code in (401, 404)


def test_groups():
    r = client.post(
        "/api/chats/group",
        json={"title": "Отдел продаж", "member_ids": [STATE["bob"]["id"]]},
        headers=auth("alice"),
    )
    assert r.status_code == 201, r.text
    g = r.json()
    assert g["members_count"] == 2 and g["my_role"] == "owner"
    gid = g["id"]
    STATE["group"] = gid

    assert client.post(f"/api/chats/{gid}/members", json={"user_ids": [STATE["carol"]["id"]]}, headers=auth("bob")).status_code == 403
    client.patch(f"/api/chats/{gid}/members/{STATE['bob']['id']}", json={"role": "admin"}, headers=auth("alice"))
    g = client.post(f"/api/chats/{gid}/members", json={"user_ids": [STATE["carol"]["id"]]}, headers=auth("bob")).json()
    assert g["members_count"] == 3

    m = client.post(f"/api/chats/{gid}/messages", json={"text": "План на неделю"}, headers=auth("alice")).json()
    client.post(f"/api/chats/{gid}/read", json={"message_id": m["id"]}, headers=auth("bob"))
    views = client.get(f"/api/messages/{m['id']}/views", headers=auth("alice")).json()
    assert [u["username"] for u in views["read"]] == ["bob"]
    assert len(views["unread"]) == 1

    client.patch(f"/api/chats/{gid}", json={"only_admins_post": True}, headers=auth("alice"))
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "hi"}, headers=auth("carol")).status_code == 403

    pinned = client.post(f"/api/chats/{gid}/pin", json={"message_id": m["id"]}, headers=auth("alice")).json()
    assert pinned["pinned"]["text"] == "План на неделю"

    assert client.delete(f"/api/chats/{gid}/members/{STATE['carol']['id']}", headers=auth("carol")).status_code == 200
    detail = client.get(f"/api/chats/{gid}", headers=auth("alice")).json()
    assert detail["members_count"] == 2
    assert detail["last_message"]["text"] == "Carol покинул(а) группу"


def test_confidential_and_self_destruct():
    gid = STATE["group"]
    secret = client.post(f"/api/chats/{gid}/messages", json={"text": "Пароль от сейфа: 1234", "is_confidential": True}, headers=auth("alice")).json()
    chats = client.get("/api/chats", headers=auth("bob")).json()
    assert next(c for c in chats if c["id"] == gid)["last_message"]["text"].startswith("🔒")
    assert client.post(f"/api/chats/{STATE['direct']}/messages", json={"forward_message_id": secret["id"]}, headers=auth("bob")).status_code == 403
    client.post(f"/api/messages/{secret['id']}/reveal", headers=auth("bob"))
    views = client.get(f"/api/messages/{secret['id']}/views", headers=auth("alice")).json()
    assert views["unread"][0]["opened_at"]

    client.patch(f"/api/chats/{STATE['direct']}", json={"ttl_seconds": 60}, headers=auth("bob"))
    m = client.post(f"/api/chats/{STATE['direct']}/messages", json={"text": "исчезну"}, headers=auth("alice")).json()
    assert m["expires_at"]
    with SessionLocal() as db:
        db.get(Message, m["id"]).expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    texts = [x["text"] for x in client.get(f"/api/chats/{STATE['direct']}/messages", headers=auth("alice")).json()["messages"]]
    assert "исчезну" not in texts
    with SessionLocal() as db:
        assert db.get(Message, m["id"]) is None


def test_visa_requests():
    gid = STATE["group"]
    deadline = (utcnow() + timedelta(days=1)).isoformat()
    req = client.post(
        f"/api/chats/{gid}/messages",
        json={"text": "Согласуйте бюджет на Q1", "request_kind": "approve", "request_deadline": deadline},
        headers=auth("alice"),
    ).json()
    assert req["request"]["status"] == "pending" and req["request"]["required"] == 1  # в группе alice и bob

    pending = client.get("/api/requests/pending", headers=auth("bob")).json()
    assert [p["id"] for p in pending] == [req["id"]] and pending[0]["chat_title"] == "Отдел продаж"
    assert client.post(f"/api/messages/{req['id']}/decision", json={"decision": "approved"}, headers=auth("alice")).status_code == 400
    assert client.post(f"/api/messages/{req['id']}/decision", json={"decision": "ack"}, headers=auth("bob")).status_code == 400
    assert client.post(f"/api/messages/{req['id']}/decision", json={"decision": "rejected"}, headers=auth("bob")).status_code == 400

    done = client.post(f"/api/messages/{req['id']}/decision", json={"decision": "approved", "comment": "ок"}, headers=auth("bob")).json()
    assert done["request"]["status"] == "approved" and done["request"]["decisions"][0]["comment"] == "ок"
    assert client.post(f"/api/messages/{req['id']}/decision", json={"decision": "approved"}, headers=auth("bob")).status_code == 409
    assert client.get("/api/requests/pending", headers=auth("bob")).json() == []

    ack = client.post(f"/api/chats/{STATE['direct']}/messages", json={"text": "Новый регламент", "request_kind": "ack"}, headers=auth("bob")).json()
    seen = client.post(f"/api/messages/{ack['id']}/decision", json={"decision": "ack"}, headers=auth("alice")).json()
    assert seen["request"]["status"] == "done"
    upd = client.get(f"/api/chats/{STATE['direct']}/updates", params={"since": "2000-01-01T00:00:00Z"}, headers=auth("bob")).json()
    assert next(m for m in upd["messages"] if m["id"] == ack["id"])["request"]["status"] == "done"


def test_polls():
    gid = STATE["group"]
    m = client.post(
        f"/api/chats/{gid}/messages",
        json={"text": "Куда идём на корпоратив?", "poll": {"options": ["Боулинг", "Ресторан", "Картинг"], "multiple": False}},
        headers=auth("alice"),
    ).json()
    assert m["kind"] == "poll" and len(m["poll"]["options"]) == 3 and m["poll"]["can_close"]
    assert client.post(f"/api/messages/{m['id']}/vote", json={"options": [0, 1]}, headers=auth("bob")).status_code == 400
    voted = client.post(f"/api/messages/{m['id']}/vote", json={"options": [2]}, headers=auth("bob")).json()
    assert voted["poll"]["options"][2]["count"] == 1 and voted["poll"]["my_votes"] == [2]
    assert voted["poll"]["options"][2]["voters"][0]["display_name"] == "Bob"
    voted = client.post(f"/api/messages/{m['id']}/vote", json={"options": [0]}, headers=auth("bob")).json()
    assert voted["poll"]["options"][2]["count"] == 0 and voted["poll"]["total_voters"] == 1
    closed = client.post(f"/api/messages/{m['id']}/poll/close", headers=auth("alice")).json()
    assert closed["poll"]["closed"]
    assert client.post(f"/api/messages/{m['id']}/vote", json={"options": [1]}, headers=auth("bob")).status_code == 400
    bad = client.post(f"/api/chats/{gid}/messages", json={"text": "?", "poll": {"options": ["Да", "да"]}}, headers=auth("alice"))
    assert bad.status_code == 422


def test_tasks():
    cid = STATE["direct"]
    t = client.post(f"/api/chats/{cid}/messages", json={"text": "Подготовить договор", "request_kind": "task"}, headers=auth("alice")).json()
    assert t["request"]["assignee"]["display_name"] == "Bob" and t["request"]["required"] == 1
    assert client.post(f"/api/messages/{t['id']}/decision", json={"decision": "approved"}, headers=auth("bob")).status_code == 400
    out = client.get("/api/requests/outgoing", headers=auth("alice")).json()
    assert any(x["id"] == t["id"] and x["request"]["status"] == "pending" for x in out)
    done = client.post(f"/api/messages/{t['id']}/decision", json={"decision": "done"}, headers=auth("bob")).json()
    assert done["request"]["status"] == "done"
    gid = STATE["group"]
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "x", "request_kind": "task", "request_assignee_id": STATE["carol"]["id"]}, headers=auth("alice")).status_code == 400


def test_scheduled_and_chat_search():
    cid = STATE["direct"]
    when = (utcnow() + timedelta(hours=2)).isoformat()
    s = client.post(f"/api/chats/{cid}/messages", json={"text": "Напоминание о созвоне", "scheduled_at": when}, headers=auth("alice")).json()
    assert s["scheduled_at"]
    bob_view = [m["text"] for m in client.get(f"/api/chats/{cid}/messages", headers=auth("bob")).json()["messages"]]
    assert "Напоминание о созвоне" not in bob_view
    assert [m["id"] for m in client.get(f"/api/chats/{cid}/scheduled", headers=auth("alice")).json()] == [s["id"]]
    assert client.get(f"/api/chats/{cid}/scheduled", headers=auth("bob")).json() == []
    # «Отправить сейчас» — сообщение появляется у собеседника последним.
    sent_between = client.post(f"/api/chats/{cid}/messages", json={"text": "между"}, headers=auth("bob")).json()
    assert client.post(f"/api/messages/{s['id']}/send-now", headers=auth("alice")).status_code == 200
    msgs = client.get(f"/api/chats/{cid}/messages", headers=auth("bob")).json()["messages"]
    assert msgs[-1]["text"] == "Напоминание о созвоне" and msgs[-1]["id"] > sent_between["id"]
    assert client.get(f"/api/chats/{cid}/scheduled", headers=auth("alice")).json() == []

    found = client.get("/api/search", params={"q": "созвон", "chat_id": cid}, headers=auth("bob")).json()
    assert [m["text"] for m in found["messages"]] == ["Напоминание о созвоне"] and found["users"] == []
    assert client.get("/api/search", params={"q": "x", "chat_id": "nope"}, headers=auth("bob")).status_code == 404


def test_wallpaper_image():
    img = "data:image/jpeg;base64," + "A" * 1000
    me = client.patch("/api/users/me", json={"wallpaper": "custom", "wallpaper_image": img}, headers=auth("alice")).json()
    assert me["wallpaper_image"].startswith("/api/media/w/") and me["wallpaper"] == "custom"
    got = client.get(me["wallpaper_image"])
    assert got.status_code == 200 and got.headers["content-type"] == "image/jpeg" and "immutable" in got.headers["cache-control"]
    assert client.get(me["wallpaper_image"].replace("&s=", "&s=x")).status_code == 404
    # Повторная отправка текущей ссылки не стирает картинку.
    again = client.patch("/api/users/me", json={"wallpaper_image": me["wallpaper_image"]}, headers=auth("alice")).json()
    assert again["wallpaper_image"] == me["wallpaper_image"]
    # Аватар в списке чатов — ссылка, а не сотни килобайт base64.
    avatar = "data:image/png;base64," + "B" * 2000
    client.patch("/api/users/me", json={"avatar": avatar}, headers=auth("alice"))
    peer = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == STATE["direct"])
    assert peer["avatar"].startswith("/api/media/u/") and len(peer["avatar"]) < 120
    assert client.patch("/api/users/me", json={"wallpaper_image": "javascript:alert(1)"}, headers=auth("alice")).status_code == 422


def test_files():
    r = client.post("/api/files", files={"file": ("report.txt", b"top secret numbers", "text/plain")}, headers=auth("alice"))
    assert r.status_code == 201, r.text
    f = r.json()
    assert client.post("/api/files", files={"file": ("evil.exe", b"MZ", "application/octet-stream")}, headers=auth("alice")).status_code == 400

    msg = client.post(f"/api/chats/{STATE['group']}/messages", json={"file_id": f["id"], "text": "см. файл"}, headers=auth("alice")).json()
    bob_url = next(m for m in client.get(f"/api/chats/{STATE['group']}/messages", headers=auth("bob")).json()["messages"] if m["id"] == msg["id"])["file"]["url"]
    got = client.get(bob_url)
    assert got.status_code == 200 and got.content == b"top secret numbers"
    assert client.get(bob_url.replace("&s=", "&s=x")).status_code == 403
    # Carol вышла из группы — даже со своей подписью доступа нет.
    from app.security import sign_file_link

    assert client.get(sign_file_link(f["id"], STATE["carol"]["id"])).status_code == 404


def test_search_and_profile():
    res = client.get("/api/search", params={"q": "отчёт"}, headers=auth("bob")).json()
    assert any("Отчёт" in m["text"] for m in res["messages"])
    assert not any("Пароль" in m["text"] for m in client.get("/api/search", params={"q": "пароль"}, headers=auth("bob")).json()["messages"])
    me = client.patch("/api/users/me", json={"status_text": "В отпуске", "theme": "dark", "position": "CFO"}, headers=auth("bob")).json()
    assert me["status_text"] == "В отпуске" and me["theme"] == "dark"
    assert client.patch("/api/users/me", json={"username": "alice"}, headers=auth("bob")).status_code == 409
    people = client.get("/api/users", params={"q": "cfo"}, headers=auth("alice")).json()
    assert [u["username"] for u in people] == ["bob"]


def test_push_notifications(monkeypatch):
    from app import webpush

    private, _ = webpush.generate_vapid_keys()
    monkeypatch.setenv("VAPID_PRIVATE_KEY", private)
    webpush.vapid_private_key.cache_clear()
    sent = []
    monkeypatch.setattr(webpush, "send_one", lambda target, data, ttl=86400: sent.append((target.endpoint, data)) or (410 if "dead" in target.endpoint else 201))

    assert client.get("/api/push/key").json()["enabled"] is True
    sub = {"endpoint": "https://push.example/bob-1", "keys": {"p256dh": "B" * 87, "auth": "A" * 22}}
    assert client.post("/api/push/subscribe", json=sub, headers=auth("bob")).status_code == 200
    dead = {"endpoint": "https://push.example/dead", "keys": {"p256dh": "B" * 87, "auth": "A" * 22}}
    client.post("/api/push/subscribe", json=dead, headers=auth("bob"))

    cid = STATE["direct"]
    client.post(f"/api/chats/{cid}/messages", json={"text": "**Срочно** посмотри отчёт"}, headers=auth("alice"))
    bodies = [d["body"] for e, d in sent if e.endswith("bob-1")]
    assert bodies == ["Срочно посмотри отчёт"] and sent[0][1]["url"] == f"/c/{cid}"
    # Мёртвая подписка (410) удалена — во второй раз туда уже не шлём.
    sent.clear()
    client.post(f"/api/chats/{cid}/messages", json={"text": "ещё"}, headers=auth("alice"))
    assert [e for e, _ in sent] == ["https://push.example/bob-1"]

    # Конфиденциальное — без текста.
    sent.clear()
    client.post(f"/api/chats/{cid}/messages", json={"text": "пароль 123", "is_confidential": True}, headers=auth("alice"))
    assert "123" not in sent[0][1]["body"]

    # Выключенный чат молчит, но упоминание доходит.
    client.patch(f"/api/chats/{cid}/prefs", json={"is_muted": True}, headers=auth("bob"))
    sent.clear()
    client.post(f"/api/chats/{cid}/messages", json={"text": "тихо"}, headers=auth("alice"))
    assert sent == []
    client.post(f"/api/chats/{cid}/messages", json={"text": "@bob глянь"}, headers=auth("alice"))
    assert len(sent) == 1 and "упомянули" in sent[0][1]["title"]
    client.patch(f"/api/chats/{cid}/prefs", json={"is_muted": False}, headers=auth("bob"))

    # Скрытие текста в уведомлениях настройкой компании.
    client.patch("/api/admin/workspace", json={"push_previews": False}, headers=auth("alice"))
    sent.clear()
    client.post(f"/api/chats/{cid}/messages", json={"text": "секретный текст"}, headers=auth("alice"))
    assert sent[0][1]["body"] == "Новое сообщение"
    client.patch("/api/admin/workspace", json={"push_previews": True}, headers=auth("alice"))

    assert client.post("/api/push/test", headers=auth("bob")).json()["delivered"] == 1
    assert client.post("/api/push/unsubscribe", json={"endpoint": sub["endpoint"]}, headers=auth("bob")).status_code == 200
    assert client.post("/api/push/test", headers=auth("bob")).status_code == 400
    webpush.vapid_private_key.cache_clear()


def test_admin():
    assert client.get("/api/admin/overview", headers=auth("bob")).status_code == 403
    ov = client.get("/api/admin/overview", headers=auth("alice")).json()
    assert ov["users"] == 3 and ov["failed_logins_24h"] >= 5
    ws = client.post("/api/admin/workspace/invite/rotate", headers=auth("alice")).json()
    assert ws["invite_code"]
    ws = client.patch("/api/admin/workspace", json={"secure_mode": False, "allowed_email_domain": "@corp.test"}, headers=auth("alice")).json()
    assert ws["secure_mode"] is False and ws["allowed_email_domain"] == "corp.test"

    client.patch(f"/api/admin/users/{STATE['bob']['id']}", json={"is_active": False}, headers=auth("alice"))
    assert client.get("/api/auth/me", headers=auth("bob")).status_code == 401
    assert client.post("/api/auth/login", json={"login": "bob", "password": "supersecret1"}).status_code == 403
    log = client.get("/api/admin/audit", headers=auth("alice")).json()
    assert any(a["action"] == "admin.user_updated" for a in log)


def test_sync():
    cid = STATE["direct"]
    data = client.get("/api/sync", params={"chat_id": cid, "since": "2000-01-01T00:00:00Z"}, headers=auth("alice")).json()
    assert {"chats", "pending", "chat", "server_time"} <= data.keys()
    assert data["chat"]["messages"] and "read_state" in data["chat"]
    assert client.get("/api/sync", params={"chat_id": "nope", "since": data["server_time"]}, headers=auth("alice")).json()["chat"] == {"gone": True}
    gz = client.get("/api/chats", headers={**auth("alice"), "Accept-Encoding": "gzip"})
    assert "Server-Timing" in gz.headers


def test_ip_bruteforce_limit():
    for i in range(20):
        client.post("/api/auth/login", json={"login": f"ghost{i}", "password": "x"}, headers={"X-Forwarded-For": "203.0.113.9"})
    r = client.post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}, headers={"X-Forwarded-For": "203.0.113.9"})
    assert r.status_code == 429
    assert client.post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}, headers={"X-Forwarded-For": "198.51.100.1"}).status_code == 200


def test_logout_all():
    old = auth("alice")
    new = client.post("/api/auth/logout-all", headers=old).json()["access_token"]
    assert client.get("/api/auth/me", headers=old).status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {new}"}).status_code == 200


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-q"]))
