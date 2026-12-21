import os
import sys
import tempfile
from datetime import timedelta

DB_FILE = os.path.join(tempfile.mkdtemp(), "test.db")
# TEST_DATABASE_URL=postgresql://… — прогнать те же тесты на настоящем Postgres (LISTEN/NOTIFY).
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{DB_FILE}"
os.environ["SECRET_KEY"] = "test-secret-key-for-pytest-only-0123456789"
os.environ.pop("SETUP_CODE", None)
os.environ["HOUSEKEEPING_SECONDS"] = "0"
os.environ["LINK_PREVIEWS_FETCH"] = "0"  # предпросмотр ссылок не ходит в интернет; тест подменяет загрузку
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


def test_readiness_reports_database_failure(monkeypatch):
    from app import main
    assert client.get("/api/ready").status_code == 200
    monkeypatch.setattr(main, "health", lambda: {"status": "degraded", "database": "error"})
    assert client.get("/api/ready").status_code == 503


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


def test_profile_language_syncs_between_sessions():
    first = auth("bob")
    login = client.post("/api/auth/login", json={"login": "bob", "password": "supersecret1"}).json()
    second = {"Authorization": f"Bearer {login['access_token']}", "Accept-Language": "ru"}
    before = client.get("/api/sync", headers=second).json()
    for language in ("tg", "en", "ru"):
        changed = client.patch("/api/users/me", headers=first, json={"language": language})
        assert changed.status_code == 200 and changed.json()["language"] == language
        after = client.get("/api/sync", headers=second, params={"known": before["version"], "wait": 1}).json()
        assert after["language"] == language and after["version"] != before["version"]
        assert client.get("/api/auth/me", headers=second).json()["user"]["language"] == language
        before = after
    assert client.patch("/api/users/me", headers=first, json={"language": "fr"}).status_code == 422
    assert client.get("/api/sync", headers=auth("alice")).json()["language"] == "ru"


def test_localized_errors_and_mail_templates():
    from app import mailer
    from app.i18n import tr
    for language in ("ru", "en", "tg"):
        response = client.get("/api/auth/me", headers={"Accept-Language": language})
        assert response.headers["www-authenticate"] == "Bearer"
        assert response.json()["detail"] == tr(language, "Требуется вход")
        reset = client.get("/api/auth/reset/check", params={"token": "x" * 48}, headers={"Accept-Language": language})
        assert reset.json()["code"] == "invalid_reset_link"
        messages = [
            mailer.reset_email("Corp", "<Ada>", "https://example.test/reset", 30, language),
            mailer.changed_email("Corp", "<Ada>", None, language),
            mailer.new_login_email("Corp", "<Ada>", "Mobile", None, "https://example.test/logout", language),
            mailer.test_email("Corp", language),
        ]
        for subject, plain, html in messages:
            assert subject and plain and f'lang="{language}"' in html
            if "<Ada>" in plain:
                assert "&lt;Ada&gt;" in html and "<Ada>" not in html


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
    r = client.post(f"/api/messages/{msg['id']}/reactions", json={"emoji": "❤️"}, headers=auth("bob")).json()
    assert [(x["emoji"], x["count"]) for x in r["reactions"]] == [("❤️", 1)]
    r = client.post(f"/api/messages/{msg['id']}/reactions", json={"emoji": "❤️"}, headers=auth("bob")).json()
    assert r["reactions"] == []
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
    history = client.get(f"/api/chats/{gid}/messages", headers=auth("bob")).json()["messages"]
    assert next(row for row in history if row["id"] == m["id"])["read_count"] == 1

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



def test_checklists():
    gid = STATE["group"]
    m = client.post(
        f"/api/chats/{gid}/messages",
        json={"text": "К релизу", "checklist": {"items": ["Тесты", " тесты ", "Деплой", ""], "others_mark": True, "others_add": False}},
        headers=auth("bob"),
    ).json()
    cl = m["checklist"]
    assert m["kind"] == "checklist" and cl["total"] == 2 and cl["done"] == 0 and cl["can_add"]
    ids = [i["id"] for i in cl["items"]]
    r = client.post(f"/api/messages/{m['id']}/checklist/toggle", json={"item": ids[0]}, headers=auth("alice")).json()
    assert r["checklist"]["done"] == 1 and r["checklist"]["items"][0]["by"]["display_name"] == "Alice"
    assert not r["checklist"]["can_add"]
    assert client.post(f"/api/messages/{m['id']}/checklist/items", json={"text": "Ещё"}, headers=auth("alice")).status_code == 403
    assert client.post(f"/api/messages/{m['id']}/checklist/items", json={"text": "деплой"}, headers=auth("bob")).status_code == 409
    r = client.post(f"/api/messages/{m['id']}/checklist/toggle", json={"item": ids[1]}, headers=auth("bob")).json()
    assert r["checklist"]["completed_at"] and r["checklist"]["done"] == 2
    msgs = client.get(f"/api/chats/{gid}/messages", headers=auth("bob")).json()
    items = msgs["messages"] if isinstance(msgs, dict) else msgs
    assert any(x["kind"] == "system" and "выполнен" in (x["text"] or "") for x in items)
    r = client.post(f"/api/messages/{m['id']}/checklist/items", json={"text": "Анонс"}, headers=auth("bob")).json()
    assert r["checklist"]["total"] == 3 and not r["checklist"]["completed_at"]
    assert client.post(f"/api/messages/{m['id']}/checklist/toggle", json={"item": 99}, headers=auth("bob")).status_code == 404
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "", "checklist": {"items": ["a"]}}, headers=auth("bob")).status_code == 400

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


def test_scheduled_delivery_preserves_metadata():
    from sqlalchemy import select
    from app.services import release_scheduled

    cid = STATE["direct"]
    with SessionLocal() as db:
        original = Message(chat_id=cid, sender_id=STATE["alice"]["id"],
                           kind="sticker", sticker="bastion/ok", silent=True,
                           mention_all=True, topic_id=37, client_id="scheduled-regression",
                           quote_enc="encrypted-quote", link_preview_enc="encrypted-preview",
                           bot_name="Test bot", scheduled_at=utcnow() - timedelta(minutes=1))
        db.add(original)
        db.commit()
        previous_id = original.id
        release_scheduled(db, force=True)
        fresh = db.scalar(select(Message).where(Message.client_id == "scheduled-regression"))
        assert fresh is not None and fresh.id != previous_id
        assert fresh.scheduled_at is None
        assert fresh.silent and fresh.mention_all
        assert fresh.topic_id == 37 and fresh.sticker == "bastion/ok"
        assert fresh.quote_enc == "encrypted-quote"
        assert fresh.link_preview_enc == "encrypted-preview"
        assert fresh.bot_name == "Test bot"
        # Do not consume another test's per-sender anti-spam allowance.
        db.delete(fresh)
        db.commit()


def test_private_plan_permissions_and_storage():
    from app.models_work import PersonalPlanItem
    assert client.get("/api/work/plan").status_code == 401
    assert client.post("/api/work/plan", json={"text": "   "}, headers=auth("alice")).status_code == 422
    created = client.post("/api/work/plan", json={"text": "Private planning note"}, headers=auth("alice"))
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["done"] is False
    with SessionLocal() as db:
        stored = db.get(PersonalPlanItem, item["id"])
        assert stored.text_enc != "Private planning note"
    assert item in client.get("/api/work/plan", headers=auth("alice")).json()
    assert item not in client.get("/api/work/plan", headers=auth("bob")).json()
    url = "/api/work/plan/" + item["id"]
    assert client.patch(url, json={"done": True}, headers=auth("bob")).status_code == 404
    assert client.delete(url, headers=auth("bob")).status_code == 404
    assert client.patch(url, json={"done": True}, headers=auth("alice")).json()["done"] is True
    assert client.delete(url, headers=auth("alice")).status_code == 204
    assert client.patch(url, json={"done": False}, headers=auth("alice")).status_code == 404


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


def test_large_file_chunks(monkeypatch):
    from app.config import settings as cfg

    monkeypatch.setattr(cfg.__class__, "chunk_bytes", 1000, raising=False)
    object.__setattr__(cfg, "chunk_bytes", 1000)
    blob = bytes(range(256)) * 10  # 2560 байт → 3 части по 1000/1000/560
    init = client.post("/api/files/uploads", json={"name": "big.bin", "mime": "application/zip", "size": len(blob)}, headers=auth("alice")).json()
    assert init["parts"] == 3
    fid = init["id"]
    assert client.post(f"/api/chats/{STATE['group']}/messages", json={"file_id": fid}, headers=auth("alice")).status_code == 400  # ещё не загружен
    for i in range(3):
        part = blob[i * 1000:(i + 1) * 1000]
        r = client.put(f"/api/files/uploads/{fid}/{i}", content=part, headers={**auth("alice"), "Content-Type": "application/octet-stream"})
        assert r.status_code == 200, r.text
    assert client.put(f"/api/files/uploads/{fid}/0", content=b"x", headers=auth("bob")).status_code == 404  # чужая загрузка
    done = client.post(f"/api/files/uploads/{fid}/complete", headers=auth("alice")).json()
    assert done["parts"] == 3
    msg = client.post(f"/api/chats/{STATE['group']}/messages", json={"file_id": fid, "text": "архив"}, headers=auth("alice")).json()
    url = next(m for m in client.get(f"/api/chats/{STATE['group']}/messages", headers=auth("bob")).json()["messages"] if m["id"] == msg["id"])["file"]["url"]
    assert client.get(url).status_code == 400  # без part нельзя
    got = b"".join(client.get(url + f"&part={i}").content for i in range(3))
    assert got == blob
    object.__setattr__(cfg, "chunk_bytes", 3 * 1024 * 1024)


def test_search_and_profile():
    res = client.get("/api/search", params={"q": "отчёт"}, headers=auth("bob")).json()
    assert any("Отчёт" in m["text"] for m in res["messages"])
    assert not any("Пароль" in m["text"] for m in client.get("/api/search", params={"q": "пароль"}, headers=auth("bob")).json()["messages"])
    me = client.patch("/api/users/me", json={"status_text": "В отпуске", "theme": "dark", "position": "CFO"}, headers=auth("bob")).json()
    assert me["status_text"] == "В отпуске" and me["theme"] == "dark"
    assert client.patch("/api/users/me", json={"username": "alice"}, headers=auth("bob")).status_code == 409
    people = client.get("/api/users", params={"q": "cfo"}, headers=auth("alice")).json()
    assert [u["username"] for u in people] == ["bob"]


def test_new_appearance_preferences():
    for design in ("atelier", "noir", "fjord", "iris"):
        response = client.patch("/api/users/me", json={"design": design, "accent": "jade", "wallpaper": "linen"}, headers=auth("bob"))
        assert response.status_code == 200
        me = response.json()
        assert (me["design"], me["accent"], me["wallpaper"]) == (design, "jade", "linen")
    assert client.patch("/api/users/me", json={"design": "unknown"}, headers=auth("bob")).status_code == 422
    client.patch("/api/users/me", json={"design": "studio", "accent": "prism", "wallpaper": "silk"}, headers=auth("bob"))


def test_chat_update_pages(monkeypatch):
    from app.routers import messages

    _cool_down()
    monkeypatch.setattr(messages, "UPDATE_PAGE_SIZE", 2)
    cid = STATE["direct"]
    root = f"/api/chats/{cid}"
    headers = auth("alice")
    since = "2000-01-01T00:00:00Z"

    def send(text):
        response = client.post(root + "/messages", json={"text": text}, headers=headers)
        assert response.status_code == 201
        return response.json()["id"]

    expected = [send(f"batch {i}") for i in range(3)]
    page = client.get("/api/sync", params={"chat_id": cid, "since": since}, headers=headers).json()["chat"]
    assert page["next_after_id"]
    expected.append(send("during pagination"))
    ids = []
    while True:
        ids.extend(m["id"] for m in page["messages"])
        cursor = page["next_after_id"]
        if cursor is None:
            break
        assert cursor == ids[-1] and cursor > (ids[-3] if len(ids) > 2 else 0)
        page = client.get(root + "/updates", params={"since": since, "after_id": cursor}, headers=headers).json()
    assert ids == sorted(set(ids))
    assert ids[-4:] == expected
    _cool_down()


def test_idle_sync_keeps_member_state_without_second_release(monkeypatch):
    from app.routers import messages

    cid = STATE["direct"]
    calls = []
    release = messages.release_scheduled

    def record(db):
        calls.append(True)
        return release(db)

    monkeypatch.setattr(messages, "release_scheduled", record)
    since = "2099-01-01T00:00:00Z"
    result = client.get("/api/sync", params={"chat_id": cid, "since": since}, headers=auth("alice"))
    assert result.status_code == 200
    delta = result.json()["chat"]
    assert len(calls) == 1
    assert delta["messages"] == [] and delta["next_after_id"] is None
    assert set(delta["read_state"]) == set(delta["avatars"]) == {STATE["alice"]["id"], STATE["bob"]["id"]}
    standalone = client.get(f"/api/chats/{cid}/updates", params={"since": since}, headers=auth("alice")).json()
    assert len(calls) == 2
    assert standalone["read_state"] == delta["read_state"]
    assert standalone["avatars"] == delta["avatars"]


def test_sync():
    cid = STATE["direct"]
    data = client.get("/api/sync", params={"chat_id": cid, "since": "2000-01-01T00:00:00Z"}, headers=auth("alice")).json()
    assert {"chats", "pending", "chat", "server_time"} <= data.keys()
    assert data["chat"]["messages"] and "read_state" in data["chat"]
    assert client.get("/api/sync", params={"chat_id": "nope", "since": data["server_time"]}, headers=auth("alice")).json()["chat"] == {"gone": True}
    # Long-poll: без изменений ждёт, при новом сообщении отвечает сразу.
    import threading
    import time as _t

    version = data["version"]
    started = _t.monotonic()
    idle = client.get("/api/sync", params={"known": version, "wait": 2}, headers=auth("alice")).json()
    assert _t.monotonic() - started >= 1.8 and idle["version"] == version
    other = TestClient(app)  # отдельный клиент: один TestClient не выполняет запросы параллельно
    threading.Timer(0.6, lambda: other.post(f"/api/chats/{cid}/messages", json={"text": "живой!"}, headers=auth("bob"))).start()
    started = _t.monotonic()
    woke = client.get("/api/sync", params={"known": version, "wait": 10, "chat_id": cid, "since": data["server_time"]}, headers=auth("alice")).json()
    # Сообщение отправлено через 0,6 с; шина событий будит ожидание сразу, а не на следующей проверке.
    assert _t.monotonic() - started < 1.2 and woke["version"] != version
    assert any(m["text"] == "живой!" for m in woke["chat"]["messages"])
    # «Печатает…» тоже будит.
    threading.Timer(0.5, lambda: other.post(f"/api/chats/{cid}/typing", headers=auth("bob"))).start()
    started = _t.monotonic()
    typing = client.get("/api/sync", params={"known": woke["version"], "wait": 10, "chat_id": cid, "since": woke["server_time"]}, headers=auth("alice")).json()
    assert _t.monotonic() - started < 3 and typing["chat"]["typing"] == ["Bob"]
    gz = client.get("/api/chats", headers={**auth("alice"), "Accept-Encoding": "gzip"})
    assert "Server-Timing" in gz.headers



