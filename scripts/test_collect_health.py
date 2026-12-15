import unittest
from unittest.mock import patch
from types import SimpleNamespace
from collect_health import allowed, next_batch, reviewed_hashes, external_candidates, collect, identify, Links


class CollectorTest(unittest.TestCase):
    def test_origin(self):
        for url in ['https://example.cl.fake.cl/x', 'https://user@example.cl/x',
                    'http://example.cl/x', 'https://example.cl/x?key=secret']:
            self.assertFalse(allowed(url, 'example.cl'))
        links = Links('https://www.example.cl/', 'example.cl')
        links.feed('<a href="/plan.pdf">a</a><a href="//evil.cl/ficha.pdf">b</a>')
        self.assertEqual(links.links, {'https://www.example.cl/plan.pdf'})

    @patch('builtins.print')
    @patch('collect_health.pages', return_value=['ST3264040'])
    @patch('collect_health.fetch', side_effect=lambda url, *_: (url, b'<loc>https://cotizadorsalud.cl/planes/st3264040/</loc>'))
    def test_external_queue(self, fetch, pages, output):
        plans = {i: {} for i in (67, 78, 80, 81, 99, 108)}
        plans[67]['ST3264040'] = 'preferente'
        args = SimpleNamespace(limit=1, batch=0, local=False)
        doc, = external_candidates(plans, args)['documents']
        self.assertTrue(doc['externalCopy'])
        self.assertEqual(doc['status'], 'changed')
        output.assert_called_once()
        with patch('collect_health.reviewed_hashes', return_value={(67, 'ST3264040'): doc['sha256']}):
            same = external_candidates(plans, args)
            self.assertEqual(same['unchanged'], 1)
            self.assertFalse(same['documents'])
        self.assertFalse(doc['exactSiteReviewed'])
        pages.return_value = ['ST32640401']
        self.assertEqual(external_candidates(plans, args)['documents'], [])

    def test_prioritizes_missing_and_rotates_rechecks(self):
        known = reviewed_hashes()
        self.assertEqual(len(known), 80)
        codes = ['ST3264040', 'NP3261005A', 'NEW']
        self.assertEqual(next_batch(codes, 67, known, 0, 1), ['NEW'])
        self.assertEqual(next_batch(codes, 67, known, 1, 8), ['NEW', 'NP3261005A'])

    def test_exact(self):
        self.assertIsNone(identify(['AA-10'], ['AA-1']))
        self.assertIsNone(identify(['AA-1 AA-2'], ['AA-1', 'AA-2']))
        self.assertEqual(identify(['Plan AA-1.'], ['AA-1']), 'AA-1')

    @patch('collect_health.pages', return_value=['AA-1', 'Clínica 50%'])
    @patch('collect_health.fetch', side_effect=lambda url, *_: (url, b''))
    def test_unreviewed_rotation(self, fetch, pages):
        def run(batch):
            return collect(107, {'AA-1': 'preferente', 'AA-2': 'preferente'},
                           SimpleNamespace(limit=1, batch=batch, local=False))['documents'][0]
        first = run(0)
        self.assertFalse(first['exactSiteReviewed'])
        self.assertEqual(first['candidatePages'], [2])
        pages.return_value = ['AA-2']
        self.assertNotEqual(first['sourceUrl'], run(1)['sourceUrl'])


if __name__ == '__main__':
    unittest.main()
