"""Public dictionary resources only. No account data is part of an external request."""

import json
from functools import lru_cache
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from typing import Any, TypedDict
from urllib.parse import quote
from zipfile import BadZipFile, ZipFile
from zlib import crc32

from django.conf import settings
from shared.errors import Problem

from .domain import key


class Suggestion(TypedDict, total=False):
    term: str
    translation: str
    definition: str
    example: str
    phonetic: str
    collocations: list[str]
    synonyms: list[str]
    antonyms: list[str]
    source: str


LIMIT = 512 * 1024


@lru_cache(maxsize=1)
def seed() -> dict[str, list[Suggestion]]:
    terms: dict[str, list[Suggestion]] = {}
    content = json.loads(Path(__file__).with_name("lexicon_seed.json").read_text(encoding="utf-8"))
    for entry in content:
        for translation in entry["translation"].split(", "):
            terms.setdefault(key(entry["term"]), []).append(
                {
                    "term": entry["term"],
                    "translation": translation,
                    "definition": entry.get("definition", ""),
                    "example": entry.get("example", ""),
                    "phonetic": entry.get("phonetic", ""),
                    "source": "DiLMS",
                    "collocations": entry.get("collocations", []),
                    "synonyms": entry.get("synonyms", []),
                    "antonyms": entry.get("antonyms", []),
                }
            )
    return terms


@lru_cache(maxsize=8)
def partition(path: str, index: int) -> dict[str, Any]:
    with ZipFile(path) as archive:
        return dict(json.loads(archive.read(f"{index:03}.json")))


def local(term: str) -> list[Suggestion]:
    normalized = key(term)
    result = {key(item["translation"]): item.copy() for item in seed().get(normalized, [])}
    path = getattr(settings, "VOCABULARY_PATH", "")
    if path and len(result) < 4:
        try:
            records = partition(path, crc32(normalized.encode("utf-8")) % 128).get(normalized, [])
            for spelling, phonetic, senses in records:
                for translations, definitions, _ in senses:
                    for translation in translations:
                        result.setdefault(
                            key(translation),
                            {
                                "term": spelling,
                                "translation": translation,
                                "phonetic": phonetic or "",
                                "definition": definitions[0] if definitions else "",
                                "source": "FreeDict + WikDict · Karl Bartel, Wiktionary, DBnary · CC BY-SA 4.0",
                            },
                        )
        except (OSError, KeyError, TypeError, BadZipFile, ValueError):
            if not result:
                raise Problem(503, "lexicon.offline", "Локальный словарь недоступен") from None
    return list(result.values())[:4]


def text(value: object) -> str:
    return value.strip()[:500] if isinstance(value, str) else ""


def parse_external(raw: bytes, term: str) -> list[Suggestion]:
    result: list[Suggestion] = []
    records = json.loads(raw)
    if not isinstance(records, list):
        raise TypeError
    for record in records:
        phonetic = text(record.get("phonetic")) or next(
            (text(row.get("text")) for row in record.get("phonetics", []) if row.get("text")), ""
        )
        for sense in record.get("meanings", []):
            for example in sense.get("definitions", []):
                if definition := text(example.get("definition")):
                    result.append(
                        {
                            "term": term,
                            "definition": definition,
                            "example": text(example.get("example")),
                            "phonetic": phonetic,
                            "source": "Free Dictionary API",
                        }
                    )
                    if len(result) >= 4:
                        return result
    return result


def external(term: str) -> list[Suggestion]:
    connection = HTTPSConnection("api.dictionaryapi.dev", timeout=4)
    try:
        connection.request(
            "GET", "/api/v2/entries/en/" + quote(term, safe=""), headers={"Accept": "application/json"}
        )
        with connection.getresponse() as response:
            if response.status == 404:
                return []
            raw = response.read(LIMIT + 1)
            if response.status != 200 or len(raw) > LIMIT:
                raise ValueError
            return parse_external(raw, term)
    except (OSError, HTTPException, ValueError, RecursionError, AttributeError, TypeError) as error:
        raise Problem(503, "lexicon.offline", "Внешний словарь недоступен") from error
    finally:
        connection.close()
