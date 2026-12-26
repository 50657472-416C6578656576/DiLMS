import json
from zipfile import ZipFile

from django.test import SimpleTestCase

from studio import wikdict
from studio.training import normalize_answer


class LocalDictionaryTests(SimpleTestCase):
    def test_case_punctuation_multiword_and_missing_transcription(self):
        for spelling, expected in [
            ("  GOOD\u00a0 morning  ", "доброе утро"),
            ("DON’T", "не"),
            ("mother‑in‐law", "тёща"),
            ("look   for\u200bward to", "ждать с нетерпением"),
            ("read", "читать"),
            ("teaCHer", "учитель"),
        ]:
            with self.subTest(term=spelling):
                self.assertEqual(wikdict.key_for(spelling), normalize_answer(spelling).casefold())
                self.assertIn(expected, [row["translation"] for row in wikdict.lookup(spelling)])
        self.assertNotIn("phonetic", wikdict.lookup("look forward to")[0])
        self.assertEqual(wikdict.lookup("  "), [])
        self.assertEqual(wikdict.lookup("nonexistent-example-xyzy"), [])

    def test_homonyms_keep_their_own_definition_and_source(self):
        rows = wikdict.lookup("bank")
        meanings = {row["translation"]: row["definition"] for row in rows}
        self.assertEqual(len(rows), 4)
        self.assertEqual(len(meanings), 4)
        self.assertIn("institution", meanings["банк"])
        self.assertIn("river", meanings["берег"])
        for row in rows:
            self.assertEqual(row["term"], "bank")
            self.assertEqual(row["source"], "WikDict")
            self.assertTrue(row["phonetic"].startswith("/"))
        self.assertEqual(wikdict.lookup("apple")[0]["translation"], "яблоко")

    def test_cache_is_bounded_and_never_exposes_its_mutable_data(self):
        wikdict._load.cache_clear()
        self.addCleanup(wikdict._load.cache_clear)
        first = wikdict.lookup("cat")
        first[0]["translation"] = "changed"
        self.assertEqual(wikdict.lookup("CAT")[0]["translation"], "кошка")
        info = wikdict._load.cache_info()
        self.assertEqual((info.hits, info.misses, info.currsize), (1, 1, 1))
        self.assertLess(info.maxsize, wikdict.PARTITIONS)

    def test_full_release_all_keys_routable_no_markup_and_attribution(self):
        keys = entries = senses = 0
        with ZipFile(wikdict.ARCHIVE) as archive:
            notice = archive.read("NOTICE.txt").decode()
            for credit in ("Karl Bartel", "Wiktionary", "DBnary", "CC BY-SA 4.0", "2026.11.26"):
                self.assertIn(credit, notice)
            for i in range(wikdict.PARTITIONS):
                name = f"{i:03}.json"
                self.assertEqual(archive.getinfo(name).date_time, (1980, 1, 1, 0, 0, 0))
                payload = archive.read(name).decode()
                self.assertNotRegex(payload, r"<[/\w]|\[\[\"?[a-zA-Zа-яА-Я]+\||\{\{|https?://")
                bucket = json.loads(payload)
                keys += len(bucket)
                for key, records in bucket.items():
                    self.assertEqual(wikdict.partition(key), i)
                    entries += len(records)
                    for word, _, groups in records:
                        self.assertEqual(normalize_answer(word).casefold(), key)
                        senses += len(groups)
                        for translations, definitions, variants in groups:
                            self.assertTrue(translations)
                            self.assertGreaterEqual(variants, 1)
                            for value in translations + definitions:
                                self.assertNotIn("[[", value)
                                self.assertNotIn("]]", value)
        self.assertEqual((keys, entries, senses), (59357, 64622, 83058))