def test_secret_chat_e2e():
    key_a, key_b, key_b2 = "A" * 87, "B" * 87, "C" * 87
    chat = client.post("/api/chats/secret", json={"user_id": STATE["bob"]["id"], "public_key": key_a}, headers=auth("alice")).json()
    cid = chat["id"]
    assert chat["type"] == "secret" and chat["secret"]["init_key"] == key_a and chat["secret"]["peer_key"] is None
    cipher = "e2e:v1:AAAAAAAAAAAAAAAA:" + "Z" * 40
    # Пока собеседник не открыл чат на своём устройстве — писать некуда.
    assert client.post(f"/api/chats/{cid}/messages", json={"text": cipher}, headers=auth("alice")).status_code == 409
    accepted = client.post(f"/api/chats/{cid}/secret/accept", json={"public_key": key_b}, headers=auth("bob")).json()
    assert accepted["secret"]["peer_key"] == key_b
    assert client.post(f"/api/chats/{cid}/secret/accept", json={"public_key": key_b2}, headers=auth("bob")).status_code == 409
    # Открытый текст сервер не принимает.
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "привет"}, headers=auth("alice")).status_code == 400
    m = client.post(f"/api/chats/{cid}/messages", json={"text": cipher}, headers=auth("alice")).json()
    assert m["text"] == cipher
    listed = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == cid)
    assert listed["last_message"]["text"] == "🔒 Зашифрованное сообщение" and listed["title"] == "Alice"
    assert client.post(f"/api/chats/{STATE['direct']}/messages", json={"forward_message_id": m["id"]}, headers=auth("bob")).status_code == 403
    assert client.post(f"/api/chats/{STATE['direct']}/messages", json={"text": cipher}, headers=auth("bob")).status_code == 400
    assert client.patch(f"/api/messages/{m['id']}", json={"text": "plain"}, headers=auth("alice")).status_code == 400
    assert not client.get("/api/search", params={"q": "zzzz"}, headers=auth("alice")).json()["messages"]


def test_dlp_policy():
    from app import dlp

    assert dlp.scan("карта 4111 1111 1111 1111 срок 12/27") == ["card"]
    assert dlp.scan("карта 4111 1111 1111 1112") == []  # не проходит Luhn — не карта
    assert "password" in dlp.scan("пароль: Qwerty!2026")
    assert "secret" in dlp.scan("ключ AKIAIOSFODNN7EXAMPLE")
    assert dlp.scan("встреча в 15:00, комната 4") == []
    gid = STATE["group"]
    client.patch("/api/admin/workspace", json={"dlp_mode": "block"}, headers=auth("alice"))
    r = client.post(f"/api/chats/{gid}/messages", json={"text": "пароль: Qwerty!2026"}, headers=auth("alice"))
    assert r.status_code == 422 and "пароль" in r.json()["detail"]
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "пароль: Qwerty!2026", "is_confidential": True}, headers=auth("alice")).status_code == 201
    client.patch("/api/admin/workspace", json={"dlp_mode": "warn"}, headers=auth("alice"))
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "пароль: Qwerty!2026", "dlp_ack": True}, headers=auth("alice")).status_code == 201
    log = client.get("/api/admin/audit", params={"action": "dlp"}, headers=auth("alice")).json()
    assert log and log[0]["action"] == "dlp.sent_anyway" and "Qwerty" not in log[0]["target"]


def test_mentions_and_reminder():
    gid = STATE["group"]
    client.post(f"/api/chats/{gid}/messages", json={"text": "@bob посмотри, пожалуйста"}, headers=auth("alice"))
    client.post(f"/api/chats/{gid}/messages", json={"text": "@bobby — это не тебе"}, headers=auth("alice"))
    chat = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == gid)
    assert chat["mentions"] == 1
    m = client.post(f"/api/chats/{gid}/messages", json={"text": "Сдать отчёт до пятницы"}, headers=auth("alice")).json()
    when = (utcnow() + timedelta(hours=1)).isoformat()
    assert client.post(f"/api/messages/{m['id']}/remind", json={"at": when}, headers=auth("bob")).status_code == 201
    saved = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["is_saved"])
    scheduled = client.get(f"/api/chats/{saved['id']}/scheduled", headers=auth("bob")).json()
    assert scheduled and scheduled[0]["ref"] == {"chat_id": gid, "message_id": m["id"]} and "Сдать отчёт" in scheduled[0]["text"]


def test_scheduled_mentions_do_not_appear_before_delivery():
    from app.models import User
    from app.security import encrypt_text
    from app.services import summarize_chats

    # Изолируем записи от лимита отправок и других тестов.
    with SessionLocal() as db:
        cid = STATE["direct"]
        user = db.get(User, STATE["bob"]["id"])
        sender = STATE["alice"]["id"]
        db.add(Message(chat_id=cid, sender_id=sender, text_enc=encrypt_text("Обычное сообщение")))
        db.flush()
        before = summarize_chats(db, user, [cid])[0]
        assert before["unread_count"] > 0
        db.add(Message(chat_id=cid, sender_id=sender, text_enc=encrypt_text("@bob завтра"),
                       scheduled_at=utcnow() + timedelta(days=1)))
        db.flush()
        after = summarize_chats(db, user, [cid])[0]
        for key in ("last_message", "unread_count", "mentions"):
            assert before[key] == after[key]


def test_threads_slow_mode_and_mention_all():
    gid = client.post(
        "/api/chats/group", json={"title": "Бюджет", "member_ids": [STATE["bob"]["id"], STATE["carol"]["id"]]}, headers=auth("alice")
    ).json()["id"]
    root = client.post(f"/api/chats/{gid}/messages", json={"text": "Обсудим бюджет?"}, headers=auth("alice")).json()
    r1 = client.post(f"/api/chats/{gid}/messages", json={"text": "Да", "reply_to_id": root["id"]}, headers=auth("bob")).json()
    client.post(f"/api/chats/{gid}/messages", json={"text": "Согласен с Бобом", "reply_to_id": r1["id"]}, headers=auth("alice"))
    page = client.get(f"/api/chats/{gid}/messages", headers=auth("carol")).json()["messages"]
    assert next(m for m in page if m["id"] == root["id"])["reply_count"] == 1
    thread = client.get(f"/api/messages/{root['id']}/thread", headers=auth("carol")).json()
    assert [m["text"] for m in thread["messages"]] == ["Обсудим бюджет?", "Да", "Согласен с Бобом"]

    # @all: от рядового участника — просто текст, от админа — упоминание каждого.
    client.post(f"/api/chats/{gid}/messages", json={"text": "@all привет"}, headers=auth("bob"))
    before = next(c for c in client.get("/api/chats", headers=auth("carol")).json() if c["id"] == gid)["mentions"]
    m = client.post(f"/api/chats/{gid}/messages", json={"text": "@все в 15:00 созвон"}, headers=auth("alice")).json()
    assert m["mention_all"] is True
    after = next(c for c in client.get("/api/chats", headers=auth("carol")).json() if c["id"] == gid)["mentions"]
    assert after == before + 1

    # Медленный режим: участник ждёт, админ — нет.
    assert client.patch(f"/api/chats/{gid}", json={"slow_mode_seconds": 7}, headers=auth("alice")).status_code == 400
    assert client.patch(f"/api/chats/{gid}", json={"slow_mode_seconds": 60}, headers=auth("bob")).status_code == 403
    info = client.patch(f"/api/chats/{gid}", json={"slow_mode_seconds": 60}, headers=auth("alice")).json()
    assert info["slow_mode_seconds"] == 60
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "раз"}, headers=auth("carol")).status_code == 201
    second = client.post(f"/api/chats/{gid}/messages", json={"text": "два"}, headers=auth("carol"))
    assert second.status_code == 429 and "Медленный режим" in second.json()["detail"] and int(second.headers["Retry-After"]) > 50
    assert client.get(f"/api/chats/{gid}", headers=auth("carol")).json()["slow_until"]
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "админ без ограничений"}, headers=auth("alice")).status_code == 201
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "и ещё"}, headers=auth("alice")).status_code == 201
    client.patch(f"/api/chats/{gid}", json={"slow_mode_seconds": 0}, headers=auth("alice"))
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "два"}, headers=auth("carol")).status_code == 201


def test_work_hours_and_urgent(monkeypatch):
    from app import webpush
    from app.services import availability
    from app.models import User as U

    u = U(work_enabled=True, work_start="09:00", work_end="18:00", work_days="12345", timezone="Asia/Dushanbe")
    from datetime import datetime as dt, timezone as tz
    assert availability(u, dt(2026, 12, 2, 6, 0, tzinfo=tz.utc))["away"] is False  # среда 11:00 в Душанбе
    night = availability(u, dt(2026, 12, 2, 20, 0, tzinfo=tz.utc))  # среда 01:00 четверга
    assert night["away"] is True and night["back_at"].startswith("2026-12-03T04:00")
    weekend = availability(u, dt(2026, 12, 5, 8, 0, tzinfo=tz.utc))  # суббота
    assert weekend["back_at"].startswith("2026-12-07T04:00")  # понедельник 9:00

    private, _ = webpush.generate_vapid_keys()
    monkeypatch.setenv("VAPID_PRIVATE_KEY", private)
    webpush.vapid_private_key.cache_clear()
    sent = []
    monkeypatch.setattr(webpush, "send_one", lambda target, data, ttl=86400: sent.append(data) or 201)
    client.post("/api/push/subscribe", json={"endpoint": "https://push.example/bob-wh", "keys": {"p256dh": "B" * 87, "auth": "A" * 22}}, headers=auth("bob"))
    # Рабочий день Боба уже закончился (пустой список дней — он сейчас не работает).
    client.patch("/api/users/me", json={"work_enabled": True, "work_start": "09:00", "work_end": "09:01", "work_days": "", "timezone": "UTC"}, headers=auth("bob"))
    assert next(c for c in client.get("/api/chats", headers=auth("alice")).json() if c["id"] == STATE["direct"])["peer"]["away"] is True
    cid = STATE["direct"]
    client.post(f"/api/chats/{cid}/messages", json={"text": "завтра обсудим"}, headers=auth("alice"))
    assert sent == []  # вечером не тревожим
    client.post(f"/api/chats/{cid}/messages", json={"text": "сервер упал!", "urgent": True}, headers=auth("alice"))
    assert len(sent) == 1 and sent[0]["title"].startswith("⚡ Срочно")
    client.patch("/api/users/me", json={"work_enabled": False}, headers=auth("bob"))
    client.post("/api/push/unsubscribe", json={"endpoint": "https://push.example/bob-wh"}, headers=auth("bob"))
    webpush.vapid_private_key.cache_clear()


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
    for language, expected in (("en", "New message"), ("tg", "Паёми нав")):
        client.patch("/api/users/me", json={"language": language}, headers=auth("bob"))
        sent.clear()
        client.post(f"/api/chats/{cid}/messages", json={"text": "секретный текст"}, headers=auth("alice"))
        assert sent[0][1]["body"] == expected and sent[0][1]["lang"] == language
    client.patch("/api/users/me", json={"language": "ru"}, headers=auth("bob"))
    client.patch("/api/admin/workspace", json={"push_previews": True}, headers=auth("alice"))

    assert client.post("/api/push/test", headers=auth("bob")).json()["delivered"] == 1
    assert client.post("/api/push/unsubscribe", json={"endpoint": sub["endpoint"]}, headers=auth("bob")).status_code == 200
    assert client.post("/api/push/test", headers=auth("bob")).status_code == 400
    webpush.vapid_private_key.cache_clear()


def test_silent_message_no_push(monkeypatch):
    _cool_down()
    from app import webpush

    private, _ = webpush.generate_vapid_keys()
    monkeypatch.setenv("VAPID_PRIVATE_KEY", private)
    webpush.vapid_private_key.cache_clear()
    sent = []
    monkeypatch.setattr(webpush, "send_one", lambda target, data, ttl=86400: sent.append(data) or 201)
    client.patch("/api/users/me", json={"work_enabled": False}, headers=auth("bob"))
    client.post("/api/push/subscribe", json={"endpoint": "https://push.example/bob-silent", "keys": {"p256dh": "B" * 87, "auth": "A" * 22}}, headers=auth("bob"))
    cid = STATE["direct"]
    m = client.post(f"/api/chats/{cid}/messages", json={"text": "без звука", "silent": True}, headers=auth("alice")).json()
    assert m["silent"] is True and sent == []
    response = client.post(f"/api/chats/{cid}/messages", json={"text": "со звуком"}, headers=auth("alice"))
    assert response.status_code == 201, response.text
    assert sent and sent[-1]["body"] == "со звуком"
    webpush.vapid_private_key.cache_clear()


