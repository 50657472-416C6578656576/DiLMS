"""Rebuild the redistributable dictionary from the pinned WikDict TEI release."""

import argparse
import hashlib
import html
import json
import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps/backend"))
from studio.wikdict import ARCHIVE, PARTITIONS, key_for, partition

SHA256 = "8cfcbc715f7e58580b1d3e2696c8f069fac6b3970eb2141acef3f114a659811d"
NS = {"t": "http://www.tei-c.org/ns/1.0", "xml": "http://www.w3.org/XML/1998/namespace"}
NOTICE = f"""English-Русский FreeDict+WikDict dictionary, 2026.11.26
Maintained and published by Karl Bartel, https://www.wikdict.com/page/download
Based on Wiktionary contributors' data (https://www.wiktionary.org/)
via DBnary (https://kaiko.getalp.org/about-dbnary/). FreeDict: https://freedict.org/
Source: https://download.wikdict.com/dictionaries/tei/recommended/eng-rus.tei
SHA-256: {SHA256}
Adapted for DiLMS: converted TEI to partitioned JSON, normalized keys and translations,
removed markup and duplicate variants, selected one pronunciation per entry.
Original and adapted dictionary data: CC BY-SA 4.0 International
https://creativecommons.org/licenses/by-sa/4.0/
"""


def plain(element):
    text = html.unescape("".join(element.itertext())).replace("<nowiki/>", "")
    text = re.sub(r"\[\[(?:[^|\[\]]*\|)?([^\[\]]+)\]\]", r"\1", text)
    return " ".join(text.split())


def pronunciation(entry):
    for node in entry.findall("t:form/t:pron", NS):
        # Exclude incomplete variants, regional annotations and reference templates.
        value = plain(node).partition("<")[0].strip()
        if re.fullmatch(r"/[^/<>\[\]{}|]+/|\[[^/<>\[\]{}|]+\]", value) and "-" not in value:
            return value
    return ""


def index(source):
    buckets = [{} for _ in range(PARTITIONS)]
    count = 0
    for _, entry in ET.iterparse(source, events=("end",)):
        if entry.tag != f"{{{NS['t']}}}entry":
            continue
        word = plain(entry.find("t:form/t:orth", NS))
        key = key_for(word)
        senses = []
        for sense in entry.findall("t:sense", NS):
            translations = [
                plain(node).replace("\u0301", "")
                for node in sense.findall('t:cit[@type="trans"][@xml:lang="ru"]/t:quote', NS)
            ]
            definitions = [plain(node) for node in sense.findall("t:sense/t:def", NS)]
            if not translations or not all(translations):
                raise ValueError(f"Missing Russian translation for {word!r}")
            # A stressed and a plain spelling of the same word are one suggestion.
            variants = Counter(translations)
            ordered = sorted(variants, key=variants.get, reverse=True)
            senses.append([ordered, list(dict.fromkeys(definitions)), variants[ordered[0]]])
        if not key or not senses:
            raise ValueError(f"Invalid entry for {word!r}")
        buckets[partition(key)].setdefault(key, []).append([word, pronunciation(entry), senses])
        entry.clear()
        count += 1
    return count, buckets


def write_part(archive, name, data):
    info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tei", type=Path)
    parser.add_argument("--output", type=Path, default=ARCHIVE)
    args = parser.parse_args()
    with args.tei.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != SHA256:
            parser.error("Expected the WikDict 2026.11.26 release. See docs/lexicon.md.")
        source.seek(0)
        count, buckets = index(source)
    result = BytesIO()
    with ZipFile(result, "w") as archive:
        for i, bucket in enumerate(buckets):
            payload = json.dumps(bucket, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            write_part(archive, f"{i:03}.json", payload)
        write_part(archive, "NOTICE.txt", NOTICE)
    args.output.write_bytes(result.getvalue())
    print(f"{count} entries, {sum(map(len, buckets))} keys, {result.tell()} bytes")


if __name__ == "__main__":
    main()
