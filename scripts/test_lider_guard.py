import os
import sys
import unittest
from email.utils import formatdate
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parent))
import full_catalog
import ingest_supermarket_prices as prices
import lider_guard
import scrape_supermarkets as stores


class SharedGuardTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(patch.dict(os.environ, {
            "LIDER_GUARD_FILE": str(Path(temp.name) / "guard.json"),
            "LIDER_WINDOW_PAGES": "23",
        }))
        self.clock = self.enterContext(patch("time.time", return_value=100000))

    def test_rejected_catalog_pauses_search_but_other_stores_run(self):
        url = full_catalog.LIDER_TAXONOMY_URL
        error = HTTPError(url, 412, "Rejected", {"Retry-After": "18000"}, None)
        with patch.object(full_catalog, "urlopen", side_effect=error) as request:
            with self.assertRaisesRegex(RuntimeError, "HTTP 412"):
                full_catalog.fetch_text(url)
            request.assert_called_once()
        def ok(q, limit):
            return [], stores.SourceStatus("Other", q, "ok")
        with patch.object(prices, "scrape_lider") as search, patch.multiple(
            prices, scrape_acuenta=ok, scrape_santa_isabel=ok
        ), patch.object(prices, "scrape_jumbo", return_value={"status": "ok"}):
            result = prices.collect_snapshot(["arroz"], 5, True)
            search.assert_not_called()
            self.assertTrue(result["lider_paused"])
            self.assertEqual(len(result["source_status"]), 3)
        self.clock.return_value += 17999
        self.assertTrue(lider_guard.paused())
        self.clock.return_value += 1
        self.assertFalse(lider_guard.paused())

    def test_search_rejection_blocks_next_rotation_and_escalates(self):
        error = HTTPError("url", 412, "Rejected", {}, None)
        with patch.object(stores, "fetch", side_effect=error) as request:
            _, status = stores.scrape_lider("arroz", 5)
            self.assertIn("412", status.detail)
            request.assert_called_once()
        self.assertTrue(lider_guard.paused())
        self.clock.return_value += 14400
        self.assertFalse(lider_guard.paused())
        lider_guard.record_response(429, formatdate(132400, usegmt=True))
        self.clock.return_value += 14400
        self.assertTrue(lider_guard.paused())
        self.clock.return_value += 14400
        self.assertFalse(lider_guard.paused())
        lider_guard.record_response(200)
        self.assertTrue(lider_guard.paused())
        self.clock.return_value += 900
        self.assertFalse(lider_guard.paused())

    def test_search_spacing_and_no_transient_retry(self):
        def ok(q, limit):
            return [], stores.SourceStatus("Other", q, "ok")
        with patch.object(prices, "scrape_lider", return_value=(
            [], stores.SourceStatus("Lider", "arroz", "error", "timeout")
        )) as search, patch.multiple(prices, scrape_acuenta=ok, scrape_santa_isabel=ok), patch.object(
            prices, "scrape_jumbo", return_value={"status": "ok"}
        ), patch("time.monotonic", side_effect=[1, 4, 15]), patch("time.sleep") as sleep:
            result = prices.collect_snapshot(["arroz", "leche"], 5, True)
            self.assertEqual(search.call_count, 2)
            self.assertEqual(result["retries"], 0)
            sleep.assert_called_once_with(7)
