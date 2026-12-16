import unittest

from check_join_speech import english_edge, splices


class Checks(unittest.TestCase):
    def test_skip_crosses_only_muted_lines_and_uses_signed_samples(self):
        run = {"lines": [{"lang": lang} for lang in ("pi", "en", "pi", "pi", "en")],
               "doc": "a", "before": [0, 2, 4, 6, 8, 10], "cuts": [0, 1, 5, 6, 9, 10]}
        data = [-1, -32768, 0, 5, 32767, 1, 0, 0, 2, 0]
        rows = list(splices(run, data))
        self.assertEqual([(r["lang"], r["before"], r["cuts"]) for r in rows],
                         [("pi", 65535, 2), ("en", 3, 32767)])

    def test_anchor_uses_correct_side_and_rejects_ambiguous_matches(self):
        row = {"lang": "pi", "english": "Day and night.",
               "words": [["DAY", -900, -700], ["and", -700, -400],
                         ["night", -400, -100], ["unknown", 0, 50]]}
        self.assertEqual(english_edge(row), -100)
        row["lang"] = "en"
        self.assertEqual(english_edge(row), -900)
        row["words"] *= 2
        self.assertIsNone(english_edge(row))
        row["english"] = "Night"
        self.assertIsNone(english_edge(row))
        row["english"] = "Day and morning"
        self.assertIsNone(english_edge(row))


if __name__ == "__main__":
    unittest.main()
