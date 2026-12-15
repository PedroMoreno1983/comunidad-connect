import unittest
from unittest.mock import patch
from types import SimpleNamespace
from collect_health import allowed, collect, identify, Links


class CollectorTest(unittest.TestCase):
    def test_origin(self):
        for url in ['https://example.cl.fake.cl/x', 'https://user@example.cl/x',
                    'http://example.cl/x', 'https://example.cl/x?key=secret']:
            self.assertFalse(allowed(url, 'example.cl'))
        links = Links('https://www.example.cl/', 'example.cl')
        links.feed('<a href="/plan.pdf">a</a><a href="//evil.cl/ficha.pdf">b</a>')
        self.assertEqual(links.links, {'https://www.example.cl/plan.pdf'})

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
