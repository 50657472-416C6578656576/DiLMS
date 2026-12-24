"""Exercise the actual UI in independent teacher, student, and outsider browser contexts."""

import os
from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:5173"


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def post(page, route, **payload):
    csrf = next(c["value"] for c in page.context.cookies() if c["name"] == "csrftoken")
    r = page.request.post(BASE + "/api/" + route + "/", headers={"X-CSRFToken": csrf}, data=payload)
    assert r.ok, (route, r.status, r.text()[:150])
    return r.json()


def signup(page, path, username, is_teacher=False):
    page.goto(BASE + path)
    if is_teacher:
        page.locator("[name=name]").fill("Teacher")
    page.locator("[name=username]").fill(username)
    page.locator("[name=password]").fill("browser-test-only!")
    button(page, "Создать студию" if is_teacher else "Создать аккаунт").click()
    page.wait_for_url("**/#today")
    expect(page.locator("header")).to_be_visible()


def run(browser):
    teacher = browser.new_page()
    assert not teacher.request.get(BASE + "/api/state/").json()["initialized"]
    signup(teacher, "/#setup/" + os.environ["SETUP_TOKEN"], "teacher", True)
    users = []
    for name in ("Anna", "Bob"):
        page = browser.new_page(viewport={"width": 390, "height": 850})
        state = post(teacher, "student", name=name, level="A2", notes="private", timezone="UTC")
        sid = next(s["id"] for s in state["students"] if s["name"] == name)
        invite = post(teacher, "invite", student=sid)
        signup(page, "/#invite/" + invite["token"], name)
        users.append((sid, page))
    (sid, pupil), (_, other) = users
    session = post(
        teacher,
        "lesson",
        date="2031-02-11",
        time="12:00",
        duration=60,
        student=sid,
        title="Work update",
        published=True,
    )["lessons"][0]
    lid = session["id"]
    assert other.request.get(BASE + f"/api/room/{lid}/").status == 404
    for page in [teacher, pupil]:
        page.goto(BASE + f"/#lesson/{lid}")
        expect(page.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
    button(teacher, "Добавить блок").click()
    teacher.locator("select[name=kind]").select_option("gap")
    teacher.locator("textarea[name=prompt]").fill("The app doesn't ___")
    teacher.locator("textarea[name=accepted]").fill("open")
    button(teacher, "Добавить блок").click()
    expect(button(teacher, "Открыть ученику")).to_be_visible()
    assert pupil.request.get(BASE + f"/api/room/{lid}/").json()["blocks"] == []
    button(teacher, "Открыть ученику").click()
    answer = pupil.get_by_label("Ваш ответ")
    answer.fill("opens")
    expect(teacher.get_by_text("opens", exact=True)).to_be_visible(timeout=5000)
    pupil.reload()
    expect(answer).to_have_value("opens")
    pupil.context.set_offline(True)
    expect(pupil.get_by_text("Нет связи", exact=True)).to_be_visible()
    pupil.context.set_offline(False)
    expect(pupil.get_by_text("Подключено", exact=True)).to_be_visible(timeout=10000)
    button(teacher, "Дать на дом").click()
    button(teacher, "Назначить").click()
    expect(teacher.get_by_text("Ответ ещё не отправлен", exact=True)).to_be_visible()
    pupil.reload()
    expect(answer).to_have_value("opens")
    button(pupil, "Проверить").click()
    expect(button(pupil, "Проверить ещё раз")).to_be_visible()
    answer.fill("open")
    button(pupil, "Проверить ещё раз").click()
    expect(pupil.get_by_text("Верно", exact=True).first).to_be_visible()
    expect(answer).to_be_disabled()
    item = teacher.request.get(BASE + f"/api/room/{lid}/").json()["blocks"][0]
    assert [a["correct"] for a in item["attempts"]] == [False, True]
    assert pupil.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
    print("Three roles, live answers, reload, reconnect, homework and retry passed")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        try:
            run(browser)
        finally:
            browser.close()
