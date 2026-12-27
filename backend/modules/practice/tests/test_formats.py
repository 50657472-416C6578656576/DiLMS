from django.test import SimpleTestCase

from ..domain import InvalidAnswer, QuestionData, check


class GradingTests(SimpleTestCase):
    def test_duplicate_tokens_preserve_multiplicity(self) -> None:
        question = QuestionData(
            "order",
            [{"id": 1, "text": "I"}, {"id": 2, "text": "that"}, {"id": 3, "text": "that"}],
            [1, 2, 3],
        )
        self.assertTrue(check(question, {"type": "order", "value": [1, 3, 2]}, submit=True, files=False))
        self.assertFalse(
            check(question, {"type": "order", "value": [2, 1, 3]}, submit=True, files=False)
        )
        for value in [[1, 2], [1, 2, 2], [1, 2, 5]]:
            with self.assertRaises(InvalidAnswer):
                check(question, {"type": "order", "value": value}, submit=True, files=False)
        self.assertFalse(check(question, {"type": "order", "value": [2]}, submit=False, files=False))

    def test_text_selection_matching_listening_and_manual(self) -> None:
        self.assertTrue(
            check(
                QuestionData("fix", [], ["It's fine"]),
                {"type": "text", "value": " IT’S   FINE "},
                submit=True,
                files=False,
            )
        )
        options: list[dict[str, str | int]] = [{"id": 1, "text": "X"}, {"id": 2, "text": "Y"}]
        for kind, key, value in [("choice", [1], 1), ("multi", [1, 2], [2, 1])]:
            self.assertTrue(
                check(
                    QuestionData(kind, options, list(key)),
                    {"type": kind, "value": value},
                    submit=True,
                    files=False,
                )
            )
        pairs: list[dict[str, str | int]] = [{"id": 1, "side": "left"}, {"id": 2, "side": "right"}]
        self.assertTrue(
            check(
                QuestionData("match", [dict(p) for p in pairs], [2]),
                {"type": "match", "value": [{"left": 1, "right": 2}]},
                submit=True,
                files=False,
            )
        )
        self.assertTrue(
            check(
                QuestionData("listening", options, ["A", "bee | B"]),
                {"type": "listening", "value": [{"id": 2, "text": "b"}, {"id": 1, "text": "a"}]},
                submit=True,
                files=False,
            )
        )
        for kind, answer in [
            ("open", {"type": "text", "value": ""}),
            ("voice", {"type": "voice", "value": "audio"}),
        ]:
            self.assertIsNone(check(QuestionData(kind, [], []), dict(answer), submit=True, files=True))
            with self.assertRaises(InvalidAnswer):
                check(QuestionData(kind, [], []), dict(answer), submit=True, files=False)
