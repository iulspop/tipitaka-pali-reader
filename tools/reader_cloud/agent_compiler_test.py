import json
from pathlib import Path
import unittest

from agent_corpus import compile_graph
from agent_review import draft


class TestDecisions(unittest.TestCase):
    def test_publication(self):
        content = Path("build/content")
        catalog = json.loads(Path("build/routing-data.json").read_bytes())
        record = draft("dhp183", "gloss", "p2916-1", "p2916-4")["decision"]
        record.update(state="approved", reason="fixture", reviewer="fixture-a")
        with self.assertRaisesRegex(ValueError, "Second reviewer"):
            compile_graph(content, catalog, [record])
        record.update(second="fixture-b")
        graph, queue, _ = compile_graph(content, catalog, [record])
        self.assertEqual(len(queue["ambiguous"]), 102)
        self.assertEqual(sum(not r["direct"] for r in queue["candidates"].values()), 130)
        self.assertEqual(len(queue["sample"]), 25)
        self.assertEqual(len(graph["units"]["dhp183"]["relations"]), 1)
        self.assertNotIn("fixture-a", json.dumps(graph))
        for reviews in [[dict(record, targetHash="old")], [record, dict(record, version=2, state="withdrawn")]]:
            graph, _, _ = compile_graph(content, catalog, reviews)
            self.assertEqual(graph["units"]["dhp183"]["relations"], [])
        catalog["works"].reverse()
        with self.assertRaisesRegex(ValueError, "chapter order"):
            compile_graph(content, catalog, [])


if __name__ == "__main__":
    unittest.main()
