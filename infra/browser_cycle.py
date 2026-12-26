"""Exercise the actual UI in independent support, teacher and two student browser contexts."""

import io
import json
import os
import re
import subprocess
import sys
import wave
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from playwright.sync_api import expect, sync_playwright

BASE = "http://127.0.0.1:5173"
MEMBER_PASSWORD = "browser-test-only!"
SUPPORT_PASSWORD = "test-browser-support!"

# Observe even the first render after a reload. A reaction can end between Playwright calls.
WATCH_PANDA = """
window.pandaActions = {};
new MutationObserver(() => {
    const panda = document.querySelector('button.studio-panda[data-action]');
    if (panda) {
        const action = panda.dataset.action;
        window.pandaActions[action] = Math.max(
            window.pandaActions[action] ?? 0, panda.getAnimations({subtree: true}).length
        );
    }
}).observe(document, {subtree: true, childList: true, attributeFilter: ['data-action']});
"""


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def check_header_space(item):
    assert item.evaluate("""item => {
        const p = item.getBoundingClientRect();
        if (p.left < 0 || p.right > innerWidth || p.top < 0 || p.bottom > innerHeight) return false;
        return [...document.querySelectorAll("header a, header button")].every(control => {
            if (control === item) return true;
            const r = control.getBoundingClientRect();
            return r.right <= p.left || r.left >= p.right || r.bottom <= p.top || r.top >= p.bottom;
        });
    }"""), f"Clipped or overlapping mobile control: {item}"


def check_dropdown_spacing(field):
    expect(field).to_be_visible()
    assert field.evaluate("""field => {
        const style = getComputedStyle(field);
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.font = style.font;
        const label = ctx.measureText(field.selectedOptions[0].text).width;
        const room = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return style.backgroundImage !== "none" && parseFloat(style.paddingRight) >= 32 && room >= label;
    }"""), f"Insufficient space for dropdown label and arrow: {field}"


def check_panda(page, role):
    panda = button(page, "Панда")
    expect(panda).to_be_visible()
    expect(panda).to_have_attribute("data-role", role)
    if page.viewport_size["width"] < 560:
        check_header_space(panda)
        assert page.locator("nav a > span").evaluate_all("""labels => labels.every(label => {
            const text = label.getBoundingClientRect();
            const box = label.parentElement.getBoundingClientRect();
            return text.height < 24 && text.left >= box.left && text.right <= box.right;
        })"""), f"Wrapped or clipped navigation for {role}"


def check_messenger(settings, pupil):
    label = "Написать преподавателю"
    link = pupil.locator("header").get_by_role("link", name=label, exact=True)
    field = settings.get_by_role("textbox", name="Ссылка на мессенджер", exact=True)
    expect(field).to_have_value("")
    expect(link).to_have_count(0)
    for url in ("https://example.org/chat/english", ""):
        field.fill(url)
        with settings.expect_response(BASE + "/api/settings/") as response:
            button(settings, "Сохранить настройки").click()
        assert response.value.ok
        pupil.reload()
        expect(pupil.locator("header")).to_be_visible()
        expect(settings.locator("header").get_by_role("link", name=label, exact=True)).to_have_count(0)
        if url:
            expect(link).to_be_visible()
            expect(link).to_have_attribute("href", url)
            expect(link).to_have_attribute("target", "_blank")
            assert {"noopener", "noreferrer"} <= set((link.get_attribute("rel") or "").split())
            assert label not in link.inner_text()
            link.scroll_into_view_if_needed()
            check_header_space(link)
        else:
            expect(link).to_have_count(0)