def test_commitments():
    gid, cid = STATE["group"], STATE["direct"]
    from datetime import timedelta

    from datetime import datetime, timezone

    from sqlalchemy import select

    from app.database import SessionLocal
    from app.models import Message as M
    from app.models_work import Commitment

    with SessionLocal() as db:  # прошлые тесты писали быстро — снимаем антиспам-окно
        for row in db.execute(select(M).where(M.created_at > datetime.now(timezone.utc) - timedelta(minutes=1))).scalars():
            row.created_at = row.created_at - timedelta(minutes=1)
        db.commit()
    # Обещание в личном чате: плашка под сообщением, ждёт собеседник.
    m = client.post(f"/api/chats/{cid}/messages", json={"text": "Пришлю отчёт завтра"}, headers=auth("bob")).json()
    pact = m["commitment"]
    assert pact and pact["kind"] == "promise" and pact["mine"] and pact["due_at"]
    mine = client.get("/api/commitments", headers=auth("bob")).json()
    texts = {c["id"]: c["text"] for c in mine["mine"]}
    assert texts[pact["id"]] == "Пришлю отчёт завтра"
    assert "Срочно посмотри отчёт" in texts.values()  # просьба из личного чата раньше тоже распознана
    assert pact["id"] in [c["id"] for c in client.get("/api/commitments", headers=auth("alice")).json()["waiting"]]
    # Напоминание автору ждёт своего часа в «Избранном», а текст хранится зашифрованным.
    with SessionLocal() as db:
        row = db.get(Commitment, pact["id"])
        assert "отчёт" not in (row.text_enc or "")
        assert db.get(M, row.reminder_message_id).scheduled_at is not None
        reminder_id = row.reminder_message_id
    # Просьба по @нику в группе — исполнитель тот, кого позвали.
    r = client.post(f"/api/chats/{gid}/messages", json={"text": "@bob подготовь договор к среде"}, headers=auth("alice")).json()
    assert r["commitment"]["kind"] == "request" and r["commitment"]["owner"]["id"] == STATE["bob"]["id"]
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "Привет всем"}, headers=auth("alice")).json()["commitment"] is None
    # Чужому договорённость не видна и недоступна.
    assert client.post(f"/api/commitments/{pact['id']}/done", json={}, headers=auth("carol")).status_code == 404
    # Готово: ответ в чат, напоминание снято.
    done = client.post(f"/api/commitments/{pact['id']}/done", json={"reply": True}, headers=auth("bob")).json()
    assert done["status"] == "done"
    with SessionLocal() as db:
        assert db.get(M, reminder_id) is None
    last = client.get(f"/api/chats/{cid}/messages", headers=auth("alice")).json()["messages"][-1]
    assert last["text"] == "✅ Готово" and last["reply_to"]["id"] == m["id"]
    # Просьбу — в задачи; перенос срока; «не договорённость».
    assert client.post(f"/api/commitments/{r['commitment']['id']}/nudge", headers=auth("alice")).status_code == 200
    assert client.post(f"/api/commitments/{r['commitment']['id']}/nudge", headers=auth("alice")).status_code == 429
    assert client.post(f"/api/commitments/{r['commitment']['id']}/nudge", headers=auth("bob")).status_code == 400  # себя не пинают
    t = client.post(f"/api/commitments/{r['commitment']['id']}/task", headers=auth("bob")).json()
    task = client.get(f"/api/tasks/{t['task_id']}", headers=auth("bob")).json()
    assert task["responsible"]["id"] == STATE["bob"]["id"] and task["deadline"]
    due = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()
    moved = client.post(f"/api/commitments/{r['commitment']['id']}/due", json={"due_at": due}, headers=auth("alice")).json()
    assert moved["due_at"][:10] == due[:10]
    client.post(f"/api/commitments/{r['commitment']['id']}/dismiss", headers=auth("alice"))
    gm = client.get(f"/api/chats/{gid}/messages", headers=auth("bob")).json()["messages"]
    assert next(x for x in gm if x["id"] == r["id"])["commitment"] is None
    assert any(x["text"].startswith("@bob, напоминаю про «Подготовь договор к среде»") for x in gm if x["text"])
    # Вручную из меню сообщения.
    plain = client.post(f"/api/chats/{cid}/messages", json={"text": "Посмотрим"}, headers=auth("alice")).json()
    manual = client.post(f"/api/messages/{plain['id']}/commitment", json={"due_at": due}, headers=auth("bob")).json()
    assert manual["kind"] == "promise" and manual["owner"]["id"] == STATE["alice"]["id"]  # Алиса взяла на себя
    to_me = client.post(f"/api/messages/{plain['id']}/commitment", json={"owner_id": STATE["bob"]["id"]}, headers=auth("bob")).json()
    assert to_me["kind"] == "request" and to_me["mine"] and to_me["counterpart"]["id"] == STATE["alice"]["id"]
    assert "commitments" in client.get("/api/work/counters", headers=auth("alice")).json()
    today = client.get("/api/work/today", headers=auth("bob")).json()
    assert {"commitments", "tasks", "deals", "events", "summary"} <= today.keys()
    assert any(c["id"] == to_me["id"] for c in today["commitments"]["mine"])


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


def test_sessions_and_refresh_rotation():
    phone = TestClient(app)
    laptop = TestClient(app)
    H = {"X-Bastion": "1"}
    r1 = phone.post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}, headers={"User-Agent": "Mozilla/5.0 (iPhone) Safari"})
    laptop.post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}, headers={"User-Agent": "Mozilla/5.0 (Windows) Chrome"})
    assert "bastion_rt" in phone.cookies and "httponly" in r1.headers["set-cookie"].lower() and "samesite=strict" in r1.headers["set-cookie"].lower()
    assert "bastion_rt" not in r1.text  # refresh-токен не попадает в JSON

    assert phone.post("/api/auth/refresh").status_code == 403  # без защитного заголовка
    old_cookie = phone.cookies["bastion_rt"]
    ref = phone.post("/api/auth/refresh", headers=H)
    assert ref.status_code == 200 and phone.cookies["bastion_rt"] != old_cookie
    access = ref.json()["access_token"]

    sessions = phone.get("/api/auth/sessions", headers={"Authorization": f"Bearer {access}"}).json()
    devices = {x["device"] for x in sessions}
    assert "Safari, iPhone" in devices and "Chrome, Windows" in devices
    laptop_id = next(x["id"] for x in sessions if x["device"] == "Chrome, Windows")
    assert [x["current"] for x in sessions if x["device"] == "Safari, iPhone"] == [True]

    # Завершаем сеанс ноутбука с телефона — ноутбук больше не обновит токен.
    assert phone.delete(f"/api/auth/sessions/{laptop_id}", headers={"Authorization": f"Bearer {access}"}).status_code == 200
    assert laptop.post("/api/auth/refresh", headers=H).status_code == 401

    # Кража: старый refresh-токен использован позже окна параллельных вкладок → сеанс закрыт.
    thief = TestClient(app)
    thief.cookies.set("bastion_rt", old_cookie)
    from app.database import SessionLocal as SL
    from app.models import UserSession

    with SL() as db:
        sess = db.query(UserSession).filter(UserSession.prev_hash.isnot(None), UserSession.revoked_at.is_(None)).first()
        sess.rotated_at = utcnow() - timedelta(minutes=5)
        db.commit()
    assert thief.post("/api/auth/refresh", headers=H).status_code == 401
    assert phone.post("/api/auth/refresh", headers=H).status_code == 401  # сеанс телефона тоже завершён
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {access}"}).status_code == 401

    # Выход завершает текущий сеанс.
    tablet = TestClient(app)
    tok = tablet.post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}).json()["access_token"]
    assert tablet.post("/api/auth/logout", headers={"Authorization": f"Bearer {tok}"}).status_code == 200
    assert tablet.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401


def test_send_rate_limit():
    cid = STATE["direct"]
    codes = [client.post(f"/api/chats/{cid}/messages", json={"text": f"спам {i}"}, headers=auth("alice")).status_code for i in range(32)]
    assert 429 in codes and codes.index(429) <= 30


def test_two_factor_totp():
    from app import totp

    # RFC 6238, приложение B: секрет "12345678901234567890", t=59 → 94287082 (8 цифр) — проверяем 6-значный хвост.
    import base64 as b64
    secret_rfc = b64.b32encode(b"12345678901234567890").decode()
    assert totp.current_code(secret_rfc, at=59) == "287082"

    dev = TestClient(app)
    tok = dev.post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}).json()["access_token"]
    H = {"Authorization": f"Bearer {tok}"}
    setup = dev.post("/api/auth/2fa/setup", headers=H).json()
    assert setup["uri"].startswith("otpauth://totp/") and len(setup["secret"]) >= 32
    assert dev.post("/api/auth/2fa/enable", json={"code": "000000"}, headers=H).status_code == 400
    enabled = dev.post("/api/auth/2fa/enable", json={"code": totp.current_code(setup["secret"])}, headers=H).json()
    backup = enabled["backup_codes"]
    assert len(backup) == 8 and enabled["user"]["totp_enabled"] is True

    # Пароль верный — но без кода сеанса нет.
    first = TestClient(app).post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}).json()
    assert first["mfa_required"] is True and "access_token" not in first
    c2 = TestClient(app)
    assert c2.post("/api/auth/login/2fa", json={"mfa_token": first["mfa_token"], "code": "123456"}).status_code == 401
    # Тот же код, что уже использован при включении, повторно не принимается (защита от повтора).
    ok = c2.post("/api/auth/login/2fa", json={"mfa_token": first["mfa_token"], "code": backup[0]})
    assert ok.status_code == 200 and ok.json()["access_token"] and "bastion_rt" in c2.cookies
    # Резервный код одноразовый.
    again = TestClient(app).post("/api/auth/login", json={"login": "alice", "password": "supersecret1"}).json()
    assert TestClient(app).post("/api/auth/login/2fa", json={"mfa_token": again["mfa_token"], "code": backup[0]}).status_code == 401
    # Политика компании запрещает выключать 2FA.
    assert client.patch("/api/admin/workspace", json={"require_2fa": True}, headers=auth("alice")).status_code == 200
    assert client.get("/api/chats", headers=H).status_code == 200
    assert client.get("/api/chats", headers=auth("carol")).status_code == 403
    assert client.get("/api/sync", headers=auth("carol")).status_code == 403
    assert client.get("/api/auth/me", headers=auth("carol")).status_code == 200
    assert client.post("/api/auth/2fa/setup", headers=auth("carol")).status_code == 200
    assert dev.post("/api/auth/2fa/disable", json={"password": "supersecret1", "code": backup[1]}, headers=H).status_code == 403
    client.patch("/api/admin/workspace", json={"require_2fa": False}, headers=auth("alice"))
    assert dev.post("/api/auth/2fa/disable", json={"password": "supersecret1", "code": backup[1]}, headers=H).json()["user"]["totp_enabled"] is False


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
    STATE["alice"]["token"] = new


# ---------- рабочие модули (задачи, CRM, календарь, учёт времени) ----------


def _relogin(name: str) -> None:
    """Предыдущие тесты блокируют bob и сбрасывают сессии; возвращаем всех в строй."""
    client.patch(f"/api/admin/users/{STATE[name]['id']}", json={"is_active": True}, headers=auth("alice"))
    r = client.post("/api/auth/login", json={"login": name, "password": "supersecret1"})
    assert r.status_code == 200, r.text
    STATE[name]["token"] = r.json()["access_token"]


def test_tasks_lifecycle():
    _relogin("bob")
    bob, carol = STATE["bob"]["id"], STATE["carol"]["id"]
    deadline = (utcnow() - timedelta(hours=1)).isoformat()
    t = client.post(
        "/api/tasks",
        json={"title": "Подготовить договор", "responsible_id": bob, "auditor_ids": [carol], "deadline": deadline, "require_review": True, "checklist": ["Шаблон", "Реквизиты"]},
        headers=auth("alice"),
    )
    assert t.status_code == 201, t.text
    task = t.json()
    tid = task["id"]
    assert task["checklist_total"] == 2 and task["status"] == "new" and task["overdue"] is True
    # Наблюдатель видит, посторонний — нет; счётчик у исполнителя.
    assert client.get(f"/api/tasks/{tid}", headers=auth("carol")).status_code == 200
    counters = client.get("/api/work/counters", headers=auth("bob")).json()["tasks"]
    assert counters["new"] == 1 and counters["overdue"] == 1
    assert client.get("/api/tasks?scope=doing", headers=auth("bob")).json()[0]["is_new"] is True
    client.get(f"/api/tasks/{tid}", headers=auth("bob"))
    assert client.get("/api/work/counters", headers=auth("bob")).json()["tasks"]["new"] == 0
    # Наблюдатель не может менять срок; исполнитель не может сменить ответственного.
    assert client.patch(f"/api/tasks/{tid}", json={"clear_deadline": True}, headers=auth("carol")).status_code == 403
    assert client.patch(f"/api/tasks/{tid}", json={"responsible_id": carol}, headers=auth("bob")).status_code == 403
    assert client.post(f"/api/tasks/{tid}/status", json={"action": "approve"}, headers=auth("bob")).status_code == 409
    started = client.post(f"/api/tasks/{tid}/timer", json={"action": "start"}, headers=auth("bob")).json()
    assert started["status"] == "in_progress" and started["timer_mine"] is True
    first = started["checklist"][0]["id"]
    assert client.patch(f"/api/tasks/{tid}/checklist/{first}", json={"done": True}, headers=auth("bob")).json()["checklist_done"] == 1
    client.post(f"/api/tasks/{tid}/comments", json={"text": "Шаблон взял у юристов"}, headers=auth("bob"))
    done = client.post(f"/api/tasks/{tid}/status", json={"action": "complete"}, headers=auth("bob")).json()
    assert done["status"] == "review" and done["timer_running"] is False  # контроль результата
    assert client.get("/api/work/counters", headers=auth("alice")).json()["tasks"]["review"] == 1
    back = client.post(f"/api/tasks/{tid}/status", json={"action": "return", "comment": "Нет реквизитов"}, headers=auth("alice")).json()
    assert back["status"] == "in_progress" and any("доработку" in f["text"] for f in back["feed"])
    client.post(f"/api/tasks/{tid}/status", json={"action": "complete"}, headers=auth("bob"))
    final = client.post(f"/api/tasks/{tid}/status", json={"action": "approve"}, headers=auth("alice")).json()
    assert final["status"] == "done" and final["comments_count"] == 1 and final["closed_at"]
    # Задача из сообщения: описание берётся из текста, ссылка ведёт обратно.
    m = client.post(f"/api/chats/{STATE['direct']}/messages", json={"text": "Нужно продлить лицензию до пятницы"}, headers=auth("bob")).json()
    t2 = client.post("/api/tasks", json={"title": "Продлить лицензию", "responsible_id": bob, "source_message_id": m["id"]}, headers=auth("alice")).json()
    assert t2["description"] == "Нужно продлить лицензию до пятницы" and t2["source"]["message_id"] == m["id"]
    assert client.post("/api/tasks", json={"title": "x", "responsible_id": bob, "source_message_id": m["id"]}, headers=auth("carol")).status_code == 404
    # Тексты задач в базе зашифрованы.
    from app.models_work import Task as T
    with SessionLocal() as db:
        raw = db.get(T, tid).title_enc
    assert "договор" not in raw
    assert client.delete(f"/api/tasks/{tid}", headers=auth("bob")).status_code == 403
    assert client.delete(f"/api/tasks/{tid}", headers=auth("alice")).status_code == 204


