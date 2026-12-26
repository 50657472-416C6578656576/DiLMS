"""Local suggestions by default. Only a separate, explicit action crosses the network."""

import json
from functools import lru_cache
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from urllib.parse import quote

from django.core.cache import cache

from . import wikdict
from .http import Invalid, check, endpoint, require, string
from .models import Student, Studio, SupportAdmin
from .training import normalize_answer

MAX_RESPONSE = 512 * 1024


@lru_cache(maxsize=1)
def _lessons():
    entries = json.loads(Path(__file__).with_name("lexicon_seed.json").read_text(encoding="utf-8"))
    by_word = {}
    for entry in entries:
        by_word.setdefault(normalize_answer(entry["term"]).casefold(), []).append(entry)
    return by_word


def _text(value, limit=500):
    return value.strip()[:limit] if isinstance(value, str) else ""


def _parse(payload, term):
    if not isinstance(payload, list):
        raise TypeError
    entries = []
    for word in payload:
        phonetic = _text(word.get("phonetic"), 120)
        if not phonetic:
            phonetic = next(
                (_text(p.get("text"), 120) for p in word.get("phonetics", []) if p.get("text")), ""
            )
        for meaning in word.get("meanings", []):
            for row in meaning.get("definitions", []):
                if definition := _text(row.get("definition")):
                    entries.append(
                        {
                            "term": term,
                            "definition": definition,
                            "phonetic": phonetic,
                            "example": _text(row.get("example")),
                            "source": "Free Dictionary API",
                        }
                    )
                if len(entries) == 4:
                    return entries
    return entries


def _external(term):
    connection = HTTPSConnection("api.dictionaryapi.dev", timeout=4)
    try:
        # Fixed origin, no redirects, no forwarding browser cookies, IP or account headers.
        connection.request(
            "GET", "/api/v2/entries/en/" + quote(term, safe=""), headers={"Accept": "application/json"}
        )
        with connection.getresponse() as response:
            if response.status == 404:
                return []
            if response.status != 200:
                raise ValueError
            body = response.read(MAX_RESPONSE + 1)
            if len(body) > MAX_RESPONSE:
                raise ValueError
            return _parse(json.loads(body), term)
    except (OSError, HTTPException, ValueError, RecursionError, AttributeError, TypeError):
        raise Invalid("Внешний словарь временно недоступен. Попробуйте позже.", 503) from None
    finally:
        connection.close()


@endpoint("POST", atomic=False)
def lookup(request, data):
    require(
        not SupportAdmin.objects.filter(user=request.user).exists()
        and (
            Studio.objects.filter(owner=request.user).exists()
            or Student.objects.filter(user=request.user, archived=False).exists()
        )
    )
    check(data.keys() <= {"term", "external"} and type(data.get("external", False)) is bool)
    term = normalize_answer(string(data["term"], 160, True)).casefold()
    check(any("a" <= c <= "z" for c in term), "Введите английское слово или фразу.")
    if data.get("external"):
        key = f"lexicon:external:{request.user.pk}"
        if not cache.add(key, 1, timeout=60):
            require(cache.incr(key) <= 20, "Слишком много запросов. Повторите через минуту.", 429)
        return {"entries": _external(term)}
    entries = []
    used = set()
    for seed in _lessons().get(term, ()):
        # A flashcard needs one answer, not a comma-separated list of alternatives.
        for translation in seed["translation"].split(", "):
            entries.append({**seed, "translation": translation})
            used.add(translation.casefold())
    if len(entries) >= 4:
        return {"entries": entries[:4]}
    for item in wikdict.lookup(term):
        if item["translation"].casefold() not in used:
            entries.append(item)
    return {"entries": entries[:4]}
