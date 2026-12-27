"""Exercise the built UI on a synthetic origin. No DiLMS or OpenAI service is contacted."""

from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parent / "dist"
ORIGIN = "https://studio.example"
ID = "tunnel_eu01_" + "z" * 32
TEST_KEY = "sk-" + "test-only" * 4


def button(scope, name):
    return scope.get_by_role("button", name=name, exact=True)


def check_guide(page, role):
    page.goto(ORIGIN + "/?" + role + "#drafts")
    page.get_by_text("Подключить ChatGPT", exact=True).click()
    tunnel = page.get_by_role("region", name="Через туннель OpenAI", exact=True)
    direct = page.get_by_role("region", name="По IP или домену", exact=True)
    expect(direct.get_by_label("Адрес MCP", exact=True)).to_have_value(ORIGIN + "/mcp")
    expect(button(direct, "Расширенные настройки OAuth")).to_be_visible()
    expect(button(tunnel, "Расширенные настройки OAuth")).to_have_count(0)
    expect(tunnel.get_by_label("Адрес MCP", exact=True)).to_have_count(0)
    expect(button(direct, "Скопировать ID")).to_have_count(0)
    expect(page.get_by_label("Runtime API key")).to_have_count(0)
    expect(button(page, "Сменить ключ")).to_have_count(0)
    for name, status, value in [
        ("Основной", "На связи", "tunnel_" + "0" * 32),
        ("Резервный", "Выключен", ID),
    ]:
        row = tunnel.get_by_role("listitem", name=name, exact=True)
        expect(row.get_by_role("status")).to_have_text(status)
        expect(row.locator("code")).to_have_text(value)
        button(row, "Скопировать ID").click()
        expect(button(row, "Скопировано")).to_be_visible()
        assert page.evaluate("window.copied") == value
    button(direct, "Скопировать адрес").click()
    expect(button(direct, "Скопировано")).to_be_visible()
    assert page.evaluate("window.copied") == ORIGIN + "/mcp"
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    return tunnel