def test_crm_pipeline():
    d = client.post(
        "/api/crm/deals",
        json={"title": "Поставка серверов", "amount": 1250000.5, "responsible_id": STATE["bob"]["id"], "contact": {"name": "Ирина Котова", "company": "ООО Альфа", "phone": "+7 900 000-00-00"}},
        headers=auth("alice"),
    )
    assert d.status_code == 201, d.text
    deal = d.json()
    assert deal["amount"] == 1250000.5 and deal["contact"]["company"] == "ООО Альфа" and deal["stage"] == "new"
    did = deal["id"]
    assert client.patch(f"/api/crm/deals/{did}", json={"stage": "invoice"}, headers=auth("carol")).status_code == 403
    moved = client.patch(f"/api/crm/deals/{did}", json={"stage": "invoice"}, headers=auth("bob")).json()
    assert moved["stage"] == "invoice" and any("Счёт выставлен" in a["text"] for a in moved["activities"])
    assert client.patch(f"/api/crm/deals/{did}", json={"stage": "lost"}, headers=auth("bob")).status_code == 400
    client.post(f"/api/crm/deals/{did}/activities", json={"kind": "call", "text": "Обсудили сроки"}, headers=auth("bob"))
    task = client.post("/api/tasks", json={"title": "Выставить счёт", "responsible_id": STATE["bob"]["id"], "deal_id": did}, headers=auth("bob")).json()
    assert task["deal_id"] == did
    full = client.get(f"/api/crm/deals/{did}", headers=auth("carol")).json()
    assert full["tasks_open"] == 1 and [a["kind"] for a in full["activities"]][:2] == ["task", "call"]
    client.patch(f"/api/crm/deals/{did}", json={"stage": "won"}, headers=auth("bob"))
    client.post("/api/crm/deals", json={"title": "Лицензии", "amount": 300000}, headers=auth("carol"))
    stats = client.get("/api/crm/stats", headers=auth("alice")).json()
    assert stats["won_count"] == 1 and stats["won_sum"] == 1250000.5 and stats["conversion"] == 100
    assert stats["open_count"] == 1 and stats["managers"][0]["user"]["username"] == "bob"
    contacts = client.get("/api/crm/contacts?q=альфа", headers=auth("carol")).json()
    assert len(contacts) == 1 and contacts[0]["deals_count"] == 1
    assert len(client.get("/api/crm/deals?q=котова", headers=auth("alice")).json()) == 1


def test_calendar_invites():
    start = (utcnow() + timedelta(minutes=30)).replace(microsecond=0)
    e = client.post(
        "/api/calendar/events",
        json={"title": "Планёрка", "starts_at": start.isoformat(), "ends_at": (start + timedelta(hours=1)).isoformat(), "attendee_ids": [STATE["bob"]["id"]]},
        headers=auth("alice"),
    )
    assert e.status_code == 201, e.text
    ev = e.json()
    assert ev["my_status"] == "organizer" and ev["attendees"][0]["status"] == "pending"
    assert client.get("/api/work/counters", headers=auth("bob")).json()["calendar"]["invites"] == 1
    assert client.get(f"/api/calendar/events/{ev['id']}", headers=auth("carol")).status_code == 404
    r = client.post(f"/api/calendar/events/{ev['id']}/respond", json={"status": "accepted"}, headers=auth("bob")).json()
    assert r["my_status"] == "accepted"
    nxt = client.get("/api/work/counters", headers=auth("bob")).json()["calendar"]
    assert nxt["invites"] == 0 and nxt["next"]["title"] == "Планёрка"
    rng = {"start": (start - timedelta(days=1)).isoformat(), "end": (start + timedelta(days=1)).isoformat()}
    assert [x["title"] for x in client.get("/api/calendar/events", params=rng, headers=auth("bob")).json()] == ["Планёрка"]
    busy = client.get("/api/calendar/busy", params={**rng, "user_ids": STATE["bob"]["id"]}, headers=auth("carol")).json()
    assert len(busy[STATE["bob"]["id"]]) == 1 and "title" not in busy[STATE["bob"]["id"]][0]
    # Перенос сбрасывает ответы; конец раньше начала — ошибка.
    moved = client.patch(f"/api/calendar/events/{ev['id']}", json={"starts_at": (start + timedelta(hours=2)).isoformat(), "ends_at": (start + timedelta(hours=3)).isoformat()}, headers=auth("alice")).json()
    assert moved["attendees"][0]["status"] == "pending"
    assert client.post("/api/calendar/events", json={"title": "x", "starts_at": start.isoformat(), "ends_at": start.isoformat()}, headers=auth("alice")).status_code == 400
    assert client.post(f"/api/calendar/events/{ev['id']}/cancel", headers=auth("bob")).status_code == 403
    assert client.post(f"/api/calendar/events/{ev['id']}/cancel", headers=auth("alice")).json()["cancelled"] is True
    # Встреча для всей группы: приглашаются участники чата, в чате появляется запись.
    gid = client.post("/api/chats/group", json={"title": "Проект Б", "member_ids": [STATE["bob"]["id"], STATE["carol"]["id"]]}, headers=auth("alice")).json()["id"]
    g = client.post("/api/calendar/events", json={"title": "Старт проекта", "starts_at": start.isoformat(), "ends_at": (start + timedelta(hours=1)).isoformat(), "chat_id": gid}, headers=auth("alice")).json()
    assert len(g["attendees"]) == 2
    last = client.get(f"/api/chats/{gid}", headers=auth("bob")).json()["last_message"]["text"]
    assert "Старт проекта" in last


def test_timeman_and_absences():
    assert client.get("/api/timeman/today", headers=auth("carol")).json()["status"] == "off"
    assert client.post("/api/timeman/start", headers=auth("carol")).json()["status"] == "working"
    assert client.post("/api/timeman/start", headers=auth("carol")).status_code == 409
    assert client.post("/api/timeman/pause", headers=auth("carol")).json()["status"] == "paused"
    assert client.post("/api/timeman/resume", headers=auth("carol")).json()["status"] == "working"
    done = client.post("/api/timeman/finish", json={"report": "Закрыла 3 задачи"}, headers=auth("carol")).json()
    assert done["status"] == "done" and done["report"] == "Закрыла 3 задачи"
    again = client.post("/api/timeman/start", headers=auth("carol")).json()  # «продолжить день»
    assert again["status"] == "working" and again["day"] == done["day"]
    team = client.get("/api/timeman/team", headers=auth("alice")).json()
    assert next(m for m in team["members"] if m["user"]["username"] == "carol")["status"] == "working"
    assert client.get(f"/api/timeman/report?user_id={STATE['carol']['id']}", headers=auth("bob")).status_code == 403
    rep = client.get(f"/api/timeman/report?user_id={STATE['carol']['id']}", headers=auth("alice")).json()
    assert rep["days_worked"] == 1 and len(rep["days"]) == 1

    today = utcnow().date()
    a = client.post("/api/absences", json={"kind": "vacation", "start_date": today.isoformat(), "end_date": (today + timedelta(days=13)).isoformat()}, headers=auth("bob"))
    assert a.status_code == 201, a.text
    assert client.post("/api/absences", json={"kind": "sick", "start_date": today.isoformat(), "end_date": today.isoformat()}, headers=auth("bob")).status_code == 409
    assert client.post("/api/absences", json={"user_id": STATE["carol"]["id"], "kind": "trip", "start_date": today.isoformat(), "end_date": today.isoformat()}, headers=auth("bob")).status_code == 403
    assert client.post("/api/absences", json={"kind": "trip", "start_date": today.isoformat(), "end_date": (today - timedelta(days=1)).isoformat()}, headers=auth("bob")).status_code == 422
    month = today.strftime("%Y-%m")
    rows = client.get(f"/api/absences?month={month}", headers=auth("carol")).json()
    assert rows[0]["label"] == "Отпуск" and rows[0]["can_delete"] is False
    team = client.get("/api/timeman/team", headers=auth("carol")).json()
    assert next(m for m in team["members"] if m["user"]["username"] == "bob")["absence"]["kind"] == "vacation"
    assert client.delete(f"/api/absences/{rows[0]['id']}", headers=auth("bob")).status_code == 204


def _group(title: str, *members: str) -> str:
    r = client.post("/api/chats/group", json={"title": title, "member_ids": [STATE[m]["id"] for m in members]}, headers=auth("alice"))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _send(name: str, chat_id: str, **body):
    return client.post(f"/api/chats/{chat_id}/messages", json=body, headers=auth(name))


def _cool_down() -> None:
    """Антиспам считает сообщения за 10 секунд — сдвигаем прошлые сообщения в прошлое."""
    with SessionLocal() as db:
        for m in db.query(Message).filter(Message.created_at > utcnow() - timedelta(seconds=15)):
            m.created_at = m.created_at - timedelta(minutes=1)
        db.commit()


def test_message_menu_features():
    _relogin("bob")
    _cool_down()
    gid = _group("Меню сообщений", "bob")
    m = _send("bob", gid, text="Отчёт будет к пятнице, цифры в таблице").json()
    # Цитата фрагмента
    q = _send("alice", gid, text="А точнее?", reply_to_id=m["id"], quote="к пятнице").json()
    assert "reply_to" in q, q
    assert q["reply_to"]["quote"] == "к пятнице" and q["reply_to"]["text"].startswith("Отчёт")
    # Ответить лично: ответ в личном чате на сообщение из группы
    dm = client.post("/api/chats/direct", json={"user_id": STATE["bob"]["id"]}, headers=auth("alice")).json()
    p = _send("alice", dm["id"], text="Лично: успеешь?", reply_to_id=m["id"]).json()
    assert p["reply_to"]["chat_id"] == gid and p["reply_to"]["chat_title"] == "Меню сообщений"
    # carol не в группе: личный ответ ей на сообщение из группы запрещён
    dm_c = client.post("/api/chats/direct", json={"user_id": STATE["carol"]["id"]}, headers=auth("alice")).json()
    assert _send("alice", dm_c["id"], text="x", reply_to_id=m["id"]).status_code == 400
    # История правок
    assert client.patch(f"/api/messages/{m['id']}", json={"text": "Отчёт будет в четверг"}, headers=auth("bob")).status_code == 200
    client.patch(f"/api/messages/{m['id']}", json={"text": "Отчёт будет в среду"}, headers=auth("bob"))
    h = client.get(f"/api/messages/{m['id']}/history", headers=auth("alice")).json()
    assert [v["text"] for v in h["versions"]] == ["Отчёт будет к пятнице, цифры в таблице", "Отчёт будет в четверг", "Отчёт будет в среду"]
    assert h["versions"][-1]["current"] is True
    # В «Избранное»
    sv = client.post(f"/api/messages/{m['id']}/save", headers=auth("alice"))
    assert sv.status_code == 201, sv.text
    saved_msgs = client.get(f"/api/chats/{sv.json()['chat_id']}/messages", headers=auth("alice")).json()
    items = saved_msgs if isinstance(saved_msgs, list) else saved_msgs.get("messages", saved_msgs)
    assert any(x["ref"] and x["ref"]["message_id"] == m["id"] for x in items)
    # Отметить непрочитанным
    client.post(f"/api/chats/{gid}/read", json={"message_id": q["id"]}, headers=auth("bob"))
    r = client.post(f"/api/chats/{gid}/unread", json={"message_id": m["id"]}, headers=auth("bob")).json()
    assert r["last_read_id"] == m["id"] - 1
    chat = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == gid)
    assert chat["unread_count"] >= 1
    # Черновик синхронизируется
    assert client.put(f"/api/chats/{gid}/draft", json={"text": "  набираю ответ  "}, headers=auth("bob")).status_code == 200
    chat = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == gid)
    assert chat["draft"] == "набираю ответ"
    client.put(f"/api/chats/{gid}/draft", json={"text": ""}, headers=auth("bob"))
    chat = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == gid)
    assert chat["draft"] is None
    # Запоздалое сохранение черновика после отправки не возвращает отправленный текст
    client.post(f"/api/chats/{gid}/messages", json={"text": "отправленный текст"}, headers=auth("bob"))
    client.put(f"/api/chats/{gid}/draft", json={"text": "отправленный текст"}, headers=auth("bob"))
    chat = next(c for c in client.get("/api/chats", headers=auth("bob")).json() if c["id"] == gid)
    assert chat["draft"] is None
    STATE["menu_group"] = gid


def test_stickers_gifs_quick_replies():
    _cool_down()
    gid = STATE["menu_group"]
    st = _send("bob", gid, sticker="bastion/thumbs").json()
    assert st["kind"] == "sticker" and st["sticker"] == "bastion/thumbs"
    cw_ref = "bastion/cw-work-done"
    new_sticker = _send("bob", gid, sticker=cw_ref)
    assert new_sticker.status_code in (200, 201)
    assert new_sticker.json()["sticker"] == cw_ref
    assert client.post("/api/stickers/favorites", json={"ref": cw_ref}, headers=auth("bob")).json()["favorite"] is True
    assert cw_ref in client.get("/api/stickers", headers=auth("bob")).json()["favorites"]
    assert client.post("/api/stickers/favorites", json={"ref": cw_ref}, headers=auth("bob")).json()["favorite"] is False
    assert _send("bob", gid, sticker="../evil").status_code == 422
    # Корпоративный набор: создаёт админ
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 100
    assert client.post("/api/stickers/packs", json={"title": "Наши"}, headers=auth("bob")).status_code == 403
    pack = client.post("/api/stickers/packs", json={"title": "Наши"}, headers=auth("alice")).json()
    f = client.post("/api/files", files={"file": ("cat.png", png, "image/png")}, headers=auth("alice")).json()
    s = client.post(f"/api/stickers/packs/{pack['id']}/stickers", json={"file_id": f["id"], "emoji": "😺"}, headers=auth("alice"))
    assert s.status_code == 201, s.text
    ref = s.json()["ref"]
    lst = client.get("/api/stickers", headers=auth("bob")).json()
    assert lst["packs"][0]["stickers"][0]["ref"] == ref
    sent = _send("bob", gid, sticker=ref).json()  # файл стикера чужой, но отправить можно
    assert sent["file"]["id"] == f["id"]
    assert client.post("/api/stickers/favorites", json={"ref": ref}, headers=auth("bob")).json()["favorite"] is True
    assert client.get("/api/stickers", headers=auth("bob")).json()["favorites"] == [ref]
    # GIF: сохранить чужой GIF из чата и отправить его
    gif = client.post("/api/files", files={"file": ("fun.gif", b"GIF89a" + b"0" * 50, "image/gif")}, headers=auth("alice")).json()
    _send("alice", gid, file_id=gif["id"])
    assert _send("bob", gid, file_id=gif["id"]).status_code == 400  # ещё не в коллекции
    assert client.post("/api/gifs", json={"file_id": gif["id"]}, headers=auth("bob")).status_code == 201
    assert _send("bob", gid, file_id=gif["id"]).status_code == 201
    assert client.post("/api/gifs", json={"file_id": gif["id"]}, headers=auth("carol")).status_code == 404  # carol не видит файл
    assert client.get("/api/gifs/search?q=cat", headers=auth("bob")).status_code == 403  # поиск выключен
    # Быстрые ответы
    r = client.post("/api/quick-replies", json={"shortcut": "спасибо", "text": "Спасибо, принято!"}, headers=auth("bob"))
    assert r.status_code == 201, r.text
    assert client.post("/api/quick-replies", json={"shortcut": "спасибо", "text": "x"}, headers=auth("bob")).status_code == 409
    assert client.post("/api/quick-replies", json={"shortcut": "адрес", "text": "Офис", "company": True}, headers=auth("bob")).status_code == 403
    assert client.post("/api/quick-replies", json={"shortcut": "адрес", "text": "Офис: ул. Ленина, 1", "company": True}, headers=auth("alice")).status_code == 201
    mine = client.get("/api/quick-replies", headers=auth("bob")).json()
    assert {q["shortcut"] for q in mine} == {"спасибо", "адрес"}
    assert next(q for q in mine if q["shortcut"] == "адрес")["can_edit"] is False