def check_header_settings(teacher, pupil):
    settings = teacher.context.new_page()
    viewport = pupil.viewport_size
    try:
        settings.set_viewport_size({"width": 320, "height": 760})
        settings.goto(BASE + "/#settings")
        check_panda(settings, "teacher")
        pupil.set_viewport_size({"width": 320, "height": 760})
        check_messenger(settings, pupil)
        pupil.set_viewport_size(viewport)
        settings.set_viewport_size({"width": 390, "height": 850})
        check_panda(settings, "teacher")
        toggle = settings.get_by_label("Показывать панду в интерфейсе", exact=True)
        expect(toggle).to_be_checked()
        for enabled in (False, True):
            toggle.set_checked(enabled)
            button(settings, "Сохранить настройки").click()
            expect(button(settings, "Панда")).to_have_count(int(enabled))
            pupil.reload()
            expect(pupil.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
            expect(button(pupil, "Панда")).to_have_count(int(enabled))
    finally:
        settings.close()


def post(page, route, **payload):
    csrf = next(c["value"] for c in page.context.cookies() if c["name"] == "csrftoken")
    r = page.request.post(BASE + "/api/" + route + "/", headers={"X-CSRFToken": csrf}, data=payload)
    assert r.ok, (route, r.status, r.text()[:150])
    return r.json()


def signup(page, path, username, is_teacher=False):
    page.add_init_script(script=WATCH_PANDA)
    page.goto(BASE + path)
    if is_teacher:
        page.locator("[name=name]").fill("Лена")
    page.locator("[name=username]").fill(username)
    page.locator("[name=password]").fill(MEMBER_PASSWORD)
    button(page, "Создать студию" if is_teacher else "Создать аккаунт").click()
    page.wait_for_url("**/#today")
    expect(page.locator("header")).to_be_visible()


def check_password_change(page):
    me = page.request.get(BASE + "/api/state/").json()["me"]
    if not me["admin"]:
        page.goto(BASE + "/#settings")
    current = SUPPORT_PASSWORD if me["admin"] else MEMBER_PASSWORD
    new = current + "-updated"
    opener = button(page, "Сменить пароль")
    opener.click()
    dialog = page.get_by_role("dialog", name="Сменить пароль", exact=True)

    def submit(password, confirmation):
        dialog.locator("[name=current_password]").fill(password)
        dialog.locator("[name=new_password]").fill(new)
        dialog.locator("[name=confirm_password]").fill(confirmation)
        button(dialog, "Сохранить пароль").click()

    submit(current, new + "-typo")
    expect(dialog).to_contain_text("Новые пароли не совпадают")
    endpoint = BASE + "/api/change-password/"
    with page.expect_response(endpoint) as failed:
        submit(current + "-wrong", new)
    assert 400 <= failed.value.status < 500
    expect(dialog).to_contain_text("Неверный текущий пароль")
    assert dialog.evaluate("""dialog => {
        const bounds = dialog.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth && dialog.scrollWidth <= dialog.clientWidth;
    }""")
    with page.expect_response(endpoint) as saved:
        submit(current, new)
    assert saved.value.request.method == "POST" and saved.value.ok
    expect(page.get_by_text("Пароль изменён", exact=True)).to_be_visible()
    expect(dialog).to_be_hidden()
    page.reload()
    expect(opener).to_be_visible()
    assert page.request.get(BASE + "/api/state/").json()["me"]["id"] == me["id"]
    if not me["admin"]:
        page.goto(BASE + "/#today")


def check_login_slogan(browser, teacher):
    settings = teacher.context.new_page()
    guest = browser.new_page()
    field = settings.get_by_role("textbox", name="Слоган на странице входа", exact=True)

    def save(text):
        field.fill(text)
        with settings.expect_response(BASE + "/api/settings/") as response:
            button(settings, "Сохранить настройки").click()
        assert response.value.ok
        expect(field).to_have_value(text)

    try:
        settings.goto(BASE + "/#settings")
        original = field.input_value()
        assert original == "One lesson\nat a time."
        button(settings, "Предпросмотр").click()
        field.fill("Hello!")
        expect(settings.locator("#slogan-preview .ui-slogan")).to_have_text("Hello!")
        button(settings, "Вернуть исходный слоган").click()
        expect(field).to_have_value(original)
        try:
            for slogan in ("Говорим\nсмелее!", "Ш" * 80, ""):
                save(slogan)
                guest.goto(BASE)
                expect(guest.get_by_role("heading", name="Вход в кабинет")).to_be_visible()
                for width, selector in [
                    (1360, ".ui-entry-visual h1"),
                    (390, ".ui-entry-mobile .ui-slogan"),
                ]:
                    guest.set_viewport_size({"width": width, "height": 850})
                    heading = guest.locator(selector)
                    if slogan:
                        expect(heading).to_be_visible()
                        assert heading.inner_text() == slogan
                        assert heading.evaluate("e => e.scrollWidth <= e.clientWidth + 1")
                    else:
                        expect(heading).to_be_hidden()
        finally:
            save(original)
    finally:
        guest.close()
        settings.close()


def check_profile_fields(teacher, sid, student, other, admin):
    """Edit a new student's empty profile without changing the main tab's history."""
    private = {
        "Остановились на…": "Hotel check-in\nAsk for a late checkout",
        "Повторить": "Review polite questions",
        "Личные заметки": "Prefers short dialogues",
        "Профессия": "Designer\nIllustrator",
        "Интересы": "Short hikes",
        "Пожелания к занятиям": "Small groups",
    }
    goal = "Travel independently"
    mobile = teacher.context.new_page()

    def value(label):
        return button(mobile, f"Изменить поле «{label}»")

    def edit(label):
        value(label).click()
        return mobile.get_by_role("textbox", name=label, exact=True)

    try:
        mobile.goto(BASE + "/#students")
        mobile.set_viewport_size({"width": 320, "height": 850})
        for name, minutes, label in (("Anna", 330, "+5:30 ч"), ("Bob", -60, "−1 ч")):
            row = mobile.locator('a[href^="#student/"]').filter(has_text=name)
            badge = row.locator("[data-time-difference]")
            expect(badge).to_be_visible()
            expect(badge).to_have_attribute("data-time-difference", str(minutes))
            expect(badge).to_have_text(label)
        assert mobile.evaluate("document.documentElement.scrollWidth <= innerWidth")
        button(mobile, "Добавить ученика").click()
        for width in (320, 390):
            mobile.set_viewport_size({"width": width, "height": 850})
            check_dropdown_spacing(mobile.locator("select[name=level]"))
            check_dropdown_spacing(mobile.locator("select[name=timezone]"))
        mobile.keyboard.press("Escape")
        mobile.goto(BASE + f"/#student/{sid}")
        edit("Повторить").fill("Unsaved suggestion")
        button(mobile, "Отмена").click()
        fields = {**private, "Цель обучения": goal}
        for label, text in fields.items():
            field = edit(label)
            expect(field).to_have_value("")
            if "\n" in text:
                first, second = text.split("\n")
                field.fill(first)
                field.press("End")
                field.press("Enter")
                mobile.keyboard.insert_text(second)
                expect(field).to_have_value(text)
                assert mobile.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
                field.press("Control+Enter")
            else:
                field.fill(text)
                button(mobile, "Сохранить").click()
            expect(value(label)).to_contain_text(text)

        mobile.reload()
        for label, text in fields.items():
            expect(value(label)).to_contain_text(text)
        button(mobile, "Профиль").click()
        dialog = mobile.get_by_role("dialog", name="Профиль ученика")
        expect(dialog.locator("[name=profession]")).to_have_value(private["Профессия"])
        button(dialog, "Сохранить").click()
        expect(dialog).to_have_count(0)
        expect(value("Профессия")).to_contain_text(private["Профессия"])
        field = edit("Остановились на…")
        expect(field).to_have_value(private["Остановились на…"])
        field.fill("Discard this change")
        field.press("Escape")
        expect(value("Остановились на…")).to_contain_text(private["Остановились на…"])
        # A concurrent edit must not be overwritten or erase the open editor.
        original = private["Личные заметки"]
        draft = edit("Личные заметки")
        draft.fill(original + " with examples")
        post(teacher, "student-field", id=sid, field="notes", previous=original, value="Newer note")
        button(mobile, "Сохранить").click()
        expect(mobile.get_by_role("alert")).to_contain_text("Newer note")
        expect(draft).to_have_value(original + " with examples")
        button(mobile, "Продолжить с моим текстом").click()
        button(mobile, "Сохранить").click()
        expect(value("Личные заметки")).to_contain_text(original + " with examples")
    finally:
        mobile.close()

    for viewer in (student, other, admin):
        state = viewer.request.get(BASE + "/api/state/").json()
        assert state["me"]
        payload = json.dumps(state)
        if viewer is student:
            assert state["students"][0]["id"] == sid and state["students"][0]["goal"] == goal
        else:
            assert goal not in payload
        for text in private.values():
            assert all(line not in payload for line in text.splitlines())


def check_vocabulary(teacher, pupil, other, admin, sid, lid):
    term = "catch up"
    definition = "To reach the same level as someone who is ahead."
    corrected = "To do work that you did not have time to do earlier."
    first = "Let's catch up after work."
    second = "I need to catch up on my reading."
    button(teacher, "Словарь").click()
    dialog = teacher.get_by_role("dialog", name="Словарь")
    form = dialog.get_by_role("form", name="Новое слово")
    form.get_by_label("Слово или фраза").fill(term)
    form.get_by_label("Перевод").fill("наверстать")
    button(form, "Добавить слово").click()
    entry = dialog.get_by_role("article", name=term, exact=True)
    expect(entry).to_be_visible()
    expect(button(entry, "Добавить определение")).to_be_visible()
    expect(button(entry, "Добавить пример")).to_be_visible()
    for page, status in ((other, 404), (admin, 403)):
        assert page.request.get(BASE + f"/api/vocabulary/{sid}/").status == status

    button(pupil, "Словарь").click()
    mobile = pupil.get_by_role("dialog", name="Словарь")
    card = mobile.get_by_role("article", name=term, exact=True)
    button(card, "Добавить определение").click()
    card.get_by_role("textbox", name="Определение на английском", exact=True).fill(definition)
    button(card, "Сохранить определение").click()
    expect(card.get_by_text(definition, exact=True)).to_be_visible()
    expect(button(card, "Изменить определение")).to_be_visible()
    button(card, "Добавить пример").click()
    card.get_by_label("Пример 1", exact=True).fill(first)
    button(card, "Ещё пример").click()
    card.get_by_label("Пример 2", exact=True).fill(second)
    button(card, "Сохранить примеры").click()
    expect(card.get_by_text(second, exact=True)).to_be_visible()
    button(dialog, "Обновить словарь").click()
    expect(entry.get_by_text(first, exact=True)).to_be_visible()
    expect(entry.get_by_text(definition, exact=True)).to_be_visible()
    expect(button(entry, "Изменить примеры")).to_be_visible()
    expect(button(entry, "В архив")).to_be_visible()
    button(entry, "Изменить определение").click()
    field = entry.get_by_role("textbox", name="Определение на английском", exact=True)
    expect(field).to_have_value(definition)
    field.fill(corrected)
    button(entry, "Сохранить определение").click()
    expect(entry.get_by_text(corrected, exact=True)).to_be_visible()
    button(entry, "Изменить примеры").click()
    revised = "Let's catch up after the meeting."
    entry.get_by_role("textbox", name="Пример 1", exact=True).fill(revised)
    button(entry, "Сохранить примеры").click()
    expect(entry.get_by_text(revised, exact=True)).to_be_visible()
    button(mobile, "Обновить словарь").click()
    expect(card.get_by_text(corrected, exact=True)).to_be_visible(timeout=10000)
    expect(card.get_by_text(revised, exact=True)).to_be_visible(timeout=10000)
    card.get_by_text("История примеров", exact=True).click()
    expect(card.get_by_text(first, exact=True)).to_be_visible()
    card.get_by_text("История примеров", exact=True).click()
    first = revised
    expect(card.get_by_text(second, exact=True).first).to_be_visible()

    question, answer = "Как перенести встречу?", "Could we reschedule?"
    button(mobile, "Как это сказать?").click()
    mobile.get_by_label("Фраза по-русски", exact=True).fill(question)
    button(mobile, "Спросить преподавателя").click()
    pending = mobile.get_by_role("listitem", name=question, exact=True)
    expect(pending).to_contain_text("English at work")
    button(dialog, "Обновить словарь").click()
    request = dialog.get_by_role("listitem", name=question, exact=True)
    expect(request).to_contain_text("English at work", timeout=10000)
    request.get_by_label("По-английски", exact=True).fill(answer)
    button(request, "Добавить в словарь").click()
    expect(dialog.get_by_role("article", name=answer, exact=True)).to_contain_text(question)
    expect(request).to_have_count(0)
    button(mobile, "Обновить словарь").click()
    expect(mobile.get_by_role("article", name=answer, exact=True)).to_contain_text(
        question, timeout=10000
    )
    expect(pending).to_have_count(0)
    button(dialog, "Закрыть").click()
    button(mobile, "Закрыть").click()

    pupil.get_by_role("link", name="Словарь", exact=True).click()
    expect(pupil.get_by_role("heading", name="Словарь", exact=True)).to_be_visible()
    pupil.reload()
    pupil.set_viewport_size({"width": 320, "height": 740})
    saved_card = pupil.get_by_role("article", name=term, exact=True)
    for text in (corrected, first, second):
        expect(saved_card.get_by_text(text, exact=True)).to_be_visible()
    expect(pupil.locator("[data-time-difference]")).to_have_count(0)
    check_panda(pupil, "student")
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    screenshot(pupil, "vocabulary")

    search = pupil.get_by_label("Поиск по словарю", exact=True)
    repeat = button(pupil, "Повторить слова")
    practice = button(pupil, "Свободная тренировка")
    deck = pupil.get_by_role("dialog", name="Тренировка слов", exact=True)
    endpoint = BASE + f"/api/vocabulary/{sid}/"

    def progress():
        words = pupil.request.get(endpoint).json()["entries"]
        word = next(word for word in words if word["term"] == answer)
        assert word["translation"] == question and word["lesson_id"] == lid
        return word["review"]

    def reveal(start):
        start.click()
        deck.get_by_label("Формат", exact=True).select_option("cards")
        button(deck, "Начать").click()
        expect(deck.get_by_text(question, exact=True)).to_be_visible()
        expect(deck).not_to_contain_text(answer)
        button(deck, "Показать ответ").click()
        expect(deck.get_by_text(answer, exact=True)).to_be_visible()
        assert deck.evaluate("el => el.scrollWidth <= el.clientWidth")

    search.fill("reschedule")
    reveal(repeat)
    with pupil.expect_response(endpoint + "train/") as saved:
        button(deck, "Вспомнил").click()
    assert saved.value.ok
    expect(deck.get_by_text("Тренировка завершена", exact=True)).to_be_visible()
    button(deck, "Закрыть").click()
    pupil.reload()
    search.fill("reschedule")
    expect(pupil.get_by_role("article", name=answer, exact=True)).to_contain_text(question)
    expect(repeat).to_have_count(0)
    scheduled = progress()
    assert scheduled["stage"] == 1 and not scheduled["due"]
    reveal(practice)
    button(deck, "Дальше").click()
    expect(deck.get_by_text("Расписание осталось прежним.", exact=True)).to_be_visible()
    button(deck, "Закрыть").click()
    expect(repeat).to_have_count(0)
    assert progress() == scheduled
    search.fill("reading")
    repeat.click()
    deck.get_by_label("Формат", exact=True).select_option("write")
    button(deck, "Начать").click()
    expect(deck).not_to_contain_text(term)
    deck.get_by_role("textbox", name="Ваш ответ").fill("CaTcH    up")
    assert deck.evaluate("el => el.scrollWidth <= el.clientWidth")
    screenshot(pupil, "write")
    with pupil.expect_response(endpoint + "train/") as saved:
        button(deck, "Проверить").click()
    assert saved.value.ok and saved.value.json()["correct"]
    expect(deck.get_by_text(corrected, exact=True)).to_be_visible()
    button(deck, "Дальше").click()
    expect(deck.get_by_text("Тренировка завершена", exact=True)).to_be_visible()
    button(deck, "Готово").click()
    button(pupil, "Статистика").click()
    report = pupil.get_by_role("dialog", name="Статистика слов")
    expect(report.get_by_text("100%", exact=True)).to_be_visible()
    button(report, "Закрыть").click()
    search.clear()
    pupil.set_viewport_size({"width": 390, "height": 850})
    button(pupil, "Новое слово").click()
    add = pupil.get_by_role("form", name="Новое слово")
    add.get_by_label("Слово или фраза").fill("deadline")
    add.get_by_label("Перевод", exact=True).fill("срок")
    add.get_by_label("Тема", exact=True).fill("Work")
    button(add, "Добавить варианты ответа").click()
    add.get_by_role("textbox", name="Другие верные ответы").fill("due date")
    button(add, "Добавить слово").click()
    own = pupil.get_by_role("article", name="deadline", exact=True)
    expect(own).to_be_visible()
    topic = pupil.get_by_label("Фильтр по теме")
    topic.select_option(label="Work")
    expect(saved_card).to_have_count(0)
    repeat.click()
    deck.get_by_label("Формат", exact=True).select_option("choice")
    button(deck, "Начать").click()
    expect(button(deck, "deadline")).to_be_visible()
    expect(button(deck, "due date")).to_have_count(0)
    screenshot(pupil, "choose")
    button(deck, "deadline").click()
    expect(deck.get_by_text("Верно", exact=True)).to_be_visible()
    button(deck, "Дальше").click()
    expect(deck.get_by_text("Закрепление", exact=True)).to_be_visible()
    deck.get_by_role("textbox", name="Ваш ответ").fill("due date")
    button(deck, "Проверить").click()
    expect(deck.get_by_text("Верно", exact=True)).to_be_visible()
    button(deck, "Дальше").click()
    button(deck, "Готово").click()
    topic.select_option("")
    stats = pupil.request.get(endpoint).json()["stats"]
    assert sum(row["produced"] for row in stats) == sum(row["recognized"] for row in stats) == 1
    pupil.get_by_label("Без примеров").check()
    expect(own).to_be_visible()
    expect(pupil.get_by_text(first, exact=True)).to_have_count(0)
    pupil.get_by_label("Без примеров").uncheck()
    pupil.get_by_label("Без определения").check()
    expect(own).to_be_visible()
    expect(saved_card).to_have_count(0)
    pupil.get_by_label("Без определения").uncheck()
    search.fill("do earlier")
    expect(saved_card).to_be_visible()
    expect(own).to_have_count(0)
    search.clear()
    pupil.get_by_label("Фильтр по уроку").select_option(str(lid))
    expect(own).to_have_count(0)
    expect(pupil.get_by_text(first, exact=True)).to_be_visible()
    profile = teacher.context.new_page()
    try:
        profile.goto(BASE + f"/#student/{sid}")
        profile.get_by_role("link", name="Словарь", exact=True).click()
        expect(profile.get_by_role("article", name="deadline")).to_be_visible()
        profile.get_by_label("Поиск по словарю").fill("reading")
        expect(profile.get_by_role("article", name="deadline")).to_have_count(0)
        expect(profile.get_by_text(second, exact=True)).to_be_visible()
        button(profile, "Предпросмотр тренировки").click()
        preview = profile.get_by_role("dialog", name="Тренировка слов")
        preview.get_by_label("Формат", exact=True).select_option("context")
        button(preview, "Начать").click()
        expect(preview).to_contain_text("Let's ___ after the meeting.")
        preview.get_by_role("textbox", name="Ваш ответ").fill("catch up")
        button(preview, "Проверить").click()
        expect(preview.get_by_text("Верно", exact=True)).to_be_visible()
        button(preview, "Закрыть").click()
        assert profile.request.get(endpoint).json()["stats"] == stats
        profile.goto(BASE + f"/#preview/{lid}")
        expect(profile.get_by_text("Предпросмотр ученика", exact=True)).to_be_visible()
        expect(profile.locator("[data-time-difference]")).to_have_count(0)
    finally:
        profile.close()
    pupil.goto(BASE + f"/#lesson/{lid}")
    expect(pupil.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)


def check_word_homework(teacher, pupil, sid, lid):
    profile = teacher.context.new_page()
    try:
        profile.set_viewport_size({"width": 320, "height": 740})
        profile.goto(BASE + f"/#vocabulary/{sid}")
        profile.get_by_label("Поиск по словарю").fill("reading")
        button(profile, "Составить задания").click()
        composer = profile.get_by_role("dialog", name="Задания из словаря")
        expect(composer).to_be_visible()
        composer.get_by_role("combobox", name="Урок", exact=True).select_option(str(lid))
        composer.get_by_label("Вид упражнения").select_option("definition")
        composer.get_by_label("Сдать до (необязательно)").fill("2031-02-14")
        button(composer, "Выбрать все").click()
        button(composer, "Проверить задания").click()
        expect(composer).to_contain_text("Ответ · catch up")
        assert composer.evaluate("el => el.scrollWidth <= el.clientWidth")
        screenshot(profile, "assign")
        button(composer, "Назначить на дом").click()
        expect(composer).to_contain_text("Добавлено заданий · 1")
        state = pupil.request.get(BASE + "/api/state/").json()
        added = [t for t in state["tasks"] if t["prompt"].startswith("Напишите слово по определению")]
        assert len(added) == 1 and added[0]["due"] == "2031-02-14" and "accepted" not in added[0]
    finally:
        profile.close()


def prepare_exercise(teacher):
    button(teacher, "Добавить блок").click()
    check_dropdown_spacing(teacher.locator("select[name=kind]"))
    teacher.get_by_text("Подготовить с ChatGPT", exact=True).click()
    teacher.get_by_label("Тема упражнения").fill("Present Simple")
    field = teacher.get_by_label("Ответ ChatGPT в формате JSON")
    draft = {"kind": "gap", "prompt": "The app doesn't ___ on my phone.", "accepted": ["open"]}
    field.fill(json.dumps({**draft, "visible": True}))
    button(teacher, "Заполнить редактор").click()
    expect(teacher.get_by_text("Упражнение содержит лишние поля.", exact=False)).to_be_visible()
    expect(teacher.locator("textarea[name=prompt]")).to_have_value("")
    field.fill(json.dumps(draft))
    button(teacher, "Заполнить редактор").click()
    expect(teacher.locator("select[name=kind]")).to_have_value("gap")
    expect(teacher.locator("textarea[name=accepted]")).to_have_value("open")
    expect(teacher.locator("input[name=visible]")).not_to_be_checked()
    teacher.locator("textarea[name=prompt]").fill(draft["prompt"] + " (open)")
    button(teacher, "Добавить блок").click()


# Chromium supplies synthetic media. The display picker is replaced with a second
# synthetic stream. No real camera, microphone, desktop or external site is used.
OBSERVE_MEDIA = """
window.testPeers = [];
window.testTracks = [];
window.RTCPeerConnection = class extends window.RTCPeerConnection {
  constructor(config) { super(config); window.testPeers.push(this); }
};
const devices = navigator.mediaDevices;
if (devices) {
  const capture = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async options => {
    const media = await capture(options);
    window.testTracks.push(...media.getTracks());
    return media;
  };
  devices.getDisplayMedia = async () => window.testShare = await devices.getUserMedia({video:true, audio:true});
}
"""

MEDIA_RECEIVED = """async () => {
    const pc=window.testPeers.at(-1);
    if(!pc || pc.connectionState!=='connected') return false;
    const stats=await pc.getStats();
    let video=0, audio=0, selected;
    stats.forEach(r=>{
        if(r.type==='inbound-rtp' && r.kind==='video') video+=r.framesDecoded||0;
        if(r.type==='inbound-rtp' && r.kind==='audio') audio+=r.packetsReceived||0;
        if(r.type==='transport' && r.selectedCandidatePairId) selected=stats.get(r.selectedCandidatePairId);
    });
    if(!selected || !video || !audio) return false;
    const route = stats.get(selected.localCandidateId)?.candidateType;
    if(pc.getConfiguration().iceTransportPolicy==='relay' && route!=='relay') return false;
    return {video,audio,route, protocol:stats.get(selected.localCandidateId)?.relayProtocol || "direct"};
}"""


def verify_received_media(page):
    # getStats() returns a promise. Check the resolved counters on each side.
    for _ in range(120):
        metrics = page.evaluate(MEDIA_RECEIVED)
        if metrics and metrics["video"] >= 3 and metrics["audio"] >= 5:
            if os.environ.get("DILMS_TEST_ICE") or os.getenv("RTC_RELAY_ONLY") == "1":
                assert metrics["route"] == "relay", metrics
            print("Received synthetic tracks", metrics)
            return
        page.wait_for_timeout(175)
    raise AssertionError(("No bidirectional audio/video", metrics))


def check_dictionary_retry(teacher, pupil, sid):
    # The answer reached the app, but the client did not receive confirmation.
    path = f"vocabulary/{sid}"
    endpoint = BASE + f"/api/{path}/"
    for term, translation in [
        ("wander", "бродить"),
        ("sprint", "бежать"),
        ("leap", "прыгать"),
        ("climb", "взбираться"),
    ]:
        post(teacher, path + "/add", term=term, translation=translation, examples=[])
    pupil.goto(BASE + "/#vocabulary")
    pupil.reload()
    pupil.get_by_label("Поиск по словарю", exact=True).fill("stroll")
    button(pupil, "Повторить слова").click()
    deck = pupil.get_by_role("dialog", name="Тренировка слов", exact=True)
    deck.get_by_label("Формат", exact=True).select_option("choice")
    button(deck, "Начать").click()
    expect(deck.locator(".train-question")).to_contain_text("прогуливаться")
    options = deck.locator(".train-two button")
    wrong = next(x for x in options.all_text_contents() if x != "stroll")
    entries = pupil.request.get(endpoint).json()["entries"]
    distractor = next(e for e in entries if e["term"] == wrong)
    sent = []

    def lose_response(route):
        response = route.fetch()
        assert response.ok
        sent.append(route.request.post_data_json)
        route.abort()

    pupil.route(endpoint + "train/", lose_response, times=1)
    button(deck, wrong).click()
    retry = button(deck, "Повторить отправку")
    expect(retry).to_be_visible()
    post(teacher, path + "/remove", id=distractor["id"], revision=distractor["revision"])
    with pupil.expect_response(endpoint):
        pupil.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(pupil.locator(f'[data-entry-id="{distractor["id"]}"]')).to_have_count(0)
    with pupil.expect_response(endpoint + "train/") as saved:
        retry.click()
    assert saved.value.ok and sent == [saved.value.request.post_data_json]
    expect(deck.get_by_text("Пока неверно", exact=True)).to_be_visible()
    expect(deck).not_to_contain_text(wrong)
    current = pupil.request.get(endpoint).json()["entries"]
    assert next(row for row in current if row["term"] == "stroll")["review"]["revision"] == 1
    button(deck, "Закрыть").click()

    # Two equal first examples still allow two distinct questions.
    lesson_id = next(row["lesson_id"] for row in current if row["term"] == "stroll")
    for term, examples in [
        ("fast", ["It is fast."]),
        ("quick", ["It is quick.", "A quick reply helps."]),
    ]:
        post(pupil, path + "/add", term=term, topic="Speed", examples=examples)
    pupil.reload()
    pupil.get_by_label("Поиск по словарю", exact=True).fill("Speed")
    button(pupil, "Повторить слова").click()
    deck.get_by_label("Формат", exact=True).select_option("context")
    button(deck, "Начать").click()
    expect(deck.get_by_role("progressbar")).to_have_attribute("max", "2")
    expected = {"It is ___.": ("fast", 0), "A ___ reply helps.": ("quick", 1)}
    for _ in range(2):
        clue = deck.locator(".train-question h3").inner_text()
        term, example = expected.pop(clue)
        deck.get_by_role("textbox", name="Ваш ответ").fill(term)
        with pupil.expect_response(endpoint + "train/") as saved:
            button(deck, "Проверить").click()
        assert saved.value.ok and saved.value.json()["correct"]
        assert saved.value.request.post_data_json["example"] == example
        button(deck, "Дальше").click()
    expect(deck.get_by_text("Тренировка завершена", exact=True)).to_be_visible()
    button(deck, "Готово").click()
    teacher.goto(BASE + f"/#vocabulary/{sid}")
    teacher.get_by_label("Поиск по словарю").fill("Speed")
    button(teacher, "Составить задания").click()
    composer = teacher.get_by_role("dialog", name="Задания из словаря")
    composer.get_by_role("combobox", name="Урок", exact=True).select_option(str(lesson_id))
    composer.get_by_label("Вид упражнения").select_option("context")
    button(composer, "Выбрать все").click()
    button(composer, "Проверить задания").click()
    expect(composer.locator(".voc-preview li")).to_have_count(2)
    expect(composer).to_contain_text("A ___ reply helps.")
    expect(composer).to_contain_text("It is ___.")
    button(composer, "Назначить на дом").click()
    expect(composer).to_contain_text("Добавлено заданий · 2")
    button(composer, "Закрыть").click()


def check_continuity(teacher, pupil, sid):
    """Private bookmarks, a five-minute session and correcting live homework."""
    state = post(
        teacher,
        "lesson",
        source_timezone="UTC",
        date="2031-09-04",
        time="12:30",
        student=sid,
        title="Morning routines",
        duration=45,
        published=True,
    )
    lid = state["created_id"]
    path = f"room/{lid}"
    mid = teacher.request.get(BASE + f"/api/{path}/").json()["material_id"]
    first = post(
        teacher,
        path + "/block",
        material_id=mid,
        kind="text",
        prompt="Before **breakfast** I go for a walk.",
        minutes=31,
        visible=True,
    )["blocks"][0]
    question = post(
        teacher,
        path + "/block",
        material_id=mid,
        kind="gap",
        prompt="We ___ to work daily.",
        accepted=["walk"],
        hint="On foot",
        minutes=8,
        visible=True,
    )["blocks"][-1]
    word = post(
        pupil,
        f"vocabulary/{sid}/add",
        lesson_id=lid,
        lesson_revision=0,
        term="stroll",
        translation="прогуливаться",
        examples=["We stroll before breakfast."],
        definition="To walk without hurrying.",
    )["entry"]
    for page in [teacher, pupil]:
        page.goto(BASE + f"/#lesson/{lid}")
        page.reload()
        expect(page.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
    button(teacher, "Изменить урок").click()
    dialog = teacher.get_by_role("dialog", name="Настройки занятия")
    dialog.locator("input[name=duration]").fill("30")
    expect(dialog).to_contain_text("превышение на 9 мин")
    extra = post(
        teacher,
        path + "/block",
        material_id=mid,
        kind="text",
        prompt="Teacher plan",
        minutes=6,
        visible=False,
    )["blocks"][-1]
    expect(dialog).to_contain_text("превышение на 15 мин", timeout=12000)
    expect(dialog.locator("input[name=duration]")).to_have_value("30")
    button(dialog, "Закрыть").click()
    post(teacher, path + "/delete", id=extra["id"], version=extra["version"])
    button(pupil, "Словарь").click()
    dictionary = pupil.get_by_role("dialog", name="Словарь")
    dictionary.get_by_role("button", name="К уроку · Morning routines").click()
    expect(dictionary).to_have_count(0)
    text = pupil.locator(f"#lesson-block-{first['id']}")
    button(text, "Выбрать фрагмент").click()
    pick = pupil.get_by_role("dialog", name="Фрагмент задания")
    button(pick, "Before").click()
    button(pick, "breakfast").click()
    expect(pick.get_by_label("Выбранный фрагмент")).to_have_value("Before breakfast")
    button(pick, "Сохранить фрагмент").click()
    expect(pick).to_have_count(0)
    with pupil.expect_response(f"**/api/bookmarks/{sid}/save/"):
        button(pupil.locator(f"#lesson-block-{question['id']}"), "На потом").click()
    pupil.goto(BASE + "/#vocabulary")
    card = pupil.get_by_role("article", name="stroll", exact=True)
    with pupil.expect_response(f"**/api/bookmarks/{sid}/save/"):
        button(card, "На потом").click()
    pupil.goto(BASE + "/#work")
    pupil.get_by_role("link", name="На потом", exact=True).click()
    bookmarks = pupil.locator(".bookmark-item")
    expect(bookmarks).to_have_count(3)
    teacher.goto(BASE + f"/#bookmarks/{sid}")
    empty = teacher.get_by_text("Пока нет закладок для обсуждения")
    expect(empty).to_be_visible()
    fragment = bookmarks.filter(has_text="Before breakfast")
    button(fragment, "Обсудить с преподавателем").click()
    expect(fragment).to_contain_text("Видно преподавателю")
    button(teacher, "Обновить закладки").click()
    shared = teacher.locator(".bookmark-item")
    expect(shared).to_have_count(1)
    expect(shared).to_contain_text("Before breakfast")
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    screenshot(pupil, "bookmarks")
    post(teacher, path + "/reveal", id=first["id"], visible=False)
    button(pupil, "Обновить закладки").click()
    unavailable = pupil.locator(".bookmark-unavailable")
    expect(unavailable).to_have_count(1)
    expect(unavailable).not_to_contain_text("Before breakfast")
    button(unavailable, "Отозвать доступ").click()
    expect(unavailable).to_have_count(0)
    post(teacher, path + "/reveal", id=first["id"], visible=True)
    button(pupil, "Обновить закладки").click()
    expect(fragment).to_contain_text("Только мне")
    button(teacher, "Обновить закладки").click()
    expect(empty).to_be_visible()
    fragment.get_by_role("link", name="К заданию").click()
    expect(text).to_be_focused()
    # An old deep link can point at an unpublished meeting after a topic swap.
    hidden = post(
        teacher,
        "lesson",
        source_timezone="UTC",
        date="2031-09-05",
        time="12:30",
        student=sid,
        title="Private topic",
        duration=45,
        published=False,
    )
    pupil.goto(BASE + f"/#lesson/{hidden['created_id']}/{first['id']}")
    pupil.locator(".classroom").get_by_role("link", name="На потом").click()
    expect(fragment).to_be_visible()
    pupil.get_by_role("link", name="К слову").click()
    expect(card).to_be_focused()
    expect(card.get_by_role("link", name="К уроку", exact=False)).to_have_attribute(
        "href", f"#lesson/{lid}"
    )
    button(card, "В архив").click()
    button(card, "Убрать в архив").click()
    expect(card).to_have_count(0)
    # The archive may load slower than the 4s in-lesson dictionary poll.
    pupil.goto(BASE + f"/#lesson/{lid}")
    button(pupil, "Словарь").click()
    pupil.evaluate("""() => {
        const fetch = window.fetch;
        window.fetch = async (...args) => {
            const response = await fetch(...args);
            if (response.url.endsWith('/archived/'))
                await new Promise(resolve => setTimeout(resolve, 5100));
            return response;
        };
        window.originalFetch = fetch;
    }""")
    button(dictionary, "Архив слов").click()
    expect(button(dictionary, "Восстановить")).to_be_visible(timeout=9000)
    pupil.evaluate("window.fetch = window.originalFetch")
    button(dictionary, "Восстановить").click()
    expect(card).to_contain_text("We stroll before breakfast.")
    dictionary.get_by_role("button", name="К уроку · Morning routines").click()
    expect(dictionary).to_have_count(0)
    assert pupil.request.get(BASE + f"/api/vocabulary/{sid}/").json()["entries"]
    pupil.goto(BASE + "/#work")
    pupil.reload()
    pupil.get_by_role("link", name="У меня пять минут · повторить слова").click()
    deck = pupil.get_by_role("dialog", name="Тренировка слов")
    expect(deck.get_by_role("progressbar")).to_be_visible()
    assert int(deck.get_by_role("progressbar").get_attribute("max")) in range(1, 6)
    button(deck, "Закрыть").click()
    config = {
        "explanation": "Use the base form.",
        "steps": [
            {"kind": "gap", "prompt": "I ___ here.", "accepted": ["live"]},
            {"kind": "gap", "prompt": "They ___ tea.", "accepted": ["drink"]},
        ],
    }
    original = question["id"]
    early = teacher.context.new_page()
    early.goto(BASE + f"/#lesson/{lid}")
    button(early.locator(f"#lesson-block-{original}"), "Редактировать блок").click()
    early.locator("textarea[name=prompt]").fill("My original draft")
    post(
        teacher,
        path + "/assign",
        id=original,
        version=question["version"],
        priority=True,
        adaptive=config,
        due="2031-09-10",
    )
    teacher.goto(BASE + f"/#lesson/{lid}")
    hw = BASE + f"/#homework/{original}"
    pupil.goto(hw)
    pupil.reload()
    field = pupil.get_by_label("Ваш ответ", exact=True)
    field.fill("walk")
    button(pupil, "Проверить").click()
    button(teacher, "Обратная связь").click()
    teacher.get_by_label("Комментарий к ответу").fill("Try it once more")
    button(teacher, "Вернуть на доработку").click()
    expect(field).to_be_editable()
    field.fill("walks")
    button(pupil, "Проверить").click()
    expect(pupil.get_by_text("Попробуйте ещё раз", exact=True)).to_be_visible()
    field.fill("walk")
    button(pupil, "Проверить ещё раз").click()
    expect(pupil.get_by_text("История ответов · 3")).to_be_visible()
    expect(pupil.get_by_role("group", name="Закрепление")).to_have_count(0)
    expect(teacher.get_by_text("История ответов · 3")).to_be_visible()
    attempt = teacher.request.get(BASE + f"/api/{path}/").json()["blocks"][-1]["attempts"][-1]
    month = (
        datetime.fromisoformat(attempt["created"])
        .astimezone(ZoneInfo("Atlantic/Cape_Verde"))
        .strftime("%Y-%m")
    )
    post(
        teacher,
        "progress/grade",
        student=sid,
        month=month,
        attempt=attempt["id"],
        score=85,
        is_test=True,
        revision=0,
    )
    peer = teacher.context.new_page()
    peer.goto(BASE + f"/#lesson/{lid}")
    button(peer, "Исправить задание").click()
    peer.locator("textarea[name=prompt]").fill("My unsaved version")
    button(teacher, "Исправить задание").click()
    teacher.locator("textarea[name=prompt]").fill("She ___ to work daily.")
    teacher.locator("textarea[name=accepted]").fill("walks")
    button(teacher, "Создать новую версию").click()
    history = pupil.locator(".cr-versions")
    expect(history).to_be_visible(timeout=12000)
    expect(
        peer.get_by_text("Задание изменилось, пока вы его редактировали.", exact=False)
    ).to_be_visible(timeout=12000)
    expect(peer.locator("textarea[name=prompt]")).to_have_value("My unsaved version")
    expect(button(peer, "Создать новую версию")).to_be_disabled()
    peer.close()
    expect(
        early.get_by_text("Задание изменилось, пока вы его редактировали.", exact=False)
    ).to_be_visible(timeout=12000)
    expect(early.locator("textarea[name=prompt]")).to_have_value("My original draft")
    expect(button(early, "Сохранить изменения")).to_be_disabled()
    early.close()
    pupil.reload()
    expect(history).to_be_visible()
    expect(field).to_have_value("")
    history.locator("summary").first.click()
    history.get_by_text("История ответов · 3").click()
    expect(history).to_contain_text("Try it once more")
    expect(history).to_contain_text("Оценка 85 из 100 · Тест")
    expect(history).to_contain_text("We ___ to work daily.")
    expect(history).to_contain_text("walks")
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    screenshot(pupil, "versions")
    field.fill("walks")
    button(pupil, "Проверить").click()
    expect(pupil.locator(".cr-pill").filter(has_text="Верно")).to_have_count(1)
    result = pupil.request.get(BASE + f"/api/{path}/").json()["blocks"][-1]
    assert result["id"] != original and result["priority"] and result["due"] == "2031-09-10"
    assert len(result["attempts"]) == 1 and len(result["history"][0]["attempts"]) == 3
    assert word["id"] in [
        r.get("entry_id") for r in pupil.request.get(BASE + f"/api/bookmarks/{sid}/").json()["bookmarks"]
    ]


def check_virtual_class(teacher, pupil, sid):
    state = post(
        teacher,
        "lesson",
        source_timezone="UTC",
        date="2031-07-04",
        time="08:30",
        student=sid,
        title="Weekend plans",
        duration=120,
        published=True,
    )
    lid = state["created_id"]
    route = f"/#lesson/{lid}"
    previous = pupil.url
    host = teacher.context.new_page()
    participants = [host, pupil]

    def panel(page):
        return page.get_by_role("region", name="Виртуальный класс")

    def svg(page):
        return page.locator('svg[aria-label="Общая доска"]')

    def send(page, text):
        page.get_by_label("Сообщение в чат").fill(text)
        button(page, "Отправить в чат").click()

    mid = teacher.request.get(BASE + f"/api/room/{lid}/").json()["material_id"]
    post(
        teacher, f"room/{lid}/block", material_id=mid, kind="voice", prompt="Private draft", visible=True
    )
    voice = pupil.locator(".cr-block").filter(has_text="Private draft")
    preview = button(voice, "Прослушать перед отправкой")

    try:
        for page in participants:
            page.add_init_script(script=OBSERVE_MEDIA)
            page.goto(BASE + route)
            page.reload()
            expect(page.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
        button(host, "Открыть класс").click()
        for page in participants:
            expect(button(page, "Войти в звонок")).to_be_visible(timeout=12000)
            assert page.evaluate("window.testTracks.length") == 0
            button(page, "Чат").click()
        send(host, "How was your weekend?")
        expect(pupil.get_by_role("log")).to_contain_text("How was your weekend?")
        send(pupil, "I went hiking.")
        expect(host.get_by_role("log")).to_contain_text("I went hiking.")
        button(
            host.get_by_role("listitem").filter(has_text="I went hiking."), "Удалить сообщение"
        ).click()
        button(host.get_by_role("dialog"), "Подтвердить").click()
        expect(pupil.get_by_role("log")).to_contain_text("Сообщение удалено")
        for page in participants:
            button(page, "Доска").click()
            expect(svg(page)).to_be_visible()
        svg(host).scroll_into_view_if_needed()
        box = svg(host).bounding_box()
        host.mouse.move(box["x"] + 45, box["y"] + 20)
        host.mouse.down()
        host.mouse.move(box["x"] + 155, box["y"] + 103, steps=9)
        host.mouse.up()
        expect(svg(pupil).locator("polyline[data-board-id]")).to_have_count(1)
        button(pupil, "Текст").click()
        svg(pupil).click(position={"x": 45, "y": 66})
        pupil.get_by_label("Текст на доске").fill("went hiking")
        button(pupil, "Добавить текст").click()
        expect(svg(host).locator("text[data-board-id]")).to_have_text("went hiking")
        host.reload()
        button(host, "Доска").click()
        expect(svg(host).locator("text[data-board-id]")).to_have_text("went hiking")
        button(pupil, "Отменить моё действие").click()
        expect(svg(host).locator("text[data-board-id]")).to_have_count(0)
        expect(svg(host).locator("polyline[data-board-id]")).to_have_count(1)
        # A permission prompt can remain open indefinitely. Cancel and enter without devices.
        pupil.evaluate("""() => {
            const d = navigator.mediaDevices;
            window.capture = d.getUserMedia;
            d.getUserMedia = o => new Promise(resolve => {
                window.late = () => resolve(window.capture(o));
            });
        }""")
        button(voice, "Записать ответ").click()
        pupil.wait_for_function("() => !!window.late")
        button(voice, "Отмена").click()
        pupil.evaluate("""() => {
            navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Denied","NotAllowedError"));
        }""")
        button(pupil, "Войти в звонок").click()
        expect(panel(pupil)).to_contain_text("Проверьте разрешения браузера")
        button(pupil, "Войти без камеры и микрофона").click()
        expect(pupil.get_by_test_id("call-status")).to_contain_text("Ждём", timeout=12000)
        pupil.evaluate("() => { navigator.mediaDevices.getUserMedia = window.capture; window.late() }")
        pupil.wait_for_function(
            "() => window.testTracks.length && window.testTracks.every(t=>t.readyState==='ended')"
        )
        button(pupil, "Выйти из звонка").click()
        button(voice, "Записать ответ").click()
        expect(button(voice, "Остановить запись")).to_be_enabled()
        pupil.wait_for_timeout(2250)
        button(voice, "Остановить запись").click()
        expect(preview).to_be_visible(timeout=12000)
        # Another tab may not enter a call while playing a private draft.
        second_tab = pupil.context.new_page()
        second_tab.goto(BASE + route)
        expect(button(second_tab, "Войти без камеры и микрофона")).to_be_visible()
        preview.click()
        button(second_tab, "Войти без камеры и микрофона").click()
        expect(panel(second_tab)).to_contain_text("Завершите запись, прослушивание")
        second_tab.close()
        pause = button(voice, "Приостановить прослушивание")
        if pause.is_visible():
            pause.click()
        for page in participants:
            assert page.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
            button(page, "Войти в звонок").click()
        for page in participants:
            expect(page.get_by_test_id("call-status")).to_contain_text("На связи", timeout=25000)
            verify_received_media(page)
            expect(page.get_by_test_id("call-remote")).to_be_visible()
            assert page.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
            assert page.evaluate(
                "async ()=>(await navigator.locks.query()).held.some(l=>l.name==='dilms-audio')"
            )
        preview.click()
        expect(voice.get_by_role("alert")).to_contain_text("Для приватности записи")
        button(voice, "Удалить запись").click()
        # Exercise quick controls when the full toolbar is above the viewport.
        pupil.set_viewport_size({"width": 390, "height": 520})
        pupil.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
        button(pupil, "Выключить микрофон в звонке").click(timeout=5000)
        expect(panel(host)).to_contain_text("микрофон выключен")
        button(pupil, "Включить микрофон в звонке").click()
        expect(panel(host)).to_contain_text("микрофон включён")
        button(pupil, "К звонку").click()
        expect(button(pupil, "Выключить микрофон")).to_be_in_viewport()
        pupil.set_viewport_size({"width": 390, "height": 850})
        button(pupil, "Выключить микрофон").click()
        expect(panel(host)).to_contain_text("микрофон выключен")
        button(pupil, "Включить микрофон").click()
        expect(panel(host)).to_contain_text("микрофон включён")
        button(host, "Выключить камеру").click()
        button(host, "Включить камеру").click()
        host.wait_for_function("""() => {
            window.testCamera = testPeers.at(-1).getSenders().find(s => s.track?.kind==='video')?.track;
            return window.testCamera?.readyState === 'live';
        }""")
        button(host, "Показать экран").click()
        expect(button(host, "Остановить показ")).to_be_visible(timeout=12000)
        expect(pupil.get_by_test_id("call-sound")).to_have_count(1)
        host.wait_for_function("""() => {
            const slots = testPeers.at(-1).getTransceivers();
            return slots[1].sender.track === testShare.getVideoTracks()[0] &&
                slots[2].sender.track === testShare.getAudioTracks()[0];
        }""")
        pupil.wait_for_function(
            """async () => {
            const slot = testPeers.at(-1).getTransceivers()[2];
            const stats = await slot.receiver.getStats();
            return [...stats.values()].some(s => s.type === 'inbound-rtp' && s.kind === 'audio' &&
                s.mid === slot.mid && s.packetsReceived > 5);
        }""",
            timeout=12000,
        )
        button(host, "Остановить показ").click()
        expect(pupil.get_by_test_id("call-sound")).to_have_count(0)
        host.wait_for_function("""() => {
            const slots = testPeers.at(-1).getTransceivers();
            return slots[1].sender.track === testCamera && !slots[2].sender.track &&
                testShare.getTracks().every(t => t.readyState === 'ended');
        }""")
        screenshot(pupil, "class")
        button(pupil, "Выйти из звонка").click()
        pupil.wait_for_function("() => window.testTracks.every(t=>t.readyState==='ended')")
        expect(host.get_by_test_id("call-status")).to_contain_text("Ждём", timeout=12000)
        button(pupil, "Войти в звонок").click()
        for page in participants:
            verify_received_media(page)
        pupil.context.set_offline(True)
        try:
            expect(panel(pupil)).to_contain_text("Нет связи с интернетом")
            pupil.wait_for_function("() => window.testTracks.every(t=>t.readyState==='ended')")
        finally:
            pupil.context.set_offline(False)
        expect(host.get_by_test_id("call-status")).to_contain_text("Ждём", timeout=15000)
        button(pupil, "Переподключиться").click()
        for page in participants:
            verify_received_media(page)
        button(host, "Закрыть класс").click()
        expect(host.get_by_role("dialog")).to_be_visible()
        button(host.get_by_role("dialog"), "Отмена").click()
        button(pupil, "Чат").click()
        pupil.get_by_label("Сообщение в чат").fill("Unsaved message")
        current = pupil.url
        pupil.get_by_role("link", name="Все уроки").click(no_wait_after=True)
        guard = pupil.get_by_role("dialog", name="Есть несохранённые изменения.", exact=False)
        expect(guard).to_be_visible()
        # Leave confirmation open beyond one server heartbeat deadline.
        pupil.wait_for_timeout(17000)
        button(guard, "Отмена").click()
        expect(pupil).to_have_url(current)
        expect(pupil.get_by_test_id("call-status")).to_contain_text("На связи")
        expect(pupil.get_by_label("Сообщение в чат")).to_have_value("Unsaved message")
        pupil.get_by_label("Сообщение в чат").fill("")
        button(pupil, "Доска").click()
        expect(host.get_by_test_id("call-status")).to_contain_text("На связи")
        button(host, "Закрыть класс").click()
        button(host.get_by_role("dialog"), "Подтвердить").click()
        for page in participants:
            expect(button(page, "Войти в звонок")).to_have_count(0)
            expect(panel(page)).to_contain_text("Только чтение")
            page.wait_for_function(
                "() => window.testTracks.every(t=>t.readyState==='ended') && window.testPeers.every(pc=>pc.connectionState==='closed')"
            )
            expect(svg(page).locator("polyline[data-board-id]")).to_have_count(1)
    finally:
        host.close()
        pupil.goto(previous)


def check_progress(teacher, pupil, other, admin, sid):
    state = post(
        teacher,
        "lesson",
        source_timezone="UTC",
        date="2031-05-09",
        time="10:00",
        duration=50,
        student=sid,
        title="Reading club",
        published=True,
    )
    route = f"room/{state['created_id']}"
    mid = teacher.request.get(BASE + f"/api/{route}/").json()["material_id"]
    for i, (skill, prompt, key) in enumerate(
        (
            ("Reading", "Who won the race?", "Sam"),
            ("Reading", "Who was second?", "Sue"),
            ("Train travel", "Buy a ___ for the train.", "ticket"),
        )
    ):
        b = post(
            teacher,
            route + "/block",
            material_id=mid,
            kind="gap",
            prompt=prompt,
            accepted=[key],
            skill=skill,
            visible=True,
            hint="At the station",
        )["blocks"][-1]
        post(pupil, route + "/save", id=b["id"], value=key, version=b["version"])
        sent = post(
            pupil, route + "/submit", id=b["id"], request_id=f"practice-{i}", version=b["version"] + 1
        )
        if i == 1:
            to_assess = sent["blocks"][-1]["attempts"][-1]
    month = (
        datetime.fromisoformat(to_assess["created"])
        .astimezone(ZoneInfo("Asia/Colombo"))
        .strftime("%Y-%m")
    )
    progress = f"/api/progress/{sid}/{month}/"
    for role in (other, admin):
        assert role.request.get(BASE + progress).status == 404
    page = teacher.context.new_page()
    learner = pupil
    previous_url = pupil.url
    try:
        page.set_viewport_size({"width": 390, "height": 850})
        page.goto(BASE + f"/#student/{sid}")
        page.get_by_role("link", name="Прогресс", exact=True).click()
        page.get_by_label("Навык для сравнения").select_option("Reading")
        expect(page.get_by_label("Первая работа", exact=True)).not_to_have_value(
            page.get_by_label("Вторая работа", exact=True).input_value()
        )
        page.get_by_label("Работа для оценки").select_option(str(to_assess["id"]))
        page.get_by_label("Оценка из 100").fill("85")
        expect(page.get_by_label("Работа для оценки")).to_be_disabled()
        button(page, "Отменить правку оценки").click()
        expect(page.get_by_label("Работа для оценки")).to_be_enabled()
        page.get_by_label("Оценка из 100").fill("85")
        page.get_by_label("Это тест").check()
        button(page, "Сохранить оценку").click()
        expect(page.get_by_text("Оценка сохранена", exact=False).first).to_be_visible()
        assert page.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
        report = page.get_by_role("region", name="Отчёт за месяц")
        report.get_by_label("Достижения").fill("Reads travel stories")
        # Crossing the month boundary while typing must not remount the editor.
        now = datetime.now(UTC)
        page.clock.set_fixed_time(now + timedelta(days=40))
        with page.expect_response(BASE + progress):
            page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(report.get_by_label("Достижения")).to_have_value("Reads travel stories")
        page.clock.set_fixed_time(now)
        report.get_by_label("Рекомендации").fill("Read aloud daily")
        report.get_by_label("Цели на следующий месяц").fill("One short book")
        button(report, "Сохранить черновик").click()
        expect(page.get_by_text("Черновик сохранён", exact=True)).to_be_visible()
        learner.goto(BASE + "/#today")
        learner.get_by_role("link", name="Мой прогресс").click()
        expect(learner.get_by_text("Отчёт за этот месяц пока не опубликован.")).to_be_visible()
        learner.get_by_label("Навык для сравнения").select_option("Reading")
        expect(learner.get_by_text("Тест · 85 из 100", exact=True).first).to_be_visible()
        button(report, "Предпросмотр").click()
        button(report, "Опубликовать отчёт").click()
        expect(page.get_by_text("Отчёт опубликован", exact=True)).to_be_visible()
        learner.goto(BASE + "/#work")
        learner.reload()
        button(learner, "Уведомления").click()
        learner.get_by_role("link", name=re.compile("Готов отчёт за месяц")).click()
        expect(learner.get_by_text("Reads travel stories")).to_be_visible()
        assert learner.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
        screenshot(learner, "progress")
        before = learner.request.get(BASE + progress).json()
        learner.goto(BASE + "/#work")
        learner.get_by_role("link", name="Практика", exact=True).click()
        learner.get_by_label("Навык для практики").select_option("Train travel")
        button(learner, "Начать практику").click()
        field = learner.get_by_label("Ответ для практики")
        field.fill("wrong")
        button(learner, "Проверить").click()
        expect(learner.get_by_text("Пока неверно")).to_be_visible()
        button(learner, "Показать итог").click()
        button(learner, "Повторить трудные").click()
        field.fill("ticket")
        button(learner, "Проверить").click()
        expect(learner.get_by_text("Верно!", exact=True)).to_be_visible()
        button(learner, "Показать итог").click()
        expect(learner.get_by_text("Верно 1 из 1", exact=False)).to_be_visible()
        assert learner.request.get(BASE + progress).json() == before
        learner.goto(BASE + f"/#progress/{sid}/{month}")
        learner.get_by_label("Навык для сравнения").select_option("Reading")
        expect(learner.get_by_text("Тест · 85 из 100", exact=True).first).to_be_visible()
        post(teacher, route + "/reveal", id=sent["blocks"][1]["id"], visible=False)
        with learner.expect_response(BASE + progress):
            learner.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(learner.get_by_text("Тест · 85 из 100", exact=True)).to_have_count(0)
        button(report, "Отозвать отчёт").click()
        expect(page.get_by_text("Отчёт отозван", exact=False)).to_be_visible()
        learner.reload()
        expect(learner.get_by_text("Отчёт за этот месяц пока не опубликован.")).to_be_visible()
        for boundary, action in [("2000-01", "Предыдущий месяц"), ("2100-12", "Следующий месяц")]:
            learner.goto(BASE + f"/#progress/{sid}/{boundary}")
            expect(button(learner, action)).to_be_disabled()
    finally:
        page.close()
        learner.goto(previous_url)


def check_teacher_desk(teacher, pupil, sid):
    profile = teacher.context.new_page()
    profile.set_viewport_size({"width": 390, "height": 850})
    try:
        profile.goto(BASE + f"/#student/{sid}/2031-04")
        button(profile, "Серия занятий").click()
        dialog = profile.get_by_role("dialog", name="Новая серия занятий")
        dialog.locator("input[name=title]").fill("Coffee break")
        dialog.locator("input[name=count]").fill("3")
        dialog.locator("input[name=date]").fill("2031-04-04")
        dialog.locator("input[name=time]").fill("11:30")
        dialog.locator("input[name=published]").check()
        button(dialog, "Проверить даты").click()
        button(dialog, "Создать серию").click()
        edits = button(profile, "Изменить занятие · Coffee break")
        expect(edits).to_have_count(3)
        edits.first.click()
        profile.get_by_text("Изменить это и следующие занятия", exact=True).click()
        profile.get_by_label("Новое начало", exact=True).fill("12:30")
        button(profile, "Проверить даты").click()
        expect(button(profile, "Применить к серии")).to_be_enabled()
        delayed = []
        profile.route("**/api/lesson/", lambda route: delayed.append(route), times=1)
        with profile.expect_request("**/api/lesson/"):
            button(profile, "Применить к серии").click()
        modal = profile.get_by_role("dialog")
        expect(modal.locator("form[inert]")).to_have_count(1)
        profile.keyboard.press("Escape")
        button(modal, "Закрыть").click()
        expect(modal).to_be_visible()
        delayed[0].continue_()
        expect(profile.get_by_role("dialog")).to_have_count(0)
        meetings = [
            row
            for row in pupil.request.get(BASE + "/api/state/").json()["lessons"]
            if row["title"] == "Coffee break"
        ]
        assert len(meetings) == 3 and all(
            "T12:30:" in m["start"] and "series" not in m for m in meetings
        )
        edits.first.click()
        profile.get_by_text("История переносов · 1", exact=True).click()
        expect(profile.get_by_role("dialog")).to_contain_text("Вместе с серией")
        button(profile.get_by_role("dialog"), "Закрыть").click()
        button(profile, "Настроить тариф").click()
        profile.get_by_label("Цена занятия", exact=True).fill("1200")
        button(profile, "Сохранить тариф").click()
        button(profile, "Внести оплату").click()
        profile.get_by_label("Количество занятий", exact=True).fill("2")
        profile.get_by_label("Полученная сумма, RUB", exact=True).fill("2300")
        button(profile, "Записать оплату").click()
        expect(profile.get_by_text("Остаток · 2", exact=False).first).to_be_visible()
        edits.first.click()
        profile.locator("select[name=status]").select_option("completed")
        button(profile.get_by_role("dialog"), "Сохранить").click()
        expect(profile.get_by_role("dialog")).to_have_count(0)
        profile.reload()
        expect(profile.get_by_text("Остаток · 1", exact=False).first).to_be_visible()
        expect(profile.get_by_text("Оплачено всего · 2")).to_be_visible()
        bell = button(profile, "Уведомления")
        check_header_space(bell)
        bell.click()
        alerts = profile.get_by_role("dialog", name="Уведомления")
        expect(alerts).to_contain_text("Пора пополнить баланс")
        assert alerts.evaluate("""panel => {
            const box = panel.getBoundingClientRect();
            const controls = panel.querySelectorAll(".notice-summary > *, .notice-row > *");
            return panel.matches(":modal") && box.left >= 12 && box.right <= innerWidth - 12 &&
                [...controls].every(item => {
                    const r = item.getBoundingClientRect();
                    return r.left >= box.left + 12 && r.right <= box.right - 12;
                });
        }""")
        profile.set_viewport_size({"width": 1280, "height": 800})
        expect(profile.locator(".notice-panel")).to_be_visible()
        assert alerts.evaluate("""panel => {
            const bell = document.querySelector(".notice-bell").getBoundingClientRect();
            const box = panel.getBoundingClientRect();
            return !document.querySelector(":modal") && getComputedStyle(document.body).overflowY !== "hidden" &&
                box.top >= bell.bottom && box.top <= bell.bottom + 16 &&
                box.left < bell.left && box.right >= bell.right && box.bottom <= innerHeight;
        }""")
        profile.keyboard.press("Escape")
        expect(alerts).to_have_count(0)
        expect(bell).to_be_focused()
        bell.click()
        profile.locator("main h1").first.click()
        expect(alerts).to_have_count(0)
        bell.click()
        button(alerts, "Прочитать все").click()
        expect(alerts).to_contain_text("Непрочитанные · 0")
        profile.set_viewport_size({"width": 390, "height": 850})
        expect(profile.locator("dialog:modal")).to_be_visible()
        button(alerts, "Закрыть").click()
        assert profile.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
        # The compensating entry stays in the ledger without a dead room link.
        button(profile, "Удалить занятие · Coffee break").first.click()
        button(profile.get_by_role("dialog"), "В корзину").click()
        ledger = profile.locator(".billing-entry")
        expect(ledger.get_by_text("Занятие в корзине", exact=True)).to_have_count(2)
        expect(ledger.get_by_role("link", name="К уроку")).to_have_count(0)
        expect(profile.get_by_text("Остаток · 2", exact=False).first).to_be_visible()
        profile.goto(BASE + "/#calendar")
        profile.locator(".lesson-trash summary").click()
        button(profile, "Восстановить занятие · Coffee break").click()
        button(profile.get_by_role("dialog"), "Восстановить").click()
        expect(profile.locator(".lesson-trash")).to_have_count(0)
        profile.goto(BASE + f"/#student/{sid}/2031-04")
        expect(ledger.get_by_role("link", name="К уроку")).to_have_count(3)
        expect(profile.get_by_text("Остаток · 1", exact=False).first).to_be_visible()
        profile.goto(BASE + "/#billing")
        expect(profile.get_by_text("RUB", exact=False).first).to_be_visible()
        assert profile.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
        screenshot(profile, "billing")
        assert "billing_reminders" not in pupil.request.get(BASE + "/api/state/").json()
    finally:
        profile.close()


def check_adaptive(teacher, pupil, sid):
    def meeting(day):
        title = f"Past tense practice {day}"
        state = post(
            teacher,
            "lesson",
            source_timezone="UTC",
            date=f"2031-02-{day}",
            time="12:30",
            duration=45,
            student=sid,
            title=title,
            link="",
            published=True,
        )
        return next(x["id"] for x in state["lessons"] if x["title"] == title)

    lid = meeting(19)
    repeat = meeting(20)
    route = f"room/{lid}"
    mid = teacher.request.get(BASE + f"/api/{route}/").json()["material_id"]
    post(
        teacher,
        route + "/block",
        material_id=mid,
        kind="gap",
        prompt="Last week he ___ chess.",
        accepted=["played"],
        visible=True,
    )
    teacher.goto(BASE + f"/#lesson/{lid}")
    button(teacher, "Дать на дом").click()
    teacher.get_by_label("Навык или тема").fill("Past Simple")
    teacher.get_by_label("Главное задание на пять минут").check()
    teacher.get_by_label("Закрепление после ошибки").check()
    teacher.get_by_label("Подсказка после первой ошибки").fill("When did it happen?")
    teacher.get_by_label("Объяснение после повторной ошибки").fill("Regular verbs take -ed.")
    teacher.get_by_label("Подготовить разминку на следующий урок").check()
    for title, question, key in [
        ("Пример 1", "Sam ___ a friend.", "called"),
        ("Пример 2", "Yesterday we ___ in the park.", "walked"),
        ("Разминка", "They ___ a film last night.", "watched"),
    ]:
        group = teacher.get_by_role("group", name=title, exact=True)
        group.get_by_label("Задание", exact=True).fill(question)
        group.get_by_label("Правильные ответы").fill(key)
    # Another teacher tab changes the main task without destroying this form.
    peer = post(
        teacher, route + "/block", material_id=mid, kind="open", prompt="Write a story.", visible=True
    )["blocks"][-1]
    post(teacher, route + "/assign", id=peer["id"], version=peer["version"], priority=True)
    button(teacher, "Учесть изменения").click()
    expect(teacher.get_by_label("Объяснение после повторной ошибки")).to_have_value(
        "Regular verbs take -ed."
    )
    button(teacher, "Назначить").click()
    root = teacher.locator(".cr-block").filter(has_text="Last week he")
    expect(button(root, "Снять приоритет")).to_be_visible()
    pupil.goto(BASE + "/#work")
    pupil.reload()
    pupil.get_by_role("link", name="У меня пять минут").click()
    expect(pupil.locator(".cr-block")).to_contain_text("Last week he")
    field = pupil.get_by_label("Ваш ответ", exact=True)
    field.fill("play")
    button(pupil, "Проверить").click()
    expect(pupil.locator(".cr-hint")).to_contain_text("When did it happen?")
    button(root, "Обратная связь").click()
    root.get_by_label("Комментарий к ответу").fill("Try a past tense")
    button(root, "Вернуть на доработку").click()
    expect(pupil.locator(".cr-block")).to_contain_text("Try a past tense")
    field.fill("plays")
    button(pupil, "Проверить ещё раз").click()
    expect(pupil.get_by_text("Regular verbs take -ed.", exact=False)).to_be_visible()
    expect(pupil.get_by_text("История ответов · 2", exact=True)).to_be_visible()
    field.fill("played")
    button(pupil, "Проверить ещё раз").click()
    extra = pupil.get_by_role("group", name="Закрепление", exact=True)
    expect(extra).to_contain_text("Пример 1 из 2")
    expect(extra.locator("input[name=attachments]")).to_have_count(0)
    expect(extra).not_to_contain_text("Yesterday we")
    extra.get_by_label("Ваш ответ", exact=True).fill("called")
    expect(extra.get_by_text("Сохранено", exact=True)).to_be_visible()
    pupil.reload()
    expect(extra.get_by_label("Ваш ответ", exact=True)).to_have_value("called")
    button(extra, "Проверить").click()
    expect(extra).to_contain_text("Пример 2 из 2")
    assert pupil.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
    screenshot(pupil, "reinforce")
    extra.get_by_label("Ваш ответ", exact=True).last.fill("walked")
    button(extra, "Проверить").click()
    expect(extra).to_contain_text("Закрепление завершено")
    expect(teacher.get_by_text("История ответов · 3", exact=True)).to_be_visible()
    teacher.get_by_text("История ответов · 3", exact=True).click()
    button(teacher, "Прокомментировать попытку").first.click()
    teacher.get_by_label("Комментарий к попытке").fill("Notice the time marker")
    button(teacher, "Сохранить комментарий").click()
    pupil.get_by_text("История ответов · 3", exact=True).click()
    expect(pupil.locator(".cr-history").first).to_contain_text("Try a past tense")
    expect(pupil.locator(".cr-history").nth(1)).to_contain_text("Notice the time marker")
    teacher.goto(BASE + f"/#lesson/{repeat}")
    button(teacher, "Проверить задание").click()
    button(teacher, "Добавить скрытый блок").click()
    expect(button(teacher, "Открыть ученику")).to_be_visible()
    assert not pupil.request.get(BASE + f"/api/room/{repeat}/").json()["blocks"]
    button(teacher, "Открыть ученику").click()
    expect(button(teacher, "Скрыть")).to_be_visible()
    pupil.goto(BASE + f"/#lesson/{repeat}")
    pupil.get_by_label("Ваш ответ", exact=True).fill("watched")
    button(pupil, "Проверить").click()
    expect(pupil.get_by_text("Верно", exact=True).first).to_be_visible()
    journal = teacher.request.get(BASE + f"/api/mistakes/{sid}/").json()["entries"]
    entry = next(i for i in journal if i["answer"] == "play" and i["skill"] == "Past Simple")
    assert entry["resolved"] and len(entry["steps"]) == 2 and len(entry["attempts"]) == 3
    # A revision in a second session must also preserve a comment on a follow-up example.
    teacher.goto(BASE + f"/#lesson/{lid}")
    example = teacher.get_by_role("group", name="История примера 1", exact=True)
    example.locator("summary").click()
    button(example, "Прокомментировать попытку").click()
    example.get_by_label("Комментарий к попытке").fill("Mind the ending")
    source = teacher.request.get(BASE + f"/api/{route}/").json()["blocks"][0]
    post(
        teacher,
        route + "/revise",
        id=source["id"],
        version=source["version"],
        previous_visible=source["visible"],
        kind="gap",
        prompt="Last week she ___ chess.",
        accepted=["played"],
        hint="When did it happen?",
    )
    expect(teacher.get_by_label("Несохранённый комментарий")).to_have_value("Mind the ending")
    button(teacher, "Закрыть предупреждение").click()


def check_builder(teacher, pupil, sid):
    """Use a separate lesson so other checks can still assert exact block counts."""
    title = "Practise word order"
    meeting = next(
        x
        for x in post(
            teacher,
            "lesson",
            source_timezone="UTC",
            date="2031-02-13",
            time="09:00",
            duration=45,
            student=sid,
            title=title,
            link="",
            published=True,
        )["lessons"]
        if x["title"] == title
    )
    lid = meeting["id"]
    for page in [teacher, pupil]:
        page.goto(BASE + f"/#lesson/{lid}")
        expect(page.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)

    def form(kind, prompt):
        button(teacher, "Добавить блок").click()
        teacher.locator("select[name=kind]").select_option(kind)
        teacher.locator("textarea[name=prompt]").fill(prompt)
        teacher.get_by_label("Минут на блок").fill("12")
        teacher.locator("input[name=visible]").check()

    def save():
        button(teacher, "Добавить блок").click()
        expect(teacher.locator("select[name=kind]")).to_have_count(0)

    form("text", "## A short story\n\n- Chapter one\n- Chapter two")
    teacher.locator("textarea[name=prompt]").select_text()
    button(teacher, "Полужирный").click()
    save()
    expect(pupil.locator(".cr-lesson-text h3 strong")).to_have_text("A short story")
    expect(pupil.locator(".cr-lesson-text li strong")).to_have_text(["Chapter one", "Chapter two"])
    form("order", "Arrange these words")
    teacher.locator("textarea[name=accepted]").fill("I\nknow\nthat\nthat\nworks.")
    save()
    order = pupil.locator(".cr-block").filter(has_text="Arrange these words")
    for item in ["know", "I", "that", "that", "works."]:
        button(order, item).first.click()
    swaps = order.locator(".cr-parts .cr-swap")
    expect(swaps.nth(2)).to_be_disabled()
    swaps.first.click()
    button(order, "Проверить").click()
    expect(order.get_by_text("Верно", exact=True).first).to_be_visible()
    form("multi", "Select two verbs")
    teacher.get_by_label("Варианты ответа").fill("sleep\nhappy\nrun")
    for item in ["sleep", "run"]:
        teacher.get_by_role("checkbox", name=item, exact=True).check()
    save()
    verbs = pupil.locator(".cr-block").filter(has_text="Select two verbs")
    for item in ["run", "sleep"]:
        verbs.get_by_role("checkbox", name=item, exact=True).check()
    button(verbs, "Проверить").click()
    expect(verbs.get_by_text("Верно", exact=True).first).to_be_visible()
    expect(teacher.locator(".cr-plan")).to_contain_text("36 из 45")
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    card = teacher.locator(".cr-block").filter(has_text="Select two verbs")
    button(card, "Копировать").click()
    modal = teacher.get_by_role("dialog")
    button(modal, "Сохранить в библиотеку").click()
    modal.get_by_role("textbox", name="Название", exact=True).fill("Verb pairs")
    modal.get_by_label("Текст проверен", exact=False).check()
    button(modal, "Сохранить в библиотеку").click()
    expect(modal).to_have_count(0)
    # A pending deletion dialog must not outlive the review that opened it.
    library_tab = teacher.context.new_page()
    library_tab.goto(BASE + "/#today")
    library_tab.get_by_role("link", name="Материалы из чата", exact=True).click()
    library_tab.get_by_role("link", name="Библиотека", exact=True).click()
    library_tab.get_by_text("Verb pairs", exact=True).click()
    button(library_tab, "Удалить материал").click()
    confirm = library_tab.get_by_role("dialog", name="Удалить материал", exact=False)
    expect(confirm).to_be_visible()
    library_tab.evaluate("history.back()")
    expect(confirm).to_have_count(0)
    library_tab.close()
    button(teacher, "Библиотека").click()
    modal.get_by_text("Verb pairs", exact=True).click()
    modal.get_by_label("Текст и получатель", exact=False).check()
    button(modal, "Добавить в урок").click()
    expect(card).to_have_count(2)
    expect(card.last).to_contain_text("Скрыт")
    expect(card.last).not_to_contain_text("История ответов")
    expect(verbs).to_have_count(1)
    expect(teacher.locator(".cr-plan")).to_contain_text("превышение на 3")
    form("voice", "Describe your favourite place")
    save()
    voice = pupil.locator(".cr-block").filter(has_text="Describe your favourite place")
    teacher_voice = teacher.locator(".cr-block").filter(has_text="Describe your favourite place")
    button(voice, "Записать ответ").click()
    expect(button(voice, "Остановить запись")).to_be_enabled()
    pupil.wait_for_timeout(1400)
    button(voice, "Остановить запись").click()
    preview = button(voice, "Прослушать перед отправкой")
    expect(preview).to_be_visible(timeout=12000)
    expect(teacher_voice.locator("audio")).to_have_count(0)
    preview.click()
    expect(button(voice, "Приостановить прослушивание")).to_be_visible()
    expect(preview).to_be_visible(timeout=12000)
    # A failed upload must leave the local recording playable and ready to resend.
    pupil.route("**/api/room/*/voice/", lambda route: route.abort(), times=1)
    button(voice, "Отправить запись").click()
    expect(voice.get_by_role("alert")).to_be_visible()
    expect(preview).to_be_visible()
    expect(teacher_voice.locator("audio")).to_have_count(0)
    button(voice, "Отправить запись").click()
    audio = teacher_voice.get_by_label("Прослушать ответ", exact=True)
    expect(audio).to_be_visible(timeout=12000)
    assert audio.evaluate(
        """async el=>{ await el.play(); el.pause();return el.duration>0 && el.duration<=600 }"""
    )
    pupil.reload()
    expect(voice.get_by_label("Прослушать ответ", exact=True)).to_be_visible(timeout=12000)
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    screenshot(pupil, "formats")
    teacher_voice.get_by_label("Комментарий к ответу").fill("Try a shorter sentence.")
    button(teacher_voice, "Исправить задание").click()
    button(teacher_voice, "Отмена").click()
    expect(teacher_voice.get_by_label("Комментарий к ответу")).to_have_value("Try a shorter sentence.")
    button(teacher_voice, "Вернуть на доработку").click()
    expect(button(voice, "Записать ответ")).to_be_visible()
    # Import more than two minutes through the file picker, through to playback.
    clip = pupil.request.get(BASE + audio.get_attribute("src"))
    assert clip.status == 200 and clip.body().startswith(b"RIFF")
    import io
    import wave

    long_clip = io.BytesIO()
    with wave.open(long_clip, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(2 * 16000 * 600))
    voice.locator('input[type="file"]').set_input_files(
        {"name": "retry.wav", "mimeType": "audio/wav", "buffer": long_clip.getvalue()}
    )
    expect(preview).to_be_visible()
    button(voice, "Отправить запись").click()
    expect(teacher_voice.get_by_text("История ответов · 2")).to_be_visible()
    assert audio.first.evaluate(
        """async el=>{ await el.play(); el.pause();return Math.round(el.duration)===600 }"""
    )
    # A revision keeps delivered voice attempts but never attaches a local draft.
    button(teacher_voice, "Вернуть на доработку").click()
    expect(button(voice, "Записать ответ")).to_be_visible()
    voice.locator('input[type="file"]').set_input_files(
        {"name": "local.wav", "mimeType": "audio/wav", "buffer": clip.body()}
    )
    expect(preview).to_be_visible()
    button(teacher_voice, "Исправить задание").click()
    teacher.locator("textarea[name=prompt]").fill("Describe your favourite city")
    button(teacher, "Создать новую версию").click()
    recovered = pupil.get_by_role("link", name="Скачать черновик")
    expect(recovered).to_be_visible(timeout=12000)
    assert recovered.get_attribute("href").startswith("blob:")
    history = pupil.locator(".cr-versions")
    history.locator("summary").first.click()
    history.get_by_text("История ответов · 2").click()
    expect(history.locator("audio")).to_have_count(2)
    assert (
        pupil.request.get(BASE + history.locator("audio").first.get_attribute("src")).body()
        == clip.body()
    )
    expect(teacher.get_by_role("link", name="Скачать черновик")).to_have_count(0)
    button(pupil, "Удалить черновик").click()
    expect(recovered).to_have_count(0)
    # A revision while the microphone is live must stop it, keeping a private WAV.
    voice = pupil.locator(".cr-block").filter(has_text="Describe your favourite city")
    button(voice, "Записать ответ").click()
    expect(button(voice, "Остановить запись")).to_be_enabled()
    pupil.wait_for_timeout(900)
    button(teacher_voice, "Исправить задание").click()
    teacher.locator("textarea[name=prompt]").fill("Describe your favourite park")
    button(teacher, "Создать новую версию").click()
    expect(recovered).to_be_visible(timeout=12000)
    assert recovered.evaluate("async a => (await (await fetch(a.href)).blob()).size > 44")
    expect(button(voice, "Остановить запись")).to_have_count(0)
    button(pupil, "Удалить черновик").click()
    expect(recovered).to_have_count(0)
    return lid


def check_public_oauth_setup(signed_in):
    """Render the production bundle at a synthetic HTTPS origin, entirely inside CI."""
    origin = "https://studio.example:8443"
    dist = Path(__file__).resolve().parents[1] / "apps/frontend/dist"
    state = signed_in.request.get(BASE + "/api/state/").json()
    teacher = state["me"]["teacher"]
    registrations = []

    def serve(route):
        request = route.request
        url = urlsplit(request.url)
        if f"{url.scheme}://{url.netloc}" != origin:
            return route.abort()
        if url.path == "/api/state/":
            return route.fulfill(json=state)
        if url.path == "/api/connections/":
            return route.fulfill(json={"connections": [], "can_read_lessons": teacher})
        if url.path == "/api/drafts/":
            return route.fulfill(json={"drafts": []})
        if url.path == "/oauth/register":
            assert request.method == "POST"
            assert not request.header_value("cookie")
            registrations.append(request.post_data_json)
            return route.fulfill(status=201, json={"client_id": "test-client-" + "x" * 250})
        path = (dist / (url.path.lstrip("/") or "index.html")).resolve()
        if path.is_relative_to(dist) and path.is_file():
            return route.fulfill(path=path)
        return route.abort()

    page = signed_in.context.browser.new_page(viewport={"width": 390, "height": 844})
    page.context.add_cookies([{"name": "test_only", "value": "omit", "url": origin}])
    page.route("**/*", serve)
    page.goto(origin + "/#drafts")
    page.get_by_text("Подключить ChatGPT", exact=True).click()
    expect(page.get_by_label("Адрес MCP", exact=True)).to_have_value(origin + "/mcp")
    button(page, "Расширенные настройки OAuth").click()
    scopes = page.get_by_role("group", name="Base scopes").locator("code")
    expect(scopes).to_have_text("drafts")
    lessons = page.get_by_label("Материалы и статусы уроков", exact=True)
    if teacher:
        answers = page.get_by_label("Отправленные ответы учеников", exact=True)
        expect(answers).to_be_disabled()
        lessons.check()
        answers.check()
        expect(scopes).to_have_text("drafts, lessons:read, answers:read")
    else:
        expect(lessons).to_have_count(0)
    page.get_by_text("Получить Client ID вручную", exact=False).click()
    callback = page.get_by_label("Callback URL", exact=True)
    callback.fill("https://chatgpt.com.example/connector/oauth/test")
    button(page, "Получить Client ID").click()
    expect(page.get_by_role("alert")).to_contain_text("Callback URL")
    assert not registrations
    valid = "https://chatgpt.com/connector/oauth/test"
    callback.fill(valid)
    button(page, "Получить Client ID").click()
    client = page.get_by_label("Client ID", exact=True)
    expect(client).to_have_value(re.compile("^test-client-"))
    assert registrations == [
        {
            "redirect_uris": [valid],
            "token_endpoint_auth_method": "none",
            "scope": "drafts lessons:read answers:read" if teacher else "drafts",
        }
    ]
    assert page.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
    if teacher:
        lessons.uncheck()
        expect(scopes).to_have_text("drafts")
    else:
        callback.fill(valid + "2")
    expect(client).to_have_count(0)
    page.close()


def check_connection_sections(page):
    check_public_oauth_setup(page)
    chat = page.locator("details").filter(has=page.get_by_text("Подключить ChatGPT", exact=True))
    local = page.locator("details").filter(has=page.get_by_text("Локальный клиент MCP", exact=True))
    name = page.get_by_label("Название ключа", exact=True)
    create = button(page, "Создать ключ для локального клиента")

    def check_local_closed():
        expect(local).to_have_js_property("open", False)
        expect(name).to_be_hidden()
        expect(create).to_be_hidden()
        expect(button(page, "Скопировать адрес")).to_be_hidden()

    expect(chat).to_have_js_property("open", False)
    check_local_closed()
    chat.locator("summary").click()
    expect(chat.locator("ol > li").nth(1)).to_be_visible()
    for method in ("Через туннель OpenAI", "По IP или домену"):
        guide = chat.get_by_role("region", name=method, exact=True)
        expect(guide.locator('a[href="https://chatgpt.com/plugins"]')).to_be_visible()
        expect(guide).to_contain_text("OAuth")
    for text in ("OAuth", "@DiLMS", "HTTPS"):
        expect(chat).to_contain_text(text, use_inner_text=True)
    check_local_closed()

    local.locator("summary").click()
    expect(name).to_be_visible()
    expect(create).to_be_enabled()
    expect(chat).to_have_js_property("open", True)
    address = local.get_by_label("Адрес MCP", exact=True)
    expect(address).to_be_visible()
    expect(address).to_have_value(BASE + "/mcp")
    expect(button(local, "Скопировать адрес")).to_be_visible()
    assert page.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
    return chat, local


def check_connection_permissions(teacher):
    profile = "Читать личные заметки из профилей учеников"
    chat, local = check_connection_sections(teacher)
    access = teacher.get_by_label("Читать материалы и статусы уроков", exact=True)
    expect(access).to_be_visible()
    expect(access).not_to_be_checked()
    access.check()
    expect(teacher.get_by_label("Читать отправленные ответы учеников")).not_to_be_checked()
    expect(teacher.get_by_label("Читать личные заметки к урокам")).not_to_be_checked()
    expect(teacher.get_by_label(profile)).not_to_be_checked()
    teacher.get_by_label(profile).check()
    teacher.get_by_label("Название ключа").fill("Codex CI")
    button(teacher, "Создать ключ для локального клиента").click()
    dialog = teacher.get_by_role("dialog")
    button(dialog, "Готово").click()

    row = local.get_by_role("listitem").filter(has_text="Codex CI")
    expect(row).to_be_visible()
    with teacher.expect_response(BASE + "/api/connections/"):
        teacher.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(button(chat, "Обновить подключения")).to_be_enabled()
    expect(chat).not_to_contain_text("Codex CI")
    button(row, "Изменить доступ").click()
    expect(dialog.get_by_label(profile)).to_be_checked()
    expect(dialog.get_by_label("Читать личные заметки к урокам")).not_to_be_checked()
    dialog.get_by_label("Читать материалы и статусы уроков").uncheck()
    expect(dialog.get_by_label(profile)).not_to_be_checked()
    expect(dialog.get_by_label(profile)).to_be_disabled()
    button(dialog, "Сохранить доступ").click()
    expect(dialog).to_have_count(0)
    expect(row).not_to_contain_text("заметки из профилей")
    button(row, "Отозвать").click()
    button(dialog, "Отозвать ключ").click()
    expect(dialog).to_have_count(0)
    expect(row).to_have_count(0)


def check_chat_materials(teacher, pupil, lid):
    hidden = "Use could to make a polite request."
    homework = "Ask a colleague to reschedule a meeting."
    package = {
        "title": "Polite requests",
        "blocks": [{"kind": "text", "prompt": hidden}, {"kind": "open", "prompt": homework}],
    }
    link = teacher.get_by_role("link", name="Материалы из чата", exact=True)
    expect(pupil.get_by_role("link", name="Материалы из чата")).to_have_count(0)
    link.click()
    check_connection_permissions(teacher)

    def review():
        teacher.get_by_label("JSON из чата", exact=True).fill(json.dumps(package))
        button(teacher, "Создать черновик").click()
        expect(teacher.get_by_role("heading", name=package["title"], exact=True)).to_be_visible()
        teacher.get_by_label("Занятие", exact=True).select_option(str(lid))

    review()
    teacher.get_by_label("Блок 2", exact=True).uncheck()
    button(teacher, "Добавить в урок").click()
    card = teacher.get_by_role("region").filter(has_text=hidden)
    expect(button(card, "Открыть ученику")).to_be_visible()
    expect(teacher.get_by_text(homework, exact=True)).to_have_count(0)
    assert hidden not in pupil.request.get(BASE + f"/api/room/{lid}/").text()

    link.click()
    review()
    teacher.get_by_label("Блок 1", exact=True).uncheck()
    teacher.get_by_label("Назначение", exact=True).select_option("homework")
    button(teacher, "Назначить домашнюю работу").click()
    dialog = teacher.get_by_role("dialog")
    expect(dialog).to_be_visible()
    expect(pupil.get_by_text(homework, exact=True)).to_have_count(0)
    button(dialog, "Опубликовать задания").click()
    expect(teacher).to_have_url(BASE + f"/#lesson/{lid}")
    task = pupil.get_by_role("region").filter(has_text=homework)
    expect(task.get_by_text("На дом", exact=True)).to_be_visible(timeout=12000)
    expect(pupil.get_by_text(hidden, exact=True)).to_have_count(0)


def check_block_navigation(teacher, pupil, lid):
    url = BASE + f"/#lesson/{lid}"
    room = teacher.request.get(BASE + f"/api/room/{lid}/").json()
    hidden = next(b for b in room["blocks"] if not b["visible"])
    for index in range(sum(b["visible"] for b in room["blocks"]), 10):
        room = post(
            teacher,
            f"room/{lid}/block",
            material_id=room["material_id"],
            kind="text",
            prompt=f"Reading practice {index + 1}",
            visible=True,
        )
    nav = teacher.get_by_role("navigation", name="Блоки урока")
    expect(nav.get_by_role("button")).to_have_count(len(room["blocks"]))
    target = teacher.get_by_role("region", name="Текст 10", exact=True)
    button(nav, "Блок 10").click()
    expect(target).to_be_focused()
    expect(target).to_be_in_viewport(ratio=0.75)
    expect(button(nav, "Блок 10")).to_have_attribute("aria-current", "location")
    expect(teacher).to_have_url(url)
    button(target, "Редактировать блок").click()
    draft = target.locator("textarea[name=prompt]")
    draft.fill("Unsaved reading notes")
    button(nav, "Блок 1").click()
    expect(teacher.get_by_role("region", name="Пропуск 1", exact=True)).to_be_focused()
    expect(nav.locator('button[tabindex="0"]')).to_have_count(1)
    button(nav, "Блок 1").press("End")
    teacher.keyboard.press("ArrowLeft")
    expect(button(nav, "Блок 10")).to_be_focused()
    teacher.keyboard.press("Enter")
    expect(target).to_be_focused()
    expect(draft).to_have_value("Unsaved reading notes")
    button(target, "Закрыть редактор").click()

    # Hidden cards do not take a number in the student's navigation.
    tenth = [b for b in room["blocks"] if b["visible"]][9]
    picker = pupil.get_by_role("navigation", name="Блоки урока").get_by_label("Перейти к блоку")
    picker.select_option(str(tenth["id"]))
    mobile = pupil.get_by_role("region", name="Текст 10", exact=True)
    expect(mobile).to_be_focused()
    expect(mobile).to_be_in_viewport(ratio=0.75)
    expect(button(pupil, "Блок 10")).to_be_in_viewport(ratio=0.95)
    assert pupil.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
    expect(mobile).to_contain_text(tenth["prompt"])
    expect(picker.locator(f'option[value="{hidden["id"]}"]')).to_have_count(0)
    expect(pupil.locator("body")).not_to_contain_text(hidden["prompt"])
    expect(pupil).to_have_url(url)


def screenshot(page, name):
    if os.getenv("DILMS_SCREENSHOTS"):
        page.screenshot(path=f"test-results/{name}.png", full_page=True, animations="disabled")


def stay_in_lesson(page, navigate):
    current = page.url
    navigate()
    dialog = page.get_by_role("dialog", name="Есть несохранённые изменения.", exact=False)
    button(dialog, "Отмена").click()
    expect(page).to_have_url(current)


def check_stale_lesson_form(teacher, pupil, lid):
    button(pupil, "Словарь").click()
    dialog = pupil.get_by_role("dialog", name="Словарь")
    card = dialog.get_by_role("article", name="catch up", exact=True)
    button(card, "Изменить примеры").click()
    draft = "We can catch up tomorrow."
    card.get_by_label("Пример 1", exact=True).fill(draft)
    button(teacher, "Изменить занятие · English at work").click()
    # A second tab hides the lesson while the original form is still open.
    state = teacher.request.get(BASE + "/api/state/").json()
    old = next(item for item in state["lessons"] if item["id"] == lid)
    newer = {**old, "published": False, "date": "2031-02-11", "time": "12:00", "title": "Private"}
    post(teacher, "lesson", source_timezone="UTC", **newer)
    expect(dialog.get_by_text("Урок больше недоступен.", exact=False)).to_be_visible(timeout=12000)
    expect(dialog.get_by_label("Пример 1", exact=True)).to_have_value(draft)
    expect(button(dialog, "Сохранить примеры")).to_be_disabled()
    expect(card).to_have_count(0)
    button(dialog, "Отмена").click()
    button(dialog, "Закрыть").click()
    teacher.locator("input[name=duration]").fill("75")
    button(teacher, "Сохранить").click()
    expect(teacher.get_by_text("Данные уже изменились.", exact=False)).to_be_visible()
    latest = teacher.request.get(BASE + f"/api/room/{lid}/").json()["lesson"]
    assert not latest["published"] and latest["title"] == "Private"
    assert latest["duration"] == 60
    button(teacher.get_by_role("dialog"), "Отмена").click()


def check_replaced_question(teacher, pupil, lid):
    """Keep local text available without saving it against a different question."""
    room_url = BASE + f"/api/room/{lid}/"
    material = teacher.request.get(room_url).json()["material_id"]
    route = f"room/{lid}/block"
    question = post(
        teacher, route, kind="open", prompt="Describe your morning.", visible=True, material_id=material
    )["blocks"][-1]
    answer = pupil.get_by_label("Ваш ответ", exact=True).last
    expect(pupil.get_by_text(question["prompt"], exact=True)).to_be_visible()
    pupil.route(room_url + "save/", lambda request: request.abort())
    answer.fill("My unsaved example")
    expect(button(pupil, "Повторить сохранение")).to_be_visible()
    post(
        teacher,
        route,
        id=question["id"],
        kind="open",
        prompt="Describe a weekend.",
        visible=True,
        previous_visible=True,
    )
    expect(pupil.get_by_text("Describe a weekend.", exact=True)).to_be_visible()
    recovery = pupil.get_by_label("Несохранённый ответ", exact=True)
    expect(recovery).to_have_value("My unsaved example")
    expect(answer).to_have_value("")
    assert "My unsaved example" not in teacher.request.get(room_url).text()
    button(pupil, "Закрыть предупреждение").click()
    expect(recovery).to_have_count(0)
    pupil.unroute(room_url + "save/")


def setup_support(browser):
    admin = browser.new_page(viewport={"width": 390, "height": 850}, reduced_motion="reduce")
    admin.add_init_script(script=WATCH_PANDA)
    admin.goto(BASE)
    expect(admin.get_by_role("heading", name="Вход в кабинет")).to_be_visible()
    admin.get_by_role("link", name="Создать аккаунт администратора").click()
    button(admin, "Запросить доступ").click()
    code = admin.locator(".admin-request strong").inner_text()
    subprocess.run([sys.executable, "apps/backend/manage.py", "approve_admin", code], check=True)
    button(admin, "Проверить доступ").click()
    admin.locator("[name=username]").fill("support")
    admin.locator("[name=password]").fill(SUPPORT_PASSWORD)
    button(admin, "Создать аккаунт администратора").click()
    expect(admin.get_by_role("heading", name="Техническая панель")).to_be_visible()
    check_panda(admin, "admin")
    button(admin, "Панда").click()
    admin.wait_for_function("'wave' in window.pandaActions")
    assert admin.evaluate("window.pandaActions.wave") == 0
    button(admin, "Получить ссылку для преподавателя").click()
    invite = admin.get_by_label("Ссылка для преподавателя", exact=True).input_value()
    assert invite == BASE + "/#setup/" + os.environ["SETUP_TOKEN"]
    return admin, invite.removeprefix(BASE)


def check_support(admin, teacher, pupil, other, lid):
    admin.reload()
    expect(button(admin, "Получить ссылку для преподавателя")).to_have_count(0)
    rows = admin.locator(".admin-accounts li")
    expect(rows).to_have_count(3)
    assert admin.request.get(BASE + f"/api/room/{lid}/").status == 404
    assert admin.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
    expect(admin.get_by_text("English at work", exact=True)).to_have_count(0)
    button(rows.filter(has_text="bob"), "Завершить сеансы").click()
    button(admin.get_by_role("dialog"), "Завершить сеансы").click()
    expect(admin.get_by_text("Сеансы завершены", exact=True)).to_be_visible()
    assert other.request.get(BASE + "/api/state/").json()["me"] is None
    for page in [admin, teacher, pupil]:
        assert page.request.get(BASE + "/api/state/").json()["me"]
    admin.get_by_role("link", name="Материалы из чата").click()
    check_connection_sections(admin)
    expect(admin.locator('input[name^="read_"]')).to_have_count(0)
    expect(button(admin, "Изменить доступ")).to_have_count(0)


def check_usability(teacher, pupil, sid):
    teacher.set_viewport_size({"width": 360, "height": 810})
    teacher.goto(BASE + "/#settings")
    limit = teacher.locator("input[name=voice_minutes]")
    expect(limit).to_have_value("10")
    limit.fill("7")
    button(teacher, "Сохранить настройки").click()
    expect(teacher.get_by_text("Настройки сохранены", exact=True)).to_be_visible()
    teacher.reload()
    expect(limit).to_have_value("7")
    title = "Airport questions"
    lid = post(
        teacher,
        "lesson",
        source_timezone="UTC",
        date="2042-06-11",
        time="09:00",
        student=sid,
        title=title,
        duration=60,
        published=True,
    )["created_id"]
    path = f"/api/room/{lid}/"
    room = teacher.request.get(BASE + path).json()
    assert room["voice_minutes"] == 7
    prompt = "We ___ to the airport."
    post(
        teacher,
        f"room/{lid}/block",
        material_id=room["material_id"],
        kind="gap",
        prompt=prompt,
        accepted=["went"],
        visible=False,
    )
    teacher.goto(BASE + f"/#student/{sid}/2042-06")
    teacher.reload()
    remove = button(teacher, "Удалить занятие · " + title)
    expect(remove).to_be_visible()
    assert teacher.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button(teacher, "План на месяц").click()
    plan = teacher.get_by_role("dialog", name="План на месяц")
    goal = plan.locator("textarea[name=goal]")
    month = plan.locator("input[type=month]")
    month.fill("2042-06")
    goal.fill("Ask for directions")
    month.fill("2042-07")
    expect(goal).to_have_value("")
    goal.fill("Describe a city")
    month.fill("2042-06")
    expect(goal).to_have_value("Ask for directions")
    teacher.keyboard.press("Escape")
    button(
        teacher.get_by_role("dialog", name="Закрыть план без сохранения изменений?"), "Отмена"
    ).click()
    expect(goal).to_have_value("Ask for directions")
    teacher.keyboard.press("Escape")
    button(teacher, "Подтвердить").click()
    expect(plan).to_have_count(0)
    button(teacher, "План на месяц").click()
    goal.fill("A saved goal")
    delayed = []
    teacher.route("**/api/plan/", lambda route: delayed.append(route), times=1)
    with teacher.expect_request("**/api/plan/"):
        button(plan, "Сохранить цель").click()
    expect(plan.locator("form[inert]")).to_have_count(1)
    delayed[0].continue_()
    expect(plan).to_have_count(0)
    remove.click()
    delete = teacher.get_by_role("dialog", name="Удалить занятие?")
    button(delete, "Отмена").click()
    assert pupil.request.get(BASE + path).status == 200
    remove.click()
    screenshot(teacher, "remove-lesson")
    button(delete, "В корзину").click()
    expect(remove).to_have_count(0)
    assert pupil.request.get(BASE + path).status == 404
    teacher.goto(BASE + "/#calendar")
    teacher.reload()
    teacher.locator(".lesson-trash summary").click()
    restore = button(teacher, "Восстановить занятие · " + title)
    expect(restore).to_be_visible()
    assert teacher.evaluate("document.documentElement.scrollWidth <= innerWidth")
    screenshot(teacher, "restore-lesson")
    restore.click()
    button(teacher.get_by_role("dialog"), "Восстановить").click()
    expect(restore).to_have_count(0)
    assert pupil.request.get(BASE + path).status == 200
    route = BASE + f"/#lesson/{lid}"
    teacher.goto(route)
    expect(button(teacher, "Дать на дом")).to_be_visible()
    reads = []

    def observe(request):
        if request.method == "GET" and request.url.endswith(path):
            reads.append(request)

    pupil.on("request", observe)
    pupil.goto(route)
    expect(pupil.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
    expect(pupil.get_by_text(title, exact=True).first).to_be_visible()
    expect(pupil.get_by_role("region", name="Пропуск 1", exact=True)).to_have_count(0)
    button(teacher, "Дать на дом").click()
    expect(button(teacher, "Открыть и назначить")).to_be_visible()
    assert pupil.request.get(BASE + path).json()["blocks"] == []
    pupil.remove_listener("request", observe)
    print("Room GETs on entry:", len(reads), flush=True)
    assert 1 <= len(reads) <= 2
    button(teacher, "Открыть и назначить").click()
    task = pupil.get_by_role("region", name="Пропуск 1", exact=True)
    expect(task.get_by_text("На дом", exact=True)).to_be_visible(timeout=12000)
    task.get_by_role("textbox", name="Ваш ответ").fill("went")
    button(task, "Проверить").click()
    button(teacher, "Обратная связь").click()
    comment = teacher.get_by_role("textbox", name="Комментарий к ответу", exact=True)
    comment.fill("Explain your answer.")
    # Escape only cancels the topmost dialog. Never submit deletion over a draft.
    button(teacher, "Изменить урок").click()
    settings = teacher.get_by_role("dialog", name="Настройки занятия")
    topic = settings.locator("input[name=title]")
    topic.fill("Edited topic")
    button(settings, "Удалить занятие").click()
    expect(delete).to_contain_text("Несохранённые изменения настроек")
    teacher.keyboard.press("Escape")
    expect(delete).to_have_count(0)
    expect(topic).to_have_value("Edited topic")
    button(settings, "Удалить занятие").click()
    button(delete, "В корзину").click()
    expect(delete).to_contain_text("Сначала сохраните их")
    assert pupil.request.get(BASE + path).status == 200
    button(delete, "Отмена").click()
    button(settings, "Закрыть").click()
    expect(comment).to_have_value("Explain your answer.")
    teacher.get_by_text("История ответов · 1", exact=True).click()
    button(teacher, "Прокомментировать попытку").click()
    teacher.get_by_label("Комментарий к попытке").fill("A note on the attempt")
    button(teacher, "Исправить задание").click()
    teacher.locator("textarea[name=prompt]").fill("They ___ to the airport.")
    button(teacher, "Создать новую версию").click()
    expect(comment).to_have_value("Explain your answer.")
    expect(comment).not_to_be_editable()
    expect(teacher.get_by_label("Несохранённый комментарий")).to_have_value("A note on the attempt")
    button(teacher, "Закрыть предупреждение").click()
    button(teacher, "Закрыть черновик").click()
    button(teacher.get_by_role("dialog"), "Подтвердить").click()
    # Limit changes must reach an already-open room without reloading it.
    post(
        teacher,
        f"room/{lid}/block",
        material_id=room["material_id"],
        kind="voice",
        prompt="Tell a story.",
        visible=True,
    )
    voice = pupil.locator(".cr-block").filter(has_text="Tell a story.")
    expect(voice).to_contain_text("Ответ до 7 мин.")
    teacher.goto(BASE + "/#settings")
    limit.fill("10")
    button(teacher, "Сохранить настройки").click()
    expect(voice).to_contain_text("Ответ до 10 мин.", timeout=4000)
    teacher.set_viewport_size({"width": 1360, "height": 850})


def check_toolkit(teacher, pupil, other, admin, sid, second):
    title = "A day at the market"
    lid = post(
        teacher,
        "lesson",
        source_timezone="UTC",
        date="2045-03-05",
        time="12:00",
        duration=60,
        student=sid,
        title=title,
        link="",
        published=True,
    )["created_id"]
    for page in [teacher, pupil]:
        page.goto(BASE + f"/#lesson/{lid}")
        expect(page.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)

    def form(kind, prompt):
        button(teacher, "Добавить блок").click()
        teacher.locator("select[name=kind]").select_option(kind)
        teacher.locator("textarea[name=prompt]").fill(prompt)
        teacher.locator("input[name=visible]").check()

    def save():
        button(teacher, "Добавить блок").click()
        expect(teacher.locator("select[name=kind]")).to_have_count(0)

    form("table", "At the fruit stall")
    for i, (head, cell) in enumerate([("Item", "Pear"), ("Price", "£2")], 1):
        teacher.get_by_label(f"Заголовок {i}", exact=True).fill(head)
        teacher.get_by_label(f"Строка 1, столбец {i}", exact=True).fill(cell)
    save()
    expect(pupil.get_by_role("table", name="At the fruit stall")).to_contain_text("Pear")
    form("match", "Match the words")
    for i, (left, right) in enumerate([("Pear", "Груша"), ("Plum", "Слива")], 1):
        teacher.get_by_label(f"Слева {i}", exact=True).fill(left)
        teacher.get_by_label(f"Справа {i}", exact=True).fill(right)
    save()
    match = pupil.locator(".cr-block").filter(has_text="Match the words")
    match.get_by_label("Пара 1", exact=True).select_option(value="Груша")
    match.get_by_label("Пара 2", exact=True).select_option(value="Слива")
    button(match, "Проверить").click()
    expect(match.get_by_text("Верно", exact=True).first).to_be_visible()
    form("listening", "Listen and answer")
    sample = io.BytesIO()
    with wave.open(sample, "wb") as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(16000)
        stream.writeframes(bytes(32000))
    teacher.locator("input[name=file]").set_input_files(
        {"name": "sample.wav", "mimeType": "audio/wav", "buffer": sample.getvalue()}
    )
    teacher.get_by_label("Вопрос 1", exact=True).fill("How many pears?")
    teacher.get_by_label("Ответ 1", exact=True).fill("two | 2")
    screenshot(teacher, "listening-editor")
    locked = []

    def during_upload(route):
        locked.append(teacher.locator("select[name=kind]").evaluate("field => field.form.inert"))
        route.continue_()

    teacher.route(BASE + f"/api/room/{lid}/block/", during_upload, times=1)
    save()
    assert locked == [True]
    listen = pupil.locator(".cr-block").filter(has_text="Listen and answer")
    player = listen.get_by_label("Запись для аудирования", exact=True)
    expect(player).to_be_visible()
    assert player.evaluate(
        "async audio => { await audio.play(); audio.pause(); return audio.duration > 0; }"
    )
    listen.get_by_label("Ответ на вопрос 1", exact=True).fill("TWO")
    button(listen, "Проверить").click()
    expect(listen.get_by_text("Верно", exact=True).first).to_be_visible()
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    form("open", "Write a shopping list")
    save()

    def attach(page, name):
        page.locator("input[name=attachments]").set_input_files(
            {
                "name": name,
                "mimeType": "application/pdf",
                "buffer": b"%PDF-1.4\n%%EOF",
            }
        )
        expect(button(page, "Убрать " + name)).to_be_visible()

    task = teacher.locator(".cr-block").filter(has_text="Write a shopping list")
    answer = pupil.locator(".cr-block").filter(has_text="Write a shopping list")
    button(task, "Дать на дом").click()
    attach(teacher, "task.pdf")
    button(teacher, "Назначить").click()
    expect(answer.locator('a[download="task.pdf"]').first).to_be_visible()
    attach(pupil, "solution.pdf")
    screenshot(pupil, "homework-files-mobile")
    room = f"room/{lid}"
    endpoint = BASE + f"/api/{room}/"
    original = pupil.request.get(endpoint).json()["blocks"][-1]
    post(
        pupil,
        room + "/save",
        id=original["id"],
        version=original["version"],
        value="Draft from another tab",
    )
    pupil.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(answer.get_by_text("Есть более свежий ответ")).to_be_visible()
    expect(button(answer, "Сдать на проверку")).to_be_disabled()
    post(
        pupil,
        room + "/save",
        id=original["id"],
        version=original["version"] + 1,
        value="Second draft from another tab",
    )
    pupil.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(answer.get_by_text("Second draft from another tab", exact=True)).to_be_visible()
    button(answer, "Сохранить мой вариант").click()
    expect(button(answer, "Убрать solution.pdf")).to_be_visible()

    def lost_upload(route):
        assert route.fetch().ok
        route.abort()

    pupil.route(endpoint + "submit/", lost_upload, times=1)
    button(answer, "Сдать на проверку").click()
    link = task.locator('a[download="solution.pdf"]').first
    expect(link).to_be_visible(timeout=12000)
    url = BASE + link.get_attribute("href")
    assert pupil.request.get(url).body().startswith(b"%PDF-")
    for page in [other, admin]:
        assert page.request.get(url).status == 404
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    expect(answer.get_by_text("На проверке", exact=True).first).to_be_visible()
    submitted = pupil.request.get(endpoint).json()["blocks"][-1]
    post(
        teacher,
        room + "/feedback",
        id=submitted["id"],
        version=submitted["version"],
        comment="Try again",
        redo=True,
    )
    expect(button(answer, "Убрать solution.pdf")).to_have_count(0)
    attach(pupil, "solution.pdf")
    button(answer, "Сдать на проверку").click()
    expect(answer.get_by_text("История ответов · 2", exact=True)).to_be_visible()
    repeated = pupil.request.get(endpoint).json()["blocks"][-1]
    assert len(repeated["attempts"]) == 2 and repeated["attempts"][1]["attachments"]
    post(
        teacher,
        room + "/feedback",
        id=repeated["id"],
        version=repeated["version"],
        comment="Revise",
        redo=True,
    )
    attach(pupil, "unsubmitted.pdf")
    post(
        teacher,
        room + "/revise",
        id=repeated["id"],
        version=repeated["version"] + 1,
        previous_visible=True,
        kind="open",
        prompt="Write a new shopping list",
    )
    expect(pupil.get_by_text("Задание изменилось. Файлы остались на устройстве.")).to_be_visible()
    expect(pupil.get_by_text("unsubmitted.pdf", exact=True)).to_be_visible()
    expect(button(pupil, "Убрать unsubmitted.pdf")).to_have_count(0)
    button(pupil, "Понятно").click()
    form("gap", "Fruit: a red ___")
    teacher.locator("textarea[name=accepted]").fill("apple")
    save()
    button(teacher.locator(".cr-block").filter(has_text="Fruit: a red"), "Дать на дом").click()
    button(teacher, "Назначить").click()
    gap = pupil.locator(".cr-block").filter(has_text="Fruit: a red")
    expect(gap.get_by_text("На дом", exact=True)).to_be_visible()
    gap.get_by_label("Ваш ответ", exact=True).fill("onion")
    attach(gap, "fruit.pdf")
    pupil.route(endpoint + "submit/", lost_upload, times=1)
    button(gap, "Проверить").click()
    expect(button(gap, "Проверить ещё раз")).to_be_visible()
    expect(gap.locator('a[download="fruit.pdf"]').first).to_be_visible()
    expect(button(gap, "Убрать fruit.pdf")).to_have_count(0)
    expect(gap).not_to_contain_text("Нет связи")
    saved_gap = pupil.request.get(endpoint).json()["blocks"][-1]
    assert len(saved_gap["attempts"]) == 1 and saved_gap["status"] == "incorrect"
    # A correction typed before the receipt arrives belongs to the next draft.
    gap.get_by_label("Ваш ответ", exact=True).fill("tomato")
    attach(gap, "second.pdf")
    expect(gap.get_by_text("Ответ сохранён без файлов", exact=True)).to_be_visible()
    pupil.evaluate(
        """endpoint => {
            const fetch = window.fetch;
            const gate = new Promise(resolve => {
                window.releaseReceipt = () => {
                    window.fetch = fetch;
                    delete window.releaseReceipt;
                    resolve();
                };
            });
            window.fetch = async (...args) => {
                const response = await fetch(...args);
                if (response.url === endpoint) await gate;
                return response;
            };
        }""",
        endpoint,
    )
    pupil.route(endpoint + "submit/", lost_upload, times=1)
    with pupil.expect_response(endpoint):
        button(gap, "Проверить ещё раз").click()
    expect(gap).to_contain_text("Нет связи")
    gap.get_by_label("Ваш ответ", exact=True).fill("apple")
    pupil.evaluate("window.releaseReceipt()")
    expect(button(gap, "Убрать second.pdf")).to_have_count(0)
    expect(gap.get_by_text("Сохранено", exact=True)).to_be_visible()
    expect(gap.get_by_label("Ваш ответ", exact=True)).to_have_value("apple")
    expect(gap).not_to_contain_text("Есть более свежий ответ")
    corrected_gap = pupil.request.get(endpoint).json()["blocks"][-1]
    assert len(corrected_gap["attempts"]) == 2 and corrected_gap["value"] == "apple"

    print(
        "New formats, playback, private files, draft conflict and lost upload response passed",
        flush=True,
    )

    post(
        teacher,
        "plan",
        student=sid,
        month="2045-03",
        goal="Shopping",
        previous_goal="",
        weekdays=[],
        source_timezone="UTC",
    )
    teacher.goto(BASE + f"/#student/{sid}/2045-03")
    button(teacher, "План урока · " + title).click()
    dialog = teacher.get_by_role("dialog")
    dialog.locator("textarea[name=goals]").fill("Order food politely")
    dialog.locator("textarea[name=grammar]").fill("Countable nouns")
    button(dialog, "Сохранить план").click()
    expect(dialog).to_have_count(0)
    state = pupil.request.get(BASE + "/api/state/").json()
    assert "Order food politely" not in str(state)
    button(teacher, "Копировать программу").click()
    dialog.locator("select[name=student]").select_option(value=str(second))
    dialog.locator("input[name=month]").fill("2045-04")
    consent = dialog.locator("input[name=copy_goal]")
    consent.check()
    goal = dialog.locator("textarea[name=goal]")
    goal.fill("A different monthly goal")
    dialog.locator("input[name=month]").fill("2045-05")
    expect(consent).not_to_be_checked()
    dialog.locator("input[name=month]").fill("2045-04")
    consent.check()
    expect(goal).to_have_value("A different monthly goal")
    consent.uncheck()
    dialog.locator(f"input[name=title-{lid}]").fill("Shopping in London")
    button(dialog, "Проверить программу").click()
    expect(dialog.locator(".program-preview")).to_contain_text("Order food politely")
    screenshot(teacher, "copy-program")
    button(dialog, "Создать скрытые занятия").click()
    expect(button(teacher, "План урока · Shopping in London")).to_be_visible()
    assert "Shopping in London" not in str(other.request.get(BASE + "/api/state/").json())
    # A refresh must not unmount an open form if its source month becomes empty.
    target = next(
        row
        for row in teacher.request.get(BASE + "/api/state/").json()["lessons"]
        if row["title"] == "Shopping in London"
    )
    pages = [teacher.context.new_page(), teacher.context.new_page()]
    for page in pages:
        page.goto(BASE + f"/#student/{second}/2045-04")
    button(pages[0], "План урока · Shopping in London").click()
    button(pages[1], "Копировать программу").click()
    inputs = [
        pages[0].locator("textarea[name=goals]"),
        pages[1].locator(f"input[name=title-{target['id']}]"),
    ]
    for field in inputs:
        field.fill("Keep my work")
    post(
        teacher, "lesson", **{**target, "date": "2045-05-07", "time": "11:00", "source_timezone": "UTC"}
    )
    for page, field in zip(pages, inputs, strict=True):
        page.bring_to_front()
        with page.expect_response(BASE + "/api/state/"):
            page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(page.get_by_text("Месяц пока свободен", exact=True)).to_have_count(1)
        expect(field).to_have_value("Keep my work")
        page.close()
    print("Private plan, hidden copy, goal consent and stale program drafts passed", flush=True)

    pupil.evaluate("""() => {
        Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
            getVoices: () => [{lang:'en-GB',localService:true}],
            speak: u => window.spoken = [u.text, u.lang],
            cancel: () => window.stopped = true
        }});
        window.SpeechSynthesisUtterance = class { constructor(text) {this.text = text;} };
    }""")
    button(pupil, "Словарь").click()
    form = pupil.get_by_role("form", name="Новое слово")
    form.get_by_label("Слово или фраза").fill("hedgehog")
    expect(button(form, "Подставить перевод").first).to_be_visible()
    button(form, "Подставить перевод").first.click()
    expect(form.get_by_label("Перевод", exact=True)).not_to_have_value("")
    button(form, "Озвучить «hedgehog»").click()
    pupil.wait_for_function("window.spoken?.[0] === 'hedgehog'")
    button(form, "Остановить озвучку").click()
    assert pupil.evaluate("window.stopped")
    external = []

    def external_lookup(route):
        if route.request.post_data_json.get("external"):
            external.append(route.request.post_data_json)
            route.fulfill(
                json={"entries": [{"term": "hedgehog", "definition": "An animal with spines."}]}
            )
        else:
            route.continue_()

    pupil.route("**/api/lexicon/lookup/", external_lookup)
    source_info = button(form, "Источник переводов и лицензия")
    source_link = form.locator('a[href="https://www.wikdict.com/page/download"]')
    expect(source_info).to_have_attribute("aria-expanded", "false")
    expect(source_link).to_be_hidden()
    source_info.press("Enter")
    expect(source_link).to_be_visible()
    expect(form.get_by_role("link", name="CC BY-SA 4.0")).to_be_visible()
    source_link.press("Escape")
    expect(source_link).to_be_hidden()
    expect(source_info).to_be_focused()
    button(form, "Словарная справка").click()
    privacy_info = button(form, "Что передаётся во внешний словарь")
    privacy = form.get_by_text("получит только слово или фразу «hedgehog»", exact=False)
    expect(privacy).to_be_hidden()
    privacy_info.click()
    expect(privacy).to_be_visible()
    expect(form.get_by_role("link", name="dictionaryapi.dev")).to_be_visible()
    privacy_info.click()
    expect(privacy).to_be_hidden()
    expect(source_link).to_be_hidden()
    assert not external
    button(form, "Искать во внешнем словаре").click()
    expect(form).to_contain_text("An animal with spines.")
    assert external == [{"term": "hedgehog", "external": True}]
    assert pupil.evaluate("document.documentElement.scrollWidth <= innerWidth")
    screenshot(pupil, "lexicon-mobile")
    print("Local word, speech controls and explicit external lookup passed", flush=True)


def run(browser):
    teacher_context = browser.new_context(viewport={"width": 1360, "height": 850}, timezone_id="UTC")
    teacher = teacher_context.new_page()
    initial = teacher.request.get(BASE + "/api/state/").json()
    assert not initial["initialized"] and not initial["admin_initialized"]
    admin, teacher_path = setup_support(browser)
    signup(teacher, teacher_path, "teacher", True)
    check_login_slogan(browser, teacher)
    users = []
    for name, zone in (("Anna", "Asia/Colombo"), ("Bob", "Atlantic/Cape_Verde")):
        page = browser.new_context(viewport={"width": 390, "height": 850}, timezone_id=zone).new_page()
        state = post(
            teacher,
            "student",
            name=name,
            level="A2",
            notes="private" if name == "Anna" else "",
            timezone=zone,
        )
        sid = next(s["id"] for s in state["students"] if s["name"] == name)
        teacher.goto(BASE + f"/#student/{sid}")
        expect(button(teacher, "Пригласить")).to_be_visible()
        discuss = teacher.get_by_role("link", name="Обсудить", exact=True)
        expect(discuss).to_have_count(0)
        invite = post(teacher, "invite", student=sid)
        signup(page, "/#invite/" + invite["token"], name)
        teacher.reload()
        expect(discuss).to_be_visible()
        users.append((sid, page))
    teacher.goto(BASE + "/#today")
    (sid, pupil), (second, other) = users
    for page in (admin, pupil):
        check_password_change(page)
    session = post(
        teacher,
        "lesson",
        source_timezone="UTC",
        date="2031-02-11",
        time="12:00",
        duration=60,
        student=sid,
        title="English at work",
        link="https://example.org/call",
        published=True,
    )["lessons"][0]
    lid = session["id"]
    assert other.request.get(BASE + f"/api/room/{lid}/").status == 404
    for page, role in [(teacher, "teacher"), (pupil, "student")]:
        page.goto(BASE + f"/#lesson/{lid}")
        expect(page.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
        check_panda(page, role)
    expect(teacher.locator('[data-time-difference="330"]')).to_have_text("+5:30 ч")
    expect(pupil.locator("[data-time-difference]")).to_have_count(0)
    check_vocabulary(teacher, pupil, other, admin, sid, lid)
    prepare_exercise(teacher)
    expect(button(teacher, "Открыть ученику")).to_be_visible()
    assert pupil.request.get(BASE + f"/api/room/{lid}/").json()["blocks"] == []
    button(teacher, "Открыть ученику").click()
    answer = pupil.get_by_label("Ваш ответ")
    answer.fill("opens")
    for page in [teacher, pupil]:
        expect(page.get_by_role("navigation", name="Блоки урока")).to_have_count(0)
    expect(teacher.get_by_text("opens", exact=True)).to_be_visible(timeout=5000)
    teacher.get_by_label("Виден ученику").fill("After doesn’t, use the base form of the verb.")
    teacher.get_by_label("Личные заметки").fill("Обсудить разницу между open и start.")
    settings = teacher.context.new_page()
    try:
        with teacher.expect_websocket(timeout=15000):
            check_password_change(settings)
        expect(teacher.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
        expect(teacher.get_by_label("Личные заметки")).to_have_value(
            "Обсудить разницу между open и start."
        )
    finally:
        settings.close()
    expect(teacher.get_by_text("Записи сохранены")).to_be_visible()
    saved = teacher.request.get(BASE + f"/api/room/{lid}/").json()
    assert saved["private_note"] == "Обсудить разницу между open и start."
    button(teacher, "Запустить таймер").click()
    expect(teacher.get_by_role("timer")).to_contain_text("00:01")
    button(teacher, "Приостановить таймер").click()
    expect(button(teacher, "Продолжить таймер")).to_be_visible()
    expect(pupil.get_by_role("timer")).to_have_count(0)
    # While the network is down the unsaved draft must still guard navigation.
    teacher.context.set_offline(True)
    teacher.get_by_label("Личные заметки").fill("Следующий урок без подсказки.")
    expect(teacher.locator("#lesson-notes")).to_contain_text("Нет связи с сервером")
    stay_in_lesson(teacher, lambda: teacher.evaluate("history.back()"))
    expect(teacher.get_by_label("Личные заметки")).to_have_value("Следующий урок без подсказки.")
    teacher.context.set_offline(False)
    expect(teacher.get_by_text("Записи сохранены")).to_be_visible(timeout=12000)
    saved = teacher.request.get(BASE + f"/api/room/{lid}/").json()
    assert saved["private_note"] == "Следующий урок без подсказки."
    expect(pupil.get_by_text("After doesn’t, use the base form of the verb.")).to_be_visible()
    public = pupil.request.get(BASE + f"/api/room/{lid}/").json()
    assert "private_note" not in public and "accepted" not in public["blocks"][0]
    screenshot(teacher, "lesson")
    teacher.evaluate("history.back()")
    expect(teacher).to_have_url(BASE + "/#today")
    teacher.evaluate("history.forward()")
    expect(teacher).to_have_url(BASE + f"/#lesson/{lid}")
    expect(teacher.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
    pupil.reload()
    expect(answer).to_have_value("opens")
    pupil.context.set_offline(True)
    expect(pupil.get_by_text("Нет связи", exact=True)).to_be_visible()
    answer.fill("edited offline")
    stay_in_lesson(pupil, lambda: pupil.get_by_role("link", name="Все уроки").click(no_wait_after=True))
    expect(answer).to_have_value("edited offline")
    pupil.context.set_offline(False)
    expect(pupil.get_by_text("Подключено", exact=True)).to_be_visible(timeout=10000)
    expect(teacher.get_by_text("edited offline", exact=True)).to_be_visible(timeout=10000)
    button(teacher, "Дать на дом").click()
    button(teacher, "Назначить").click()
    expect(teacher.get_by_text("Ответ ещё не отправлен", exact=True)).to_be_visible()
    button(teacher, "Изменить срок").click()
    teacher.get_by_label("Сдать до (необязательно)").fill("2031-02-15")
    button(teacher, "Сохранить срок").click()
    expect(pupil.get_by_text(re.compile("До 15 февраля 2031"))).to_be_visible()
    pupil.reload()
    expect(answer).to_have_value("edited offline")
    button(pupil, "Проверить").click()
    expect(button(pupil, "Проверить ещё раз")).to_be_visible()
    expect(button(teacher, "Обратная связь")).to_be_visible()
    button(teacher, "Обратная связь").click()
    comment = teacher.get_by_role("textbox", name="Комментарий к ответу", exact=True)
    comment.fill("Look at the verb.")
    answer.fill("open")
    expect(pupil.get_by_text("Сохранено", exact=True)).to_be_visible()
    expect(button(teacher, "Обратная связь")).to_have_count(0)
    expect(button(teacher, "Скопировать комментарий")).to_be_visible()
    expect(comment).to_have_value("Look at the verb.")
    expect(comment).not_to_be_editable()
    button(teacher, "Закрыть черновик").click()
    button(teacher.get_by_role("dialog"), "Подтвердить").click()
    expect(comment).to_have_count(0)
    waiting = teacher.request.get(BASE + f"/api/room/{lid}/").json()["blocks"][0]
    assert waiting["value"] == "edited offline" and waiting["status"] == "draft"
    for page in [teacher, pupil]:
        assert page.evaluate("!('cheer' in window.pandaActions)"), "Celebrated an incorrect answer"
    button(pupil, "Проверить ещё раз").click()
    expect(pupil.get_by_text("Верно", exact=True).first).to_be_visible()
    expect(answer).to_be_disabled()
    for page in [teacher, pupil]:
        page.wait_for_function("window.pandaActions.cheer > 0", timeout=12000)
        expect(button(page, "Панда")).not_to_have_attribute("data-action", "cheer")
    item = teacher.request.get(BASE + f"/api/room/{lid}/").json()["blocks"][0]
    assert [a["correct"] for a in item["attempts"]] == [False, True]
    assert pupil.locator("body").evaluate("e => e.scrollWidth <= window.innerWidth")
    screenshot(pupil, "homework")
    check_header_settings(teacher, pupil)
    teacher.reload()
    for page in [teacher, pupil]:
        expect(page.get_by_text("Подключено", exact=True)).to_be_visible(timeout=12000)
        page.get_by_text("История ответов · 2", exact=True).click()
        expect(page.locator(".cr-history").last).to_be_visible()
        assert page.evaluate("!('cheer' in window.pandaActions)"), "Replayed a previous answer"
    check_replaced_question(teacher, pupil, lid)
    check_chat_materials(teacher, pupil, lid)
    check_block_navigation(teacher, pupil, lid)
    check_profile_fields(teacher, second, other, pupil, admin)
    check_word_homework(teacher, pupil, sid, lid)
    check_builder(teacher, pupil, sid)
    check_adaptive(teacher, pupil, sid)
    check_teacher_desk(teacher, pupil, sid)
    check_progress(teacher, pupil, other, admin, sid)
    check_virtual_class(teacher, pupil, sid)
    check_continuity(teacher, other, second)
    check_dictionary_retry(teacher, other, second)
    pupil.goto(BASE + f"/#lesson/{lid}")
    expect(pupil.get_by_role("heading", name="English at work", exact=True)).to_be_visible()
    post(
        teacher,
        "lesson",
        source_timezone="UTC",
        student=second,
        title="A weekend away",
        date="2031-02-11",
        time="15:30",
        duration=45,
        published=True,
    )
    teacher.clock.set_fixed_time(datetime(2031, 2, 11, 10, 0, tzinfo=UTC))
    teacher.goto(BASE + "/#today")
    teacher.reload()
    expect(teacher.get_by_text("A weekend away", exact=True)).to_be_visible()
    screenshot(teacher, "today")
    check_stale_lesson_form(teacher, pupil, lid)
    check_usability(teacher, pupil, sid)
    check_toolkit(teacher, pupil, other, admin, sid, second)
    check_support(admin, teacher, pupil, other, lid)
    print(
        "Technical support, three classroom users, live answers, reload, reconnect, homework and retry passed"
    )


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True,
            executable_path=os.getenv("DILMS_TEST_BROWSER"),
            args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
        )
        try:
            run(browser)
        finally:
            browser.close()