def check_tunnels(page):
    state = {
        "initialized": True,
        "admin_initialized": True,
        "studio": "DiLMS",
        "me": {"id": 1, "username": "support", "admin": True, "teacher": False, "timezone": "UTC"},
        "admin": {"database": True, "redis": "ok", "accounts": [], "students": 0, "lessons": 0},
        "students": [],
        "lessons": [],
        "plans": [],
        "tasks": [],
    }
    tunnels = [
        {
            "id": 1,
            "name": "Основной",
            "tunnel_id": "tunnel_" + "0" * 32,
            "enabled": True,
            "status": "offline",
            "last_seen": "2026-01-03T02:12:00Z",
        }
    ]
    available = False
    actions = []
    unexpected = []

    def serve(route):
        req = route.request
        url = urlsplit(req.url)
        if f"{url.scheme}://{url.netloc}" != ORIGIN:
            return route.abort()
        if url.path == "/api/state/":
            return route.fulfill(json=state)
        if url.path == "/api/drafts/":
            return route.fulfill(json={"drafts": []})
        if url.path == "/api/connections/":
            if not (state["me"]["teacher"] or state["me"]["admin"]):
                unexpected.append(url.path)
                return route.fulfill(status=403, json={"error": "Нет доступа"})
            return route.fulfill(
                json={
                    "connections": [],
                    "can_read_lessons": state["me"]["teacher"],
                    "tunnels": [
                        {field: row[field] for field in ("name", "tunnel_id", "status")}
                        for row in tunnels
                    ],
                }
            )
        if url.path == "/api/admin/tunnels/":
            if not state["me"]["admin"]:
                unexpected.append(url.path)
                return route.fulfill(status=403, json={"error": "Нет доступа"})
            if req.method == "POST":
                data = req.post_data_json
                actions.append(data)
                action = data["action"]
                if action == "create":
                    tunnels.append(
                        {
                            "id": 2,
                            "name": data["name"],
                            "tunnel_id": data["tunnel_id"],
                            "enabled": True,
                            "status": "pending",
                            "last_seen": None,
                        }
                    )
                elif action == "delete":
                    tunnels.pop()
                elif action == "rotate":
                    if data["api_key"] == TEST_KEY:
                        return route.fulfill(status=400, json={"error": "Проверьте новый ключ"})
                    tunnels[-1]["status"] = "pending"
                else:
                    tunnels[-1].update(
                        enabled=action == "enable",
                        status="pending" if action == "enable" else "disabled",
                    )
            return route.fulfill(json={"available": available, "tunnels": tunnels, "limit": 2})
        path = (DIST / (url.path.lstrip("/") or "index.html")).resolve()
        if path.is_relative_to(DIST) and path.is_file():
            return route.fulfill(path=path)
        return route.abort()

    page.route("**/*", serve)
    page.goto(ORIGIN)
    panel = page.get_by_role("region", name="Туннели OpenAI")
    expect(panel).to_contain_text("не настроен")
    expect(panel).to_contain_text("Нет связи")
    add = button(panel, "Добавить туннель")
    expect(add).to_have_count(0)
    expect(button(panel, "Сменить ключ")).to_have_count(0)
    expect(button(panel, "Выключить")).to_be_enabled()
    available = True
    tunnels[0]["status"] = "online"
    button(panel, "Обновить статус").click()
    add.click()
    dialog = page.get_by_role("dialog")
    key = dialog.get_by_label("Runtime API key")
    expect(key).to_have_attribute("type", "password")
    dialog.get_by_label("Название", exact=True).fill("Второй")
    tunnel_id = dialog.get_by_label("Tunnel ID", exact=True)
    tunnel_id.fill("https://example.test/mcp")
    key.fill(TEST_KEY)
    button(dialog, "Добавить").click()
    assert not actions and not tunnel_id.evaluate("e => e.validity.valid")
    tunnel_id.fill(ID)
    key.fill("sk-admin-" + "0" * 24)
    button(dialog, "Добавить").click()
    expect(dialog.get_by_role("alert")).to_contain_text("Административный ключ")
    expect(key).to_have_value("")
    assert not actions
    key.fill(TEST_KEY)
    button(dialog, "Добавить").click()
    row = panel.get_by_role("listitem", name="Второй")
    expect(row).to_contain_text("Ожидает подключения")
    expect(add).to_have_count(0)
    expect(panel.get_by_role("listitem", name="Основной")).to_contain_text("На связи")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button(row, "Выключить").click()
    button(row, "Включить").click()
    expect(button(row, "Выключить")).to_be_enabled()
    button(row, "Сменить ключ").click()
    expect(key).to_have_value("")
    key.fill(TEST_KEY)
    button(dialog, "Сохранить новый ключ").click()
    expect(dialog.get_by_role("alert")).to_be_visible()
    expect(key).to_have_value("")
    key.fill(TEST_KEY + "2")
    button(dialog, "Сохранить новый ключ").click()
    expect(dialog).to_have_count(0)
    assert TEST_KEY not in page.content()
    assert TEST_KEY not in page.evaluate("JSON.stringify([localStorage, sessionStorage])")
    button(row, "Удалить").click()
    expect(dialog).to_contain_text("OpenAI Platform останутся")
    button(dialog, "Отмена").click()
    button(row, "Удалить").click()
    button(dialog, "Удалить из DiLMS").click()
    expect(row).to_have_count(0)
    expect(add).to_be_enabled()
    expect(panel.get_by_role("listitem", name="Основной")).to_be_visible()
    assert actions == [
        {"action": "create", "name": "Второй", "tunnel_id": ID, "api_key": TEST_KEY},
        {"action": "disable", "id": 2},
        {"action": "enable", "id": 2},
        {"action": "rotate", "id": 2, "api_key": TEST_KEY},
        {"action": "rotate", "id": 2, "api_key": TEST_KEY + "2"},
        {"action": "delete", "id": 2},
    ]

    # Capture clipboard writes in the test document only.
    page.add_init_script("""Object.defineProperty(navigator, "clipboard", {
        value: {writeText: async value => { window.copied = value; }}
    })""")
    tunnels.append({"name": "Резервный", "tunnel_id": ID, "status": "disabled"})
    check_guide(page, "admin")
    state["me"].update(id=2, admin=False, teacher=True, name="Преподаватель")
    state.pop("admin")
    guide = check_guide(page, "teacher")
    expect(panel).to_have_count(0)
    tunnels.clear()
    button(guide, "Обновить статус").click()
    expect(guide).to_contain_text("В студии пока нет туннелей")
    expect(guide.get_by_role("listitem", name="Основной")).to_have_count(0)
    expect(button(guide, "Скопировать ID")).to_have_count(0)
    expect(guide).not_to_contain_text(ID)
    state["me"].update(id=3, teacher=False, name="Ученик")
    page.goto(ORIGIN + "/?student#drafts")
    expect(page.get_by_role("link", name="Словарь")).to_be_visible()
    expect(panel).to_have_count(0)
    expect(page.get_by_text("Подключить ChatGPT", exact=True)).to_have_count(0)
    assert not unexpected


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        try:
            check_tunnels(browser.new_page(viewport={"width": 320, "height": 780}))
        finally:
            browser.close()