def test_feed_wiki_celebrations_digest_search():
    p = client.post("/api/feed", json={"text": "Запустили новый сайт!"}, headers=auth("bob")).json()
    assert client.post("/api/feed", json={"text": "Всем важное", "kind": "announce"}, headers=auth("bob")).status_code == 403
    ann = client.post("/api/feed", json={"text": "Пятница — короткий день", "kind": "announce"}, headers=auth("alice")).json()
    assert ann["pinned"] is True
    t = client.post("/api/feed", json={"text": "За помощь с релизом", "kind": "thanks", "thanks_to": [STATE["carol"]["id"]], "badge": "🚀"}, headers=auth("bob")).json()
    assert t["thanks_to"][0]["id"] == STATE["carol"]["id"] and t["badge"] == "🚀"
    assert client.get("/api/feed/unread", headers=auth("carol")).json()["count"] >= 3
    liked = client.post(f"/api/feed/{p['id']}/like", headers=auth("carol")).json()
    assert liked["likes"] == 1 and liked["liked"] is True
    c = client.post(f"/api/feed/{p['id']}/comments", json={"text": "Красота"}, headers=auth("carol")).json()
    assert c["comments_count"] == 1
    feed = client.get("/api/feed", headers=auth("carol")).json()
    assert feed["pinned"][0]["id"] == ann["id"] and feed["leaders"][0]["user"]["id"] == STATE["carol"]["id"]
    assert client.get("/api/feed/unread", headers=auth("carol")).json()["count"] == 0
    assert client.delete(f"/api/feed/{p['id']}", headers=auth("carol")).status_code == 403

    root = client.post("/api/wiki", json={"title": "Онбординг", "body": "Добро пожаловать в компанию"}, headers=auth("alice")).json()
    child = client.post("/api/wiki", json={"title": "VPN", "body": "Настройка VPN: шаг 1", "parent_id": root["id"]}, headers=auth("bob")).json()
    upd = client.patch(f"/api/wiki/{child['id']}", json={"body": "Настройка VPN: шаг 1, шаг 2"}, headers=auth("carol")).json()
    assert upd["revisions"] == 1 and upd["updated_by"]["id"] == STATE["carol"]["id"]
    assert client.patch(f"/api/wiki/{root['id']}", json={"parent_id": child["id"]}, headers=auth("alice")).status_code == 400
    assert client.get(f"/api/wiki/{root['id']}", headers=auth("carol")).json()["children"][0]["id"] == child["id"]
    assert client.get(f"/api/wiki/{child['id']}/history", headers=auth("bob")).json()[0]["body"] == "Настройка VPN: шаг 1"

    today = utcnow().date()
    bday = today.replace(year=1990).isoformat() if not (today.month == 2 and today.day == 29) else "1990-02-28"
    assert client.patch("/api/users/me", json={"birthday": bday}, headers=auth("carol")).status_code == 200
    assert client.patch("/api/users/me", json={"birthday": "2999-01-01"}, headers=auth("carol")).status_code == 422
    cel = client.get("/api/people/celebrations", headers=auth("bob")).json()
    assert any(x["kind"] == "birthday" and x["user"]["id"] == STATE["carol"]["id"] and x["in_days"] == 0 for x in cel)

    d = client.get("/api/digest", headers=auth("bob")).json()
    assert d["greeting"] and any(c["user"]["id"] == STATE["carol"]["id"] for c in d["celebrations"])
    assert d["my_celebration"] is None
    assert client.get("/api/digest", headers=auth("carol")).json()["my_celebration"]["kind"] == "birthday"
    client.post("/api/digest/seen", headers=auth("bob"))
    assert client.get("/api/digest", headers=auth("bob")).json()["seen"] is True

    found = client.get("/api/search/work?q=vpn", headers=auth("bob")).json()
    assert found["wiki"][0]["id"] == child["id"]
    assert client.get("/api/search/work?q=сайт", headers=auth("carol")).json()["posts"]


def test_bots_and_webhooks(monkeypatch):
    _cool_down()
    gid = STATE["menu_group"]
    assert client.post(f"/api/chats/{gid}/bots", json={"name": "CI"}, headers=auth("bob")).status_code == 403
    dm = client.post("/api/chats/direct", json={"user_id": STATE["bob"]["id"]}, headers=auth("alice")).json()
    assert client.post(f"/api/chats/{dm['id']}/bots", json={"name": "CI"}, headers=auth("alice")).status_code == 400
    assert client.post(f"/api/chats/{gid}/bots", json={"name": "CI", "outgoing_url": "http://127.0.0.1/x"}, headers=auth("alice")).status_code == 400
    b = client.post(f"/api/chats/{gid}/bots", json={"name": "CI"}, headers=auth("alice")).json()
    assert b["token"] and b["hook_path"].endswith(b["token"])
    r = client.post(b["hook_path"], json={"text": "✅ Сборка #42 прошла"})
    assert r.status_code == 201, r.text
    msgs = client.get(f"/api/chats/{gid}/messages", headers=auth("bob")).json()
    items = msgs if isinstance(msgs, list) else msgs.get("messages", msgs)
    last = items[-1]
    assert last["bot_name"] == "CI" and last["sender"] is None and last["text"] == "✅ Сборка #42 прошла"
    assert client.post("/api/hooks/wrong-token", json={"text": "x"}).status_code == 404
    assert "token" not in client.get(f"/api/chats/{gid}/bots", headers=auth("alice")).json()[0]
    rot = client.post(f"/api/bots/{b['id']}/rotate", headers=auth("alice")).json()
    assert client.post(b["hook_path"], json={"text": "old"}).status_code == 404
    assert client.post(rot["hook_path"], json={"text": "new"}).status_code == 201

    # Исходящий вебхук: подпись HMAC и ответ бота в чат
    from app import outbound
    from app.routers import bots as bots_mod

    calls = []

    def fake_request(url, **kw):
        calls.append((url, kw))
        return 200, b'{"text": "pong"}', {}

    monkeypatch.setattr(outbound, "check_public_https", lambda url: url)
    monkeypatch.setattr(outbound, "request", fake_request)
    client.patch(f"/api/bots/{b['id']}", json={"outgoing_url": "https://hooks.example.com/in"}, headers=auth("alice"))
    _send("bob", gid, text="ping")
    assert calls and calls[0][0] == "https://hooks.example.com/in"
    body, headers = calls[0][1]["body"], calls[0][1]["headers"]
    assert headers["X-Bastion-Signature"] == bots_mod.sign(rot["secret"], body)
    msgs = client.get(f"/api/chats/{gid}/messages", headers=auth("bob")).json()
    items = msgs if isinstance(msgs, list) else msgs.get("messages", msgs)
    assert items[-1]["text"] == "pong" and items[-1]["bot_name"] == "CI"


def test_calls_signaling():
    _cool_down()
    dm = client.post("/api/chats/direct", json={"user_id": STATE["bob"]["id"]}, headers=auth("alice")).json()
    c = client.post("/api/calls", json={"chat_id": dm["id"], "video": True}, headers=auth("alice"))
    assert c.status_code == 201, c.text
    call = c.json()
    assert call["status"] == "ringing" and call["ice_servers"]
    assert client.post("/api/calls", json={"chat_id": dm["id"]}, headers=auth("bob")).status_code == 409
    sync = client.get("/api/sync", headers=auth("bob")).json()
    assert sync["call"]["id"] == call["id"] and sync["call"]["incoming"] is True
    assert client.post(f"/api/calls/{call['id']}/answer", headers=auth("alice")).status_code == 403
    assert client.post(f"/api/calls/{call['id']}/answer", headers=auth("bob")).json()["status"] == "active"
    client.post(f"/api/calls/{call['id']}/signal", json={"kind": "offer", "payload": "{\"sdp\":\"v=0\"}"}, headers=auth("alice"))
    got = client.get(f"/api/calls/{call['id']}/poll?after=0", headers=auth("bob")).json()
    assert got["signals"][0]["kind"] == "offer"
    assert client.get(f"/api/calls/{call['id']}/poll?after=0", headers=auth("alice")).json()["signals"] == []
    assert client.get(f"/api/calls/{call['id']}/poll", headers=auth("carol")).status_code == 404
    assert client.post(f"/api/calls/{call['id']}/hangup", headers=auth("bob")).json()["status"] == "ended"
    msgs = client.get(f"/api/chats/{dm['id']}/messages", headers=auth("alice")).json()
    items = msgs if isinstance(msgs, list) else msgs.get("messages", msgs)
    assert items[-1]["kind"] == "system" and "Видеозвонок" in items[-1]["text"]


def test_ai_assistant(monkeypatch):
    _cool_down()
    gid = STATE["menu_group"]
    assert client.post(f"/api/ai/chats/{gid}/summary", json={}, headers=auth("bob")).status_code == 403
    r = client.patch("/api/admin/workspace", json={"ai_enabled": True, "ai_key": "sk-ant-test-key"}, headers=auth("alice"))
    assert r.status_code == 200 and r.json()["ai_enabled"] is True
    logs = client.get("/api/admin/audit", headers=auth("alice")).json()
    assert "sk-ant-test-key" not in str(logs)

    from app.routers import ai as ai_mod

    prompts = []

    def fake_ask(_client, prompt, **kw):
        prompts.append(prompt)
        if kw.get("schema"):
            return '{"tasks": [{"title": "Подготовить отчёт", "description": "К среде", "assignee": "bob", "deadline": ""}]}'
        return "Готово"

    import anthropic
    monkeypatch.setattr(anthropic, "Anthropic", lambda **kwargs: object())
    monkeypatch.setattr(ai_mod, "_ask", fake_ask)
    _send("alice", gid, text="Секрет", is_confidential=True)
    s = client.post(f"/api/ai/chats/{gid}/summary", json={"scope": "recent"}, headers=auth("bob"))
    assert s.status_code == 200, s.text
    assert "Секрет" not in prompts[-1] and "Отчёт будет" in prompts[-1]
    from unittest.mock import patch
    import json
    def answer(_client, prompt, **kwargs):
        payload = json.loads(prompt.split("\n", 1)[1])
        assert all("Секрет" not in item["excerpt"] for item in payload["messages"])
        return json.dumps({"answer": "Ответ", "sources": [payload["messages"][0]["id"]]})
    with patch.object(ai_mod, "_ask", answer):
        memory = client.post(f"/api/ai/chats/{gid}/memory", json={"question": "Что решили?"}, headers=auth("bob"))
        assert memory.status_code == 200 and memory.json()["sources"][0]["id"]
    t = client.post(f"/api/ai/chats/{gid}/tasks", headers=auth("bob")).json()
    assert t["tasks"][0]["responsible"]["id"] == STATE["bob"]["id"]
    assert client.post("/api/ai/translate", json={"text": "Hello", "lang": "ru"}, headers=auth("bob")).json()["text"] == "Готово"
    assert client.post("/api/ai/translate", json={"text": "Hello", "lang": "xx"}, headers=auth("bob")).status_code == 400
    assert client.post(f"/api/ai/chats/{gid}/draft", json={"instruction": "вежливо"}, headers=auth("bob")).json()["text"] == "Готово"


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-q"]))


def test_round_location_contact_folders_mute(monkeypatch):
    _cool_down()
    gid = STATE["menu_group"]
    # Кружок: только видео
    vid = client.post("/api/files", files={"file": ("round.webm", b"\x1aE\xdf\xa3" + b"0" * 200, "video/webm")}, headers=auth("bob")).json()
    r = _send("bob", gid, file_id=vid["id"], media="round", text="подпись не нужна")
    assert r.status_code == 201, r.text
    assert r.json()["kind"] == "round" and r.json()["text"] is None
    txt = client.post("/api/files", files={"file": ("a.txt", b"hello", "text/plain")}, headers=auth("bob")).json()
    assert _send("bob", gid, file_id=txt["id"], media="round").status_code == 400
    # Геопозиция и контакт
    loc = _send("bob", gid, location={"lat": 55.751244, "lon": 37.618423, "title": "Офис"}).json()
    assert loc["kind"] == "location" and '"lat": 55.751244' in loc["text"]
    assert _send("bob", gid, location={"lat": 95, "lon": 0}).status_code == 422
    con = _send("bob", gid, contact_user_id=STATE["carol"]["id"]).json()
    assert con["kind"] == "contact" and con["contact"]["display_name"] == "Carol"
    assert _send("bob", gid, contact_user_id="nope").status_code == 404
    # Нельзя редактировать, при пересылке тип сохраняется
    assert client.patch(f"/api/messages/{loc['id']}", json={"text": "x"}, headers=auth("bob")).status_code == 400
    fwd = _send("bob", STATE["direct_bc"] if "direct_bc" in STATE else gid, forward_message_id=con["id"]).json()
    assert fwd["kind"] == "contact" and fwd["contact"]["id"] == STATE["carol"]["id"]
    chats = {c["id"]: c for c in client.get("/api/chats", headers=auth("alice")).json()}
    assert chats[gid]["last_message"]["text"].startswith("👤")

    # Спойлер не попадает в превью
    _send("bob", gid, text="ответ: ||42||")
    chats = {c["id"]: c for c in client.get("/api/chats", headers=auth("alice")).json()}
    assert "42" not in chats[gid]["last_message"]["text"]

    # «Не беспокоить» на час и «прочитать все»
    r = client.patch(f"/api/chats/{gid}/prefs", json={"mute_for": 3600}, headers=auth("alice")).json()
    assert r["is_muted"] is True and r["muted_until"]
    r = client.patch(f"/api/chats/{gid}/prefs", json={"mute_for": 0}, headers=auth("alice")).json()
    assert r["is_muted"] is False and r["muted_until"] is None
    assert chats[gid]["unread_count"] > 0
    assert client.post("/api/chats/read-all", json={"chat_ids": [gid]}, headers=auth("alice")).json()["updated"] == 1
    chats = {c["id"]: c for c in client.get("/api/chats", headers=auth("alice")).json()}
    assert chats[gid]["unread_count"] == 0

    # Свои папки
    r = client.post("/api/folders", json={"title": "Работа", "emoji": "💼", "chat_ids": [gid, "чужой"], "include": ["direct", "bad"]}, headers=auth("alice"))
    assert r.status_code == 201, r.text
    f = r.json()[0]
    assert f["chat_ids"] == [gid] and f["include"] == ["direct"]
    assert client.post("/api/folders", json={"title": "Пусто"}, headers=auth("alice")).status_code == 400
    assert client.put(f"/api/folders/{f['id']}", json={"title": "Чужая", "include": ["group"]}, headers=auth("bob")).status_code == 404
    r = client.put(f"/api/folders/{f['id']}", json={"title": "Проекты", "include": ["group"]}, headers=auth("alice")).json()
    assert r[0]["title"] == "Проекты" and r[0]["chat_ids"] == []
    assert client.delete(f"/api/folders/{f['id']}", headers=auth("alice")).json() == []


