"""Read one partition of the bundled English–Russian WikDict index per lookup."""

import json
from collections import Counter
from functools import lru_cache
from pathlib import Path
from unicodedata import normalize
from zipfile import ZipFile
from zlib import crc32

ARCHIVE = Path(__file__).with_suffix(".zip")
PARTITIONS = 128

# This module is also imported by the standalone index builder, without Django.
# Keep normalization aligned with training.normalize_answer (covered by tests).
PUNCTUATION = str.maketrans("’‘ʼ‐‑", "'''--", "\u00ad\u200b\u200c\u200d\u2060\ufeff")


def key_for(term: str) -> str:
    return " ".join(normalize("NFC", term.translate(PUNCTUATION)).split()).lower().casefold()


def partition(key: str) -> int:
    return crc32(key.encode("utf-8")) % PARTITIONS


@lru_cache(maxsize=8)
def _load(index: int) -> dict:
    with ZipFile(ARCHIVE) as archive:
        return json.loads(archive.read(f"{index:03}.json"))


def lookup(term: str) -> list[dict]:
    key = key_for(term)
    if not key:
        return []
    entries = _load(partition(key)).get(key, ())
    # Prefer the ordinary lower-case word over a proper name. Offer the first
    # translation of each sense before alternate translations of that sense.
    senses = [
        (word, phonetic, translations, definitions, variants)
        for word, phonetic, groups in entries
        for translations, definitions, variants in groups
    ]
    # Recurring translations are more useful than many specialised alternatives.
    # Order whole senses so that a definition always travels with its own quote.
    frequency = Counter(text for _, _, translations, _, _ in senses for text in translations)
    senses.sort(key=lambda row: (row[0] != key, -frequency[row[2][0]], -row[4], not row[3]))
    suggestions = {}
    for primary in (True, False):
        for word, phonetic, translations, definitions, _ in senses:
            for translation in translations[:1] if primary else sorted(translations[1:], key=len):
                suggestions.setdefault(
                    translation.casefold(),
                    {
                        "term": word,
                        "translation": translation,
                        "definition": definitions[0] if definitions else "",
                        **({"phonetic": phonetic} if phonetic else {}),
                        "source": "WikDict",
                    },
                )
                if len(suggestions) == 4:
                    return list(suggestions.values())
    return list(suggestions.values())
