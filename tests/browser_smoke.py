"""Exercise invitation, offline delivery and private search against an empty test workspace."""
import os
from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("TEST_ORIGIN", "http://127.0.0.1:4173")


def smoke(p):
    api = p.request.new_context(base_url=BASE)
    owner = api.post("/api/auth/register", data={
        "username": "qaowner", "display_name": "QA Owner", "email": "qaowner@example.com",
        "password": "test-password-123", "workspace_name": "Comfort QA",
    })
    assert owner.status == 201, owner.text()
    invite = owner.json()["workspace"]["invite_code"]
    headers = {"Authorization": "Bearer " + owner.json()["access_token"]}
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
    context = browser.new_context(base_url=BASE, service_workers="block")
    page = context.new_page()
    page.goto("/register?invite=" + invite)
    expect(page.get_by_placeholder("XXXXXXXXXX")).to_have_value(invite)
    page.locator("[autocomplete=name]").fill("QA Member")
    page.locator("[autocomplete=username]").fill("qamember")
    page.locator("[type=email]").fill("qamember@example.com")
    page.locator("[type=password]").fill("test-password-123")
    with page.expect_response(lambda r: r.url.endswith("/api/auth/register")) as registration:
        page.get_by_role("button", name="Создать учётную запись").click()
    member = registration.value.json()["user"]
    direct = api.post("/api/chats/direct", headers=headers, data={"user_id": member["id"]}).json()["id"]
    path = f"/api/chats/{direct}/messages"
    hidden = api.post(path, headers=headers, data={"text": "QA-hidden-token", "is_confidential": True})
    assert hidden.ok, hidden.text()
    page.goto("/c/" + direct)
    field = page.get_by_role("textbox", name="Текст сообщения")
    expect(field).to_be_visible()
    context.set_offline(True)
    field.fill("QA-visible-token")
    field.press("Enter")
    expect(page.get_by_text("ждёт сети", exact=True)).to_be_visible()
    context.set_offline(False)
    expect(page.get_by_text("ждёт сети", exact=True)).to_have_count(0, timeout=30000)
    history = api.get(path, headers=headers).json()["messages"]
    assert sum(m.get("text") == "QA-visible-token" for m in history) == 1
    page.goto("/")
    search = page.get_by_role("textbox", name="Поиск", exact=True)
    search.fill("QA-visible-token")
    expect(page.locator("mark").filter(has_text="QA-visible-token").first).to_be_visible()
    search.fill("QA-hidden-token")
    expect(page.get_by_text("Ничего не найдено", exact=True)).to_be_visible()
    browser.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        smoke(playwright)