def test_gif_providers(monkeypatch):
    from app import gifs, outbound

    klipy = {"result": True, "data": {"data": [
        {"id": 1, "title": "cat", "type": "gif", "file": {"sm": {"gif": {"url": "https://static.klipy.com/s.gif", "width": 200, "height": 150}}, "md": {"gif": {"url": "https://static.klipy.com/m.gif"}}}},
        {"id": 2, "type": "ad", "content": "x"},
    ], "current_page": 1, "has_next": True}}
    out = gifs.parse("klipy", klipy, 1)
    assert out == {"items": [{"id": "1", "title": "cat", "preview": "https://static.klipy.com/s.gif", "url": "https://static.klipy.com/m.gif", "w": 200, "h": 150}], "next": "2"}
    giphy = {"data": [{"id": "ab", "title": "dog", "images": {"fixed_width": {"url": "https://media1.giphy.com/a/200w.gif", "width": "200", "height": "120"}, "downsized_medium": {"url": "https://media1.giphy.com/a/giphy.gif"}}}],
             "pagination": {"offset": 0, "count": 1, "total_count": 10}}
    out = gifs.parse("giphy", giphy, 0)
    assert out["items"][0]["url"].endswith("giphy.gif") and out["items"][0]["h"] == 120 and out["next"] == "1"
    url, _ = gifs.build_url("klipy", "KEY/../x", "котик", "3", "anon")
    assert url.startswith("https://api.klipy.com/api/v1/KEY%2F..%2Fx/gifs/search?") and "page=3" in url
    assert gifs.build_url("giphy", "K", "", None, "anon")[0].startswith("https://api.giphy.com/v1/gifs/trending?")
    assert gifs.allowed_media("https://static.klipy.com/a.gif") and gifs.allowed_media("https://media2.giphy.com/a.gif")
    assert not gifs.allowed_media("https://evil.com/klipy.com.gif") and not gifs.allowed_media("http://static.klipy.com/a.gif")
    assert not gifs.allowed_media("https://notklipy.com/a.gif")

    # Включение админом и поиск через сервер
    r = client.patch("/api/admin/workspace", json={"gif_search_enabled": True, "gif_key": "secret-gif-key", "gif_provider": "giphy"}, headers=auth("alice"))
    assert r.status_code == 200 and r.json()["gif_provider"] == "giphy"
    seen = {}
    import json as _json
    monkeypatch.setattr(outbound, "request", lambda url, **kw: (seen.setdefault("url", url) and 200, _json.dumps(giphy).encode(), {}))
    res = client.get("/api/gifs/search?q=dog", headers=auth("bob")).json()
    assert res["provider"] == "GIPHY" and res["items"][0]["id"] == "ab"
    assert "api_key=secret-gif-key" in seen["url"] and "bob" not in seen["url"].lower()
    assert client.post("/api/gifs/import", json={"url": "https://evil.com/a.gif"}, headers=auth("bob")).status_code == 400
    assert client.patch("/api/admin/workspace", json={"gif_provider": "tenor"}, headers=auth("alice")).status_code == 422
    # Понятная ошибка каталога вместо «Сервис ответил 404»
    monkeypatch.setattr(outbound, "request", lambda url, **kw: (404, b'{"result":false,"errors":{"message":["The provided API key is invalid."]}}', {}))
    err = client.get("/api/gifs/search?q=dog", headers=auth("bob")).json()["detail"]
    assert "API key is invalid" in err and "Защите" in err

    # Klipy: по правилам каталога поиск идёт из браузера, GIF отправляется ссылкой на их CDN
    client.patch("/api/admin/workspace", json={"gif_provider": "klipy", "gif_key": "klipy-client-key"}, headers=auth("alice"))
    g = client.get("/api/gifs", headers=auth("bob")).json()
    assert g["provider"] == "klipy" and g["klipy"]["key"] == "klipy-client-key" and len(g["klipy"]["customer_id"]) == 24
    assert client.get("/api/gifs/search?q=dog", headers=auth("bob")).status_code == 400
    gid = STATE["menu_group"]
    _cool_down()
    ok = _send("bob", gid, gif={"url": "https://static.klipy.com/ii/abc/1.gif", "preview": "https://static2.klipy.com/ii/abc/s.gif", "w": 220, "h": 160, "title": "cat", "slug": "cat-1"})
    assert ok.status_code == 201, ok.text
    assert ok.json()["kind"] == "gif" and '"slug": "cat-1"' in ok.json()["text"]
    for bad in ("http://static.klipy.com/a.gif", "https://evil.com/a.gif", "https://static.klipy.com.evil.com/a.gif", "https://x@static.klipy.com/a.gif"):
        assert _send("bob", gid, gif={"url": bad}).status_code == 400, bad
    chats = {c["id"]: c for c in client.get("/api/chats", headers=auth("alice")).json()}
    assert chats[gid]["last_message"]["text"] == "GIF"
    client.patch("/api/admin/workspace", json={"gif_search_enabled": False}, headers=auth("alice"))
    assert "klipy" not in client.get("/api/gifs", headers=auth("bob")).json()
    assert _send("bob", gid, gif={"url": "https://static.klipy.com/ii/abc/1.gif"}).status_code == 403


def test_client_id_dedupe_and_topics():
    gid = STATE["group"]
    body = {"text": "повтор после обрыва", "client_id": "dev-abc12345"}
    first = client.post(f"/api/chats/{gid}/messages", json=body, headers=auth("alice")).json()
    again = client.post(f"/api/chats/{gid}/messages", json=body, headers=auth("alice")).json()
    assert first["id"] == again["id"]
    msgs = client.get(f"/api/chats/{gid}/messages", headers=auth("alice")).json()["messages"]
    assert sum(1 for m in msgs if m["text"] == "повтор после обрыва") == 1

    # Темы: выключены — API отказывает; включает только админ группы.
    assert client.get(f"/api/chats/{gid}/topics", headers=auth("alice")).status_code == 400
    assert client.patch(f"/api/chats/{gid}", json={"topics_enabled": True}, headers=auth("carol")).status_code in (403, 404)
    chat = client.patch(f"/api/chats/{gid}", json={"topics_enabled": True}, headers=auth("alice")).json()
    assert chat["topics_enabled"] is True
    created = client.post(f"/api/chats/{gid}/topics", json={"title": "Релиз", "emoji": "🚀"}, headers=auth("bob"))
    assert created.status_code == 201, created.text
    tid = created.json()["id"]
    m = client.post(f"/api/chats/{gid}/messages", json={"text": "в теме", "topic_id": tid}, headers=auth("alice")).json()
    assert m["topic_id"] == tid
    # Ответ без явной темы попадает в тему исходного сообщения.
    r = client.post(f"/api/chats/{gid}/messages", json={"text": "ответ", "reply_to_id": m["id"]}, headers=auth("bob")).json()
    assert r["topic_id"] == tid
    only = client.get(f"/api/chats/{gid}/messages", params={"topic": tid}, headers=auth("alice")).json()["messages"]
    assert [x["text"] for x in only] == ["в теме", "ответ"]
    general = client.get(f"/api/chats/{gid}/messages", params={"topic": 0}, headers=auth("alice")).json()["messages"]
    assert all(x["topic_id"] is None for x in general)
    topics = client.get(f"/api/chats/{gid}/topics", headers=auth("alice")).json()["topics"]
    assert topics[0]["general"] and topics[1]["title"] == "Релиз" and topics[1]["count"] == 2 and topics[1]["unread"] == 1

    # Закрытая тема — пишут только админы; удаление переносит сообщения в «Общее».
    client.patch(f"/api/chats/{gid}/topics/{tid}", json={"closed": True}, headers=auth("alice"))
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "x", "topic_id": tid}, headers=auth("carol")).status_code in (403, 404)
    assert client.delete(f"/api/chats/{gid}/topics/{tid}", headers=auth("carol")).status_code in (403, 404)
    client.delete(f"/api/chats/{gid}/topics/{tid}", headers=auth("alice"))
    assert client.get(f"/api/chats/{gid}/messages", params={"topic": tid}, headers=auth("alice")).json()["messages"] == []
    client.patch(f"/api/chats/{gid}", json={"topics_enabled": False}, headers=auth("alice"))


def test_link_preview(monkeypatch):
    from app import linkpreview

    assert linkpreview.first_url("смотри https://example.com/page). и всё") == "https://example.com/page"
    assert linkpreview.first_url("код `https://x.test` без ссылки") is None
    html = '<html><head><meta property="og:title" content="Квартальный отчёт &amp; планы"><meta property="og:image" content="/img.png"><title>t</title></head><body>'
    pages = {"https://example.com/r": (301, b"", {"Location": "/page"}), "https://example.com/page": (200, html.encode(), {"Content-Type": "text/html; charset=utf-8"}), "https://example.com/img.png": (200, b"\x89PNG....", {"Content-Type": "image/png"})}
    monkeypatch.setattr(linkpreview.outbound, "request", lambda url, **kw: pages[url])
    page = linkpreview.fetch_page("http://example.com/r")
    assert page["url"] == "https://example.com/page" and page["title"] == "Квартальный отчёт & планы" and page["image"][0] == "image/png"

    monkeypatch.setenv("LINK_PREVIEWS_FETCH", "1")
    cid = STATE["direct"]
    m = client.post(f"/api/chats/{cid}/messages", json={"text": "отчёт тут: https://example.com/r"}, headers=auth("alice")).json()
    msgs = client.get(f"/api/chats/{cid}/messages", headers=auth("bob")).json()["messages"]
    card = next(x for x in msgs if x["id"] == m["id"])["link_preview"]
    assert card["title"] == "Квартальный отчёт & планы" and card["site"] == "example.com" and card["image"]
    assert client.get(card["image"]).status_code == 200
    # Конфиденциальное сообщение сервер не открывает.
    c = client.post(f"/api/chats/{cid}/messages", json={"text": "https://example.com/r", "is_confidential": True}, headers=auth("alice")).json()
    assert c["link_preview"] is None
    # Внутренние адреса запрещены.
    monkeypatch.undo()
    import pytest as _p

    with _p.raises(linkpreview.outbound.OutboundError):
        linkpreview.fetch_page("https://127.0.0.1/x")


def test_push_reply_and_quiet_hours(monkeypatch):
    from datetime import datetime, timezone

    from app import services, webpush
    from app.security import sign_reply_token

    private, _ = webpush.generate_vapid_keys()
    monkeypatch.setenv("VAPID_PRIVATE_KEY", private)
    webpush.vapid_private_key.cache_clear()
    sent = []
    monkeypatch.setattr(webpush, "send_one", lambda target, data, ttl=86400: sent.append(data) or 201)
    sub = {"endpoint": "https://push.example/bob-reply", "keys": {"p256dh": "B" * 87, "auth": "A" * 22}}
    client.post("/api/push/subscribe", json=sub, headers=auth("bob"))
    cid = STATE["direct"]
    msg = client.post(f"/api/chats/{cid}/messages", json={"text": "успеешь до вечера?"}, headers=auth("alice")).json()
    token = next(d for d in sent if d.get("message_id") == msg["id"])["reply"]

    r = client.post("/api/push/reply", json={"token": token, "text": "да, успею"})
    assert r.status_code == 201, r.text
    msgs = client.get(f"/api/chats/{cid}/messages", headers=auth("alice")).json()["messages"]
    assert msgs[-1]["text"] == "да, успею" and msgs[-1]["sender"]["id"] == STATE["bob"]["id"]
    assert client.post("/api/push/read", json={"token": token}).status_code == 200
    assert client.post("/api/push/reply", json={"token": token[:-3] + "xyz", "text": "взлом"}).status_code == 401
    # Чужой чат по ключу не открыть: ключ подписан на конкретный чат.
    assert client.post("/api/push/reply", json={"token": sign_reply_token(STATE["bob"]["id"], STATE["group"] + "x", 1), "text": "x"}).status_code == 404

    # Тихие часы: ночью обычное сообщение без push, срочное — с push.
    client.patch("/api/admin/workspace", json={"quiet_enabled": True, "quiet_start": "22:00", "quiet_end": "08:00", "quiet_tz": "UTC"}, headers=auth("alice"))
    assert client.patch("/api/admin/workspace", json={"quiet_tz": "Mars/Base"}, headers=auth("alice")).status_code == 400
    night = datetime(2026, 1, 5, 23, 30, tzinfo=timezone.utc)
    from app.database import SessionLocal as _S
    from app.models import Workspace as _W

    with _S() as db:
        assert services.quiet_now(db.get(_W, 1), night) is True
        assert services.quiet_now(db.get(_W, 1), datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc)) is False
    monkeypatch.setattr("app.notify.quiet_now", lambda ws: True)
    sent.clear()
    client.post(f"/api/chats/{cid}/messages", json={"text": "ночью"}, headers=auth("alice"))
    assert not [d for d in sent if d.get("body") == "ночью"]
    client.post(f"/api/chats/{cid}/messages", json={"text": "горит", "urgent": True}, headers=auth("alice"))
    assert [d for d in sent if d.get("body") == "горит"]
    client.patch("/api/admin/workspace", json={"quiet_enabled": False}, headers=auth("alice"))
    client.post("/api/push/unsubscribe", json={"endpoint": sub["endpoint"]}, headers=auth("bob"))
    webpush.vapid_private_key.cache_clear()


