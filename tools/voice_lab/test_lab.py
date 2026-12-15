import concurrent.futures
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import server


class LabTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.calls = []

        def fake(key, payload):
            self.calls.append(payload)
            return b'fake mp3', {'alignment': {'characters': ['a']}}

        self.lab = server.Lab(self.home, lambda: 'test-secret', fake)
        self.addCleanup(self.lab.db.close)
        self.config = dict(voice=server.VOICES[0]['id'], mode='Narration', text='Ānanda',
                           direction='[calm]', stability=.5, seed=42, source={})

    def test_env_refresh_and_priority(self):
        with patch.object(server, 'ROOT', self.home), patch.dict(os.environ, clear=True):
            self.assertEqual(server.api_key(), '')
            (self.home / '.env').write_text('export ELEVENLABS_API_KEY="file-secret" # ignored\n')
            self.assertEqual(server.api_key(), 'file-secret')
            os.environ['ELEVENLABS_API_KEY'] = 'env-secret'
            self.assertEqual(server.api_key(), 'env-secret')

    def test_cache_duplicate_and_revision(self):
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            results = list(pool.map(self.lab.render, [self.config] * 4))
        self.assertEqual(sum(not r['cached'] for r in results), 1)
        self.assertEqual(self.calls[0]['inputs'][0]['text'], '[calm]\nĀnanda')
        self.assertEqual(self.calls[0]['model_id'], 'eleven_v4')
        for change in [dict(text='Revised'), dict(direction='[chanting]'),
                       dict(voice=server.VOICES[1]['id']), dict(seed=7), dict(stability=1)]:
            self.assertFalse(self.lab.render(self.config | change)['cached'])
        self.assertNotIn('test-secret', json.dumps(self.lab.history()))

    def test_favorites_survive_restart(self):
        for mode in ['Narration', 'Chanting']:
            take = self.lab.render(self.config | dict(mode=mode, direction=f'[{mode}]'))
            self.lab.choose(dict(mode=mode, id=take['id'], notes='Review'))
        reopened = server.Lab(self.home, lambda: '')
        self.addCleanup(reopened.db.close)
        self.assertEqual(len(reopened.history()['choices']), 2)
        self.assertTrue(reopened.render(self.config | dict(direction='[Narration]'))['cached'])
        with self.assertRaises(ValueError):
            reopened.render(self.config)

    def test_british_only(self):
        self.assertEqual([v['name'] for v in self.lab.history()['voices']], ['George', 'Daniel'])
        old = self.config | dict(voice='nPczCjzI2devNBz1zQrb')
        self.lab.db.execute('INSERT INTO takes VALUES(?,?,?,?,?)', ('old', json.dumps(old), b'a', '{}', 0))
        self.assertEqual(self.lab.history()['takes'], [])
        with self.assertRaises(ValueError):
            self.lab.render(old)
        self.assertEqual(self.calls, [])

    def test_shared_library_and_shortlist(self):
        base = dict(voice_id='BritishA', gender='male', accent='british', language='en',
                    name='John - Quiet', description='Measured audiobook voice', use_case='narrative_story')
        pages = [
            dict(voices=[base, base | dict(language='fr', voice_id='WrongLang')],
                 has_more=True, total_count=3),
            dict(voices=[base | dict(voice_id='BritishB')], has_more=False, total_count=3)
        ]
        with patch.object(server, 'shared_page', side_effect=pages):
            self.lab.refresh()
        self.assertEqual(list(self.lab.shared), ['BritishA', 'BritishB'])
        self.assertEqual(self.lab.shared['BritishA']['tone'], 'Quiet')
        self.lab.shortlist('BritishB', True)
        self.lab.render(self.config | dict(voice='BritishA'))
        reopened = server.Lab(self.home, lambda: 'test')
        self.addCleanup(reopened.db.close)
        self.assertEqual(reopened.history()['stars'], ['BritishB'])
        self.assertEqual(len(reopened.history()['takes']), 1)
        reopened.shortlist('BritishB', False)
        self.assertEqual(self.lab.history()['stars'], [])
        with patch.object(server, 'shared_page', side_effect=OSError):
            with self.assertRaises(OSError):
                reopened.refresh()
        self.assertEqual(reopened.shared, self.lab.shared)

    def test_reject_long_or_empty(self):
        for text in ['', ' ', 'x' * 2000]:
            with self.assertRaises(ValueError):
                self.lab.render(self.config | dict(text=text))
        self.assertEqual(self.calls, [])

    def test_real_passages(self):
        corpus = server.Corpus()
        for q in ['SN1.1', 'DN 1', 'MN 10', 'sn56.11', 'Daily Chanting']:
            d = corpus.search(q)[0]
            rows = list(corpus.passages(d['id']))
            self.assertTrue(rows)
            if q == 'SN1.1':
                self.assertEqual(d['citation'], 'SN 1.1')
                self.assertIn('Sāvatthī', rows[1][1])
                self.assertTrue(all(int(n.split('.')[0]) < 11 for n, _ in rows))


if __name__ == '__main__':
    unittest.main()