def test_password_reset_by_email(monkeypatch):
    from app import mailer

    sent = []
    monkeypatch.setattr(mailer, "send", lambda cfg, to, subject, text, html, company="": sent.append({"to": to, "subject": subject, "text": text, "html": html}))
    # Почта не настроена — ответ тот же, писем нет, страница входа знает, что нужен администратор.
    r = client.post("/api/auth/forgot", json={"email": "carol@corp.test"})
    assert r.status_code == 200 and r.json() == {"ok": True, "email_enabled": False} and not sent
    assert client.get("/api/workspace/public").json()["password_reset_email"] is False

    # Администратор настраивает SMTP; пароль почты не возвращается.
    ws = client.patch(
        "/api/admin/workspace",
        json={"smtp_host": "smtp.example.com", "smtp_port": 465, "smtp_user": "noreply@corp.test", "smtp_password": "app-password-123", "smtp_from": "noreply@corp.test", "app_url": "https://chat.corp.test/"},
        headers=auth("alice"),
    ).json()
    assert ws["mail"]["password_set"] is True and ws["mail"]["app_url"] == "https://chat.corp.test" and "app-password" not in str(ws)
    assert client.patch("/api/admin/workspace", json={"app_url": "javascript:alert(1)"}, headers=auth("alice")).status_code == 400
    assert client.get("/api/workspace/public").json()["password_reset_email"] is True

    # Неизвестный адрес — тот же ответ, без письма.
    assert client.post("/api/auth/forgot", json={"email": "nobody@corp.test"}).json() == {"ok": True, "email_enabled": True}
    assert not sent
    r = client.post("/api/auth/forgot", json={"email": "Carol@Corp.test"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 200 and len(sent) == 1 and sent[0]["to"] == "carol@corp.test"
    import re

    link = re.search(r"https://\S+", sent[0]["text"]).group(0)
    assert link.startswith("https://chat.corp.test/reset?token=")  # домен из настроек, не из Origin
    token = link.split("token=")[1]
    check = client.get("/api/auth/reset/check", params={"token": token}).json()
    assert check["display_name"] == "Carol" and "•" in check["email"]

    from app.models import AuditLog

    with SessionLocal() as db:  # прошлые тесты набрали ошибок входа с адреса testclient
        db.query(AuditLog).filter(AuditLog.action.in_(["auth.failed", "auth.locked"])).delete()
        db.commit()
    old_token = STATE["carol"]["token"]  # carol заблокирована прошлым тестом перебора — сброс пароля снимет и это
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 200
    assert client.post("/api/auth/reset", json={"token": token, "password": "short"}).status_code == 422
    r = client.post("/api/auth/reset", json={"token": token, "password": "brand-new-pass-77"})
    assert r.status_code == 200, r.text
    # Ссылка одноразовая, старый пароль и старые сеансы больше не работают.
    assert client.post("/api/auth/reset", json={"token": token, "password": "another-pass-88"}).status_code == 400
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401
    assert client.post("/api/auth/login", json={"login": "carol", "password": "supersecret1"}).status_code == 401
    new = client.post("/api/auth/login", json={"login": "carol", "password": "brand-new-pass-77"})
    assert new.status_code == 200
    STATE["carol"]["token"] = new.json()["access_token"]
    assert any("Пароль изменён" in m["subject"] for m in sent)

    # Не больше 3 писем в час одному сотруднику.
    sent.clear()
    for _ in range(5):
        client.post("/api/auth/forgot", json={"email": "carol@corp.test"})
    assert len(sent) == 2  # одно письмо в этот час уже было — лимит 3 в час

    # Запасной путь: ссылку выдаёт администратор; сотрудник себе — нет.
    link = client.post(f"/api/admin/users/{STATE['carol']['id']}/reset-link", headers=auth("alice")).json()
    assert link["link"].startswith("https://chat.corp.test/reset?token=")
    assert client.post(f"/api/admin/users/{STATE['alice']['id']}/reset-link", headers=auth("carol")).status_code == 403
    assert client.post("/api/auth/reset", json={"token": link["path"].split("token=")[1], "password": "supersecret1"}).status_code == 200
    STATE["carol"]["token"] = client.post("/api/auth/login", json={"login": "carol", "password": "supersecret1"}).json()["access_token"]
    client.patch("/api/admin/workspace", json={"smtp_host": "", "smtp_password": "", "app_url": ""}, headers=auth("alice"))


def test_office_presence_and_kiosk():
    from datetime import datetime

    from app.models_work import TimePolicy
    from app.presence import distance_m, late_minutes, qr_now, qr_office

    # Чистые функции: расстояние, опоздание, QR живёт ~минуту.
    assert 1100 < distance_m(55.7558, 37.6173, 55.7658, 37.6173) < 1125
    pol = TimePolicy(work_start="09:00", grace_minutes=10)
    assert late_minutes(pol, datetime(2026, 12, 7, 9, 5)) is None  # понедельник, в пределах 10 минут
    assert late_minutes(pol, datetime(2026, 12, 7, 9, 25)) == 25
    assert late_minutes(pol, datetime(2026, 12, 6, 11, 0)) is None  # воскресенье

    # Пока офисов нет — проверка выключена, день начинается как раньше.
    assert client.get("/api/timeman/today", headers=auth("bob")).json()["check"]["active"] is False

    assert client.get("/api/timeman/settings", headers=auth("bob")).status_code == 403
    bad = client.post("/api/timeman/offices", json={"name": "X", "networks": "not-an-ip"}, headers=auth("alice"))
    assert bad.status_code == 422
    assert client.post("/api/timeman/offices", json={"name": "X", "networks": "10.0.0.0/8"}, headers=auth("alice")).status_code == 422
    r = client.post(
        "/api/timeman/offices",
        json={"name": "Главный", "address": "Тверская, 1", "lat": 55.7558, "lng": 37.6173, "radius_m": 150, "networks": "203.0.113.7\n198.51.100.0/24"},
        headers=auth("alice"),
    )
    assert r.status_code == 201, r.text
    office = r.json()
    assert office["networks"] == "203.0.113.7\n198.51.100.0/24"
    assert client.patch("/api/timeman/settings", json={"mode": "strict", "work_start": "09:00"}, headers=auth("alice")).json()["mode"] == "strict"

    info = client.get("/api/timeman/today", headers={**auth("bob"), "x-real-ip": "198.51.100.42"}).json()["check"]
    assert info["active"] and info["network"]["name"] == "Главный"

    # Дома: ни сети, ни геозоны — в строгом режиме нужна причина.
    far = {"lat": 55.80, "lng": 37.70, "accuracy": 20}
    home = {**auth("bob"), "x-real-ip": "192.0.2.10"}
    r = client.post("/api/timeman/start", json=far, headers=home)
    assert r.status_code == 428
    assert r.json()["detail"]["check"]["presence"] == "outside"
    assert "км" in r.json()["detail"]["check"]["problems"][0]
    chk = client.post("/api/timeman/check", json={"lat": 55.7562, "lng": 37.6175, "accuracy": 30}, headers=home).json()
    assert chk["presence"] == "office" and chk["method"] == "geo" and chk["distance_m"] < 100
    imprecise = client.post("/api/timeman/check", json={"lat": 55.7562, "lng": 37.6175, "accuracy": 5000}, headers=home).json()
    assert imprecise["presence"] == "outside"

    started = client.post("/api/timeman/start", json={**far, "reason": "Жду курьера дома"}, headers=home).json()
    assert started["presence"] == "outside" and started["review"] == "pending" and started["reason"] == "Жду курьера дома"

    # Пришёл в офис и отсканировал QR на входе — день подтверждён.
    kiosk = client.get(f"/api/kiosk/{office['kiosk_key']}").json()
    assert kiosk["office"]["name"] == "Главный" and 0 < kiosk["expires_in"] <= kiosk["period"]
    assert client.get("/api/kiosk/wrong-key-wrong-key").status_code == 404
    v = client.post("/api/timeman/verify", json={"qr": kiosk["code"]}, headers=home).json()
    assert v["presence"] == "office" and v["presence_method"] == "qr" and v["review"] is None and v["office"] == "Главный"
    assert client.post("/api/timeman/verify", json={"qr": f"{office['id']}.AAAAAAAA"}, headers=home).json()["check"]["presence"] == "outside"
    assert client.get(f"/api/kiosk/{office['kiosk_key']}").json()["recent"][0]["name"] == "Bob"

    # Старый QR (больше минуты назад) не принимается.
    import time as _t

    from app.models_work import Office

    with SessionLocal() as db:
        o = db.get(Office, office["id"])
        old, _ = qr_now(o, _t.time() - 120)
        assert qr_office(old, [o]) is None
        assert qr_office(qr_now(o)[0], [o]) is not None

    # Коллеги видят «в офисе», журнал дня — владельцу и админу, IP — только админу.
    team = client.get("/api/timeman/team", headers=auth("carol")).json()
    bob_row = next(m for m in team["members"] if m["user"]["id"] == STATE["bob"]["id"])
    assert bob_row["presence"] == "office" and bob_row["method"] is None
    day_id = started["id"]
    assert client.get(f"/api/timeman/days/{day_id}", headers=auth("carol")).status_code == 404
    mine = client.get(f"/api/timeman/days/{day_id}", headers=auth("bob")).json()
    assert [m["kind"] for m in mine["marks"]][:2] == ["start", "verify"] and "ip" not in mine["marks"][0]
    assert client.get(f"/api/timeman/days/{day_id}", headers=auth("alice")).json()["marks"][0]["ip"] == "192.0.2.10"

    # Завершение фиксирует, откуда ушёл; руководитель отклоняет день — время не в зачёт.
    fin = client.post("/api/timeman/finish", json={"report": "ok"}, headers={**auth("bob"), "x-real-ip": "203.0.113.7"}).json()
    assert fin["end_presence"] == "office"
    assert client.post(f"/api/timeman/days/{day_id}/review", json={"decision": "rejected"}, headers=auth("bob")).status_code == 403
    assert client.post(f"/api/timeman/days/{day_id}/review", json={"decision": "rejected"}, headers=auth("alice")).json()["review"] == "rejected"
    rep = client.get(f"/api/timeman/report?user_id={STATE['bob']['id']}", headers=auth("alice")).json()
    assert rep["total_seconds"] == 0 and rep["office_days"] == 1
    summ = client.get("/api/timeman/summary", headers=auth("alice")).json()
    assert summ["workdays"] >= 19 and any(r["user"]["id"] == STATE["bob"]["id"] and r["office_days"] == 1 for r in summ["rows"])
    assert client.get("/api/timeman/summary", headers=auth("bob")).status_code == 403

    # Мягкий режим: вне офиса достаточно подтвердить; удалёнка по графику подтверждается сама.
    client.patch("/api/timeman/settings", json={"mode": "soft"}, headers=auth("alice"))
    today = client.get("/api/timeman/today", headers=auth("alice")).json()
    if today["status"] in ("working", "paused"):
        client.post("/api/timeman/finish", json={}, headers=auth("alice"))
    d0 = datetime.now().date().isoformat()
    from datetime import date as _date
    from datetime import timedelta as _td

    client.post("/api/absences", json={"kind": "remote", "start_date": (_date.fromisoformat(d0) - _td(days=1)).isoformat(), "end_date": (_date.fromisoformat(d0) + _td(days=1)).isoformat()}, headers=auth("alice"))
    r = client.post("/api/timeman/start", json={}, headers={**auth("alice"), "x-real-ip": "192.0.2.99"})
    assert r.status_code == 200, r.text
    assert r.json()["presence"] == "remote"

    # Ротация киоска — старая ссылка больше не работает.
    rot = client.post(f"/api/timeman/offices/{office['id']}/rotate", headers=auth("alice")).json()
    assert client.get(f"/api/kiosk/{office['kiosk_key']}").status_code == 404
    assert client.get(f"/api/kiosk/{rot['kiosk_key']}").status_code == 200
    client.patch("/api/timeman/settings", json={"mode": "off"}, headers=auth("alice"))


def test_forgotten_day_auto_closes():
    from app.models_work import WorkDay

    with SessionLocal() as db:
        d = WorkDay(user_id=STATE["carol"]["id"], day="2020-01-01", started_at=utcnow() - timedelta(days=3))
        db.add(d)
        db.commit()
        day_id = d.id
    # Незакрытый старый день закрывается сам, а «сегодня» снова можно начать.
    state = client.get("/api/timeman/today", headers=auth("carol")).json()
    assert state["id"] != day_id
    with SessionLocal() as db:
        d = db.get(WorkDay, day_id)
        assert d.ended_at is not None and d.auto_closed
        assert (d.ended_at - d.started_at).total_seconds() == 9 * 3600
    fixed = client.patch(f"/api/timeman/days/{day_id}", json={"ended_at": (utcnow() - timedelta(days=3) + timedelta(hours=7)).isoformat()}, headers=auth("alice")).json()
    assert fixed["auto_closed"] is False


def test_company_stories():
    # Текстовая история, фото и правила.
    assert client.post("/api/stories", json={"kind": "text", "text": "  "}, headers=auth("bob")).status_code == 400
    assert client.post("/api/stories", json={"kind": "text", "text": "Привет", "hours": 5}, headers=auth("bob")).status_code == 400
    assert client.post("/api/stories", json={"kind": "text", "text": "Важно", "important": True}, headers=auth("bob")).status_code == 403
    t = client.post("/api/stories", json={"kind": "text", "text": "Сегодня релиз 🚀", "bg": "ocean"}, headers=auth("bob"))
    assert t.status_code == 201, t.text
    t = t.json()
    assert t["bg"] == "ocean" and t["mine"] and t["stats"]["views"] == 0
    txt = client.post("/api/files", files={"file": ("a.txt", b"hello", "text/plain")}, headers=auth("bob")).json()
    assert client.post("/api/stories", json={"kind": "photo", "file_id": txt["id"]}, headers=auth("bob")).status_code == 400
    img = client.post("/api/files", files={"file": ("office.jpg", b"\xff\xd8\xff fake jpeg", "image/jpeg")}, headers=auth("bob")).json()
    assert client.post("/api/stories", json={"kind": "photo", "file_id": img["id"]}, headers=auth("carol")).status_code == 400  # чужой файл
    ph = client.post("/api/stories", json={"kind": "photo", "file_id": img["id"], "text": "Новый офис", "hours": 6}, headers=auth("bob")).json()
    imp = client.post("/api/stories", json={"kind": "text", "text": "Всем собраться в 15:00", "important": True}, headers=auth("alice")).json()
    assert imp["important"] is True

    # Carol видит группы: важная история руководителя — первой, непросмотренные истории считаются.
    s = client.get("/api/stories", headers=auth("carol")).json()
    assert s["mine"] is None and s["unseen"] == 3
    assert [g["author"]["id"] for g in s["groups"]] == [STATE["alice"]["id"], STATE["bob"]["id"]]
    bob_group = s["groups"][1]
    assert [x["id"] for x in bob_group["stories"]] == [t["id"], ph["id"]] and "stats" not in bob_group["stories"][0]
    assert client.get("/api/feed/unread", headers=auth("carol")).json()["stories"] == 3
    # Файл истории доступен всем сотрудникам по своей подписи.
    assert client.get(bob_group["stories"][1]["file"]["url"]).status_code == 200

    # Просмотр и реакция.
    assert client.post(f"/api/stories/{t['id']}/view", headers=auth("carol")).json()["ok"]
    assert client.post(f"/api/stories/{t['id']}/view", headers=auth("carol")).status_code == 200  # повтор не дублирует
    assert client.post(f"/api/stories/{t['id']}/react", json={"emoji": "💩"}, headers=auth("carol")).status_code == 400
    r = client.post(f"/api/stories/{t['id']}/react", json={"emoji": "🔥"}, headers=auth("carol")).json()
    assert r["reaction"] == "🔥" and r["seen"]
    assert client.post(f"/api/stories/{t['id']}/react", json={"emoji": "🔥"}, headers=auth("bob")).status_code == 400  # на свою — нельзя
    client.post(f"/api/stories/{ph['id']}/react", json={"emoji": "❤️"}, headers=auth("alice"))
    s = client.get("/api/stories", headers=auth("carol")).json()
    assert s["unseen"] == 2 and s["groups"][1]["unseen"] == 1

    # Автор видит статистику и список посмотревших; другие — нет.
    mine = client.get("/api/stories", headers=auth("bob")).json()["mine"]
    assert mine["stories"][0]["stats"] == {"views": 1, "reactions": {"🔥": 1}}
    v = client.get(f"/api/stories/{t['id']}/viewers", headers=auth("bob")).json()
    assert v["views"] == 1 and v["items"][0]["user"]["id"] == STATE["carol"]["id"] and v["items"][0]["reaction"] == "🔥"
    assert client.get(f"/api/stories/{t['id']}/viewers", headers=auth("carol")).status_code == 403
    assert client.get(f"/api/stories/{t['id']}/viewers", headers=auth("alice")).status_code == 200  # администратор

    # Удаление: чужую нельзя, свою можно, файл удаляется вместе с историей.
    assert client.delete(f"/api/stories/{ph['id']}", headers=auth("carol")).status_code == 403
    assert client.delete(f"/api/stories/{ph['id']}", headers=auth("bob")).json()["ok"]
    from app.models import StoredFile

    with SessionLocal() as db:
        assert db.get(StoredFile, img["id"]) is None

    # Истёкшая история исчезает из ряда и не принимает реакции.
    from app.models_extra import Story

    with SessionLocal() as db:
        db.get(Story, t["id"]).expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
    s = client.get("/api/stories", headers=auth("carol")).json()
    assert [g["author"]["id"] for g in s["groups"]] == [STATE["alice"]["id"]]
    assert client.post(f"/api/stories/{t['id']}/react", json={"emoji": "👏"}, headers=auth("carol")).status_code == 404


def test_password_policy_and_new_login_alert():
    from app.security import password_problem

    assert password_problem("password123") and password_problem("12345678") and password_problem("aaaaaaaa")
    assert password_problem("dave-secret-1", "dave") and password_problem("1234567890")
    assert password_problem("Сирень-цветёт-в-мае") is None

    invite = client.get("/api/workspace", headers=auth("alice")).json()["invite_code"]
    weak = client.post("/api/auth/register", json={"username": "dave", "email": "dave@corp.test", "password": "qwerty123", "display_name": "Dave", "invite_code": invite})
    assert weak.status_code == 400 and "распространён" in weak.json()["detail"]
    r = client.post("/api/auth/register", json={"username": "dave", "email": "dave@corp.test", "password": "Сирень-цветёт-в-мае", "display_name": "Dave", "invite_code": invite})
    assert r.status_code == 201, r.text
    H = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.post("/api/auth/change-password", json={"current_password": "Сирень-цветёт-в-мае", "new_password": "dave-1234-xyz"}, headers=H).status_code == 400

    def saved_texts(headers):
        chats = client.get("/api/chats", headers=headers).json()
        chats = chats if isinstance(chats, list) else chats.get("items") or chats.get("chats")
        saved = next(c for c in chats if c.get("is_saved"))
        msgs = client.get(f"/api/chats/{saved['id']}/messages", headers=headers).json()
        msgs = msgs if isinstance(msgs, list) else msgs.get("items") or msgs.get("messages")
        return [m.get("text") or "" for m in msgs]

    # Тот же браузер и сеть — тишина.
    same = client.post("/api/auth/login", json={"login": "dave", "password": "Сирень-цветёт-в-мае"})
    assert same.status_code == 200
    assert not any("Новый вход" in t for t in saved_texts(H))

    # Новое устройство из другой сети — оповещение со ссылкой «Это не я».
    thief = client.post("/api/auth/login", json={"login": "dave", "password": "Сирень-цветёт-в-мае"}, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130", "X-Real-IP": "203.0.113.9"})
    assert thief.status_code == 200
    alerts = [t for t in saved_texts(H) if "Новый вход" in t]
    assert len(alerts) == 1 and "203.0.113.9" in alerts[0] and "Chrome, Windows" in alerts[0]
    token = alerts[0].split("/not-me?t=")[1].split()[0]
    TH = {"Authorization": f"Bearer {thief.json()['access_token']}"}
    assert client.get("/api/auth/me", headers=TH).status_code == 200

    assert client.post("/api/auth/not-me", json={"token": token[:-3] + "xyz"}).status_code == 400
    done = client.post("/api/auth/not-me", json={"token": token})
    assert done.status_code == 200 and done.json()["already"] is False
    assert client.get("/api/auth/me", headers=TH).status_code == 401  # сеанс злоумышленника закрыт сразу
    assert client.post("/api/auth/not-me", json={"token": token}).json()["already"] is True


def test_api_security_headers():
    r = client.get("/api/health")
    assert r.headers["x-frame-options"] == "DENY" and "max-age" in r.headers["strict-transport-security"]
    assert r.headers["content-security-policy"].startswith("default-src 'none'")


def test_vitals_collect_and_admin_summary():
    """Замеры скорости принимаются от любого сотрудника, сводка — только админу."""
    from app.models_extra import PerfSample  # noqa: F401  (таблица создана)

    anna = auth("bob")
    samples = [{"metric": "INP", "value": v, "device": "phone", "route": "/c", "target": "div.bubble"} for v in (80, 120, 450, 600)]
    samples += [{"metric": "MENU", "value": 90, "device": "phone", "route": "/c"}, {"metric": "BOGUS", "value": 1, "device": "phone"}]
    r = client.post("/api/metrics/vitals", json={"samples": samples}, headers=anna)
    assert r.status_code == 204
    # мусор отбрасывается, слишком большая пачка — нет
    assert client.post("/api/metrics/vitals", json={"samples": samples * 6}, headers=anna).status_code == 422
    assert client.get("/api/admin/vitals", headers=anna).status_code == 403
    owner = auth("alice")
    s = client.get("/api/admin/vitals", headers=owner).json()
    inp = next(m for m in s["metrics"] if m["metric"] == "INP" and m["device"] == "phone")
    assert inp["count"] >= 4 and inp["rating"] in ("needs", "poor")
    assert s["slow_targets"][0]["target"] == "div.bubble"
    assert not any(m["metric"] == "BOGUS" for m in s["metrics"])


def test_avatar_change_reaches_open_chats():
    """Новый аватар сразу виден в открытом чате у собеседников: sync просыпается и отдаёт свежие ссылки."""
    cid = STATE["direct"]
    first = client.get("/api/sync", params={"chat_id": cid, "since": "2000-01-01T00:00:00Z"}, headers=auth("alice")).json()
    bob_id = STATE["bob"]["user"]["id"] if "user" in STATE["bob"] else client.get("/api/auth/me", headers=auth("bob")).json()["user"]["id"]
    old = first["chat"]["avatars"].get(bob_id)
    png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="
    assert client.patch("/api/users/me", json={"avatar": png}, headers=auth("bob")).status_code == 200
    woke = client.get("/api/sync", params={"known": first["version"], "wait": 5, "chat_id": cid, "since": first["server_time"]}, headers=auth("alice")).json()
    assert woke["version"] != first["version"]  # long-poll разбужен сменой аватара
    fresh = woke["chat"]["avatars"][bob_id]
    assert fresh and fresh != old


def test_filtered_chat_search():
    from app.models import Chat, ChatMember, Reaction, StoredFile
    from app.security import encrypt_text

    alice, bob = STATE["alice"]["id"], STATE["bob"]["id"]
    now = utcnow()
    with SessionLocal() as db:
        group, news, secret, private = [Chat(type=t) for t in ("group", "channel", "secret", "direct")]
        db.add_all([group, news, secret, private])
        db.flush()
        for chat in (group, news, secret, private):
            db.add(ChatMember(chat_id=chat.id, user_id=alice))
        db.add(ChatMember(chat_id=group.id, user_id=bob))
        cid, channel, locked, direct = group.id, news.id, secret.id, private.id

        def add(text="Тест", chat_id=cid, sender=alice, **options):
            m = Message(chat_id=chat_id, sender_id=sender, text_enc=encrypt_text(text), **options)
            db.add(m)
            db.flush()
            return m.id

        old = add(created_at=now - timedelta(days=8))
        poll = add("Где встречаемся?", kind="poll", created_at=now)
        answer = add("В офисе", sender=bob, reply_to_id=poll, created_at=now + timedelta(seconds=1))
        add(reply_to_id=poll)
        check = add("План", kind="checklist")
        post = add("Новость", chat_id=channel)
        add("Секрет", chat_id=locked)
        for field in ({"is_confidential": True}, {"scheduled_at": now}, {"deleted_at": now},
                      {"expires_at": now}, {"kind": "system"}):
            add("Невидимое", **field)
        for mid, uid, emoji in ((old, alice, "👍"), (poll, bob, "❤️"),
                                (answer, bob, "👍"), (answer, alice, "❤️"), (post, alice, "👍")):
            db.add(Reaction(message_id=mid, user_id=uid, emoji=emoji))
        files = []
        for mime, name in [("image/png", "Экран.png"), ("audio/webm", "voice.webm")]:
            f = StoredFile(owner_id=alice, mime=mime, name=name, size=1, data=b"x")
            db.add(f)
            db.flush()
            files.append(add("", file_id=f.id))
        pages = [add(chat_id=direct) for _ in range(32)]
        db.commit()

    def find(chat_id=cid, actor="alice", **params):
        return client.post(f"/api/chats/{chat_id}/find", headers=auth(actor), json=params)

    def ids(**params):
        return [m["id"] for m in find(**params).json()["messages"]]

    assert client.post(f"/api/chats/{cid}/find", json={}).status_code == 401
    assert find(q="x" * 101).status_code == 422
    assert find(channel, actor="bob").status_code == 404
    assert find(locked).status_code == 403
    assert find(start="2026-04-03").status_code == 422
    assert find(start=now.isoformat(), end=now.isoformat()).status_code == 422
    assert find(direct, category="popular").status_code == 422
    assert ids(q="невидимое") == []
    assert ids(category="poll", q="ВСТРЕЧАЕМСЯ", start=now.isoformat(),
               end=(now + timedelta(seconds=1)).isoformat()) == [poll]
    assert ids(category="checklist") == [check]
    assert ids(sender_id=bob) == [answer]
    assert ids(category="replies") == [answer]
    assert ids(category="reacted") == [answer, old]
    assert ids(category="files") == files[::-1]
    assert ids(category="media", q="экран") == files[:1]
    assert ids(category="audio") == files[1:]
    assert ids(chat_id=channel, category="popular") == [post]
    top = find(category="popular").json()["messages"]
    assert [(m["id"], m["fans"]) for m in top] == [(answer, 2), (poll, 1)]
    page = find(direct).json()
    assert len(page["messages"]) == 30
    assert ids(chat_id=direct, before_id=page["before_id"]) == pages[1::-1]
    history = client.get(f"/api/chats/{direct}/messages", headers=auth("alice"),
                         params={"around_id": pages[3], "limit": 10}).json()
    assert history["has_newer"] and pages[3] in [m["id"] for m in history["messages"]]
    latest = client.get(f"/api/chats/{direct}/messages", headers=auth("alice"), params={"limit": 10}).json()
    assert not latest["has_newer"] and latest["messages"][-1]["id"] == pages[-1]


def test_personal_work_routines():
    rule = client.post("/api/work/routines", headers=auth("bob"), json={"title": "Еженедельная проверка", "interval_days": 7})
    assert rule.status_code == 201
    rid = rule.json()["id"]
    assert client.delete(f"/api/work/routines/{rid}", headers=auth("alice")).status_code == 404
    assert all(r["id"] != rid for r in client.get("/api/work/routines", headers=auth("alice")).json())
    assert client.post("/api/work/routines/sync", headers=auth("bob")).json()["created"] == 1
    assert client.post("/api/work/routines/sync", headers=auth("bob")).json()["created"] == 0
    assert any(t["title"] == "Еженедельная проверка" for t in client.get("/api/tasks", headers=auth("bob")).json())
    assert client.delete(f"/api/work/routines/{rid}", headers=auth("bob")).status_code == 204


def test_project_approval_creates_one_task():
    gid = _group("Project workflow", "bob")
    url = f"/api/projects/{gid}/flows"
    template = {"name": "Purchase", "action": "task", "approvers": [STATE["bob"]["id"]]}
    assert client.post(url + "/templates", json=template, headers=auth("bob")).status_code == 403
    assert client.get(url, headers=auth("carol")).status_code == 404
    res = client.post(url + "/templates", json=template, headers=auth("alice"))
    assert res.status_code == 201, res.text
    payload = {"template_id": res.json()["id"], "description": "Buy a monitor"}
    res = client.post(url + "/runs", json=payload, headers=auth("alice"))
    assert res.status_code == 201, res.text
    vote = url + f"/runs/{res.json()['id']}/decision"
    body = {"step": 0, "approve": True}
    assert client.post(vote, json=body, headers=auth("alice")).status_code == 403
    assert client.post(vote, json=body, headers=auth("bob")).json()["state"] == "approved"
    assert client.post(vote, json=body, headers=auth("bob")).status_code == 409
    run = client.get(url, headers=auth("alice")).json()["runs"][0]
    assert len(run["history"]) == 1 and run["message_id"]
    task = client.get(f"/api/tasks/{run['task_id']}", headers=auth("alice")).json()
    assert task["title"] == payload["description"]


def test_github_webhook_authentication_and_retries():
    import json
    from app.routers.bots import sign
    gid = _group("GitHub integration", "bob")
    result = client.post(f"/api/chats/{gid}/bots", json={"name": "GitHub"}, headers=auth("alice"))
    assert result.status_code == 201, result.text
    bot = result.json()
    path = bot["hook_path"] + "/github"
    raw = json.dumps({"action": "opened", "repository": {"full_name": "team/project"},
                      "pull_request": {"number": 7, "title": "Fix delivery", "html_url": "https://github.com/team/project/pull/7"}}).encode()
    headers = {"X-GitHub-Event": "pull_request", "X-GitHub-Delivery": "delivery-1", "Content-Type": "application/json"}
    assert client.post(path, content=raw, headers=headers).status_code == 403
    headers["X-Hub-Signature-256"] = sign(bot["secret"], raw)
    assert client.post(path, content=raw, headers={k: v for k, v in headers.items() if k != "X-GitHub-Delivery"}).status_code == 400
    invalid = b'{'
    assert client.post(path, content=invalid, headers={**headers, "X-Hub-Signature-256": sign(bot["secret"], invalid)}).status_code == 422
    oversized = b'x' * (1024 * 1024 + 1)
    assert client.post(path, content=oversized, headers=headers).status_code == 413
    first = client.post(path, content=raw, headers=headers)
    assert first.status_code == 200, first.text
    assert client.post(path, content=raw, headers=headers).json()["duplicate"] is True
    assert client.post(path, content=raw + b' ', headers=headers).status_code == 403
    messages = client.get(f"/api/chats/{gid}/messages", headers=auth("bob")).json()["messages"]
    assert sum(m.get("bot_name") == "GitHub" for m in messages) == 1
    assert any("Fix delivery" in (m.get("text") or "") for m in messages)
    assert client.patch(f"/api/bots/{bot['id']}", json={"active": False}, headers=auth("alice")).status_code == 200
    assert client.post(path, content=raw, headers=headers).status_code == 404
