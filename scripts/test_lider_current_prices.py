import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

from scrape_supermarkets import SourceStatus, scrape_lider
import ingest_supermarket_prices as ingestion


class LiderCurrentPricesTest(unittest.TestCase):
    def test_scheduled_snapshot_excludes_optional_store_before_persistence(self):
        terms = [f"producto {i}" for i in range(14)]
        def source(store):
            return lambda q, limit: ([], SourceStatus(store, q, "ok"))

        with patch.object(ingestion.time, "sleep"), patch.object(sys, "argv", ["ingest", "--category-fronts", *terms]), patch.multiple(
            ingestion, scrape_santa_isabel=source("Santa Isabel"), scrape_lider=source("Lider"),
            scrape_acuenta=source("aCuenta")
        ), patch.object(ingestion, "scrape_jumbo", return_value={"products": [{}], "status": "ok"}), patch.object(
            ingestion, "scrape_irurzun", side_effect=AssertionError("Irurzun must run separately")
        ), patch.object(ingestion, "persist_snapshot", return_value={"status": "completed"}) as persist:
            self.assertEqual(ingestion.main(), 0)
        sources = persist.call_args.args[0]["source_status"]
        self.assertEqual(len(sources), 56)
        self.assertEqual({s["store"] for s in sources}, {"Jumbo", "Santa Isabel", "Lider", "aCuenta"})

    def test_scheduled_snapshot_still_fails_on_required_source(self):
        def ok(query, limit):
            return [], SourceStatus("Other", query, "ok")

        with patch.object(sys, "argv", ["ingest", "--category-fronts", "arroz"]), patch.multiple(
            ingestion, scrape_santa_isabel=ok, scrape_acuenta=ok
        ), patch.object(ingestion, "scrape_jumbo", return_value={"products": [{}], "status": "ok"}), patch.object(
            ingestion, "scrape_lider", return_value=([], SourceStatus("Lider", "arroz", "error", "HTTP Error 412"))
        ), patch.object(ingestion, "persist_snapshot", return_value={"status": "completed"}) as persist:
            self.assertEqual(ingestion.main(), 2)
            self.assertTrue(persist.call_args.args[0]["lider_paused"])

    def test_retry_transient_error_not_access_denial(self):
        def ok(query, limit):
            return [], SourceStatus("Other", query, "ok")

        with patch.object(ingestion, "scrape_jumbo", return_value={"status": "ok"}), patch.multiple(
            ingestion, scrape_acuenta=ok, scrape_irurzun=ok, scrape_lider=ok
        ), patch.object(ingestion, "scrape_unimarc") as unimarc, patch.object(ingestion.time, "sleep"), patch.object(
            ingestion, "scrape_santa_isabel", side_effect=[
                ([], SourceStatus("Santa Isabel", "arroz", "error", "HTTP Error 503")),
                ([], SourceStatus("Santa Isabel", "arroz", "ok")),
            ]
        ) as santa:
            result = ingestion.collect_snapshot(["arroz"], 5, category_fronts=True)
        self.assertEqual(result["retries"], 1)
        self.assertEqual(santa.call_count, 2)
        unimarc.assert_not_called()
        self.assertTrue(all(s["status"] == "ok" for s in result["source_status"]))
        self.assertFalse(ingestion.transient_error("HTTP Error 429 timeout"))

    def test_partial_snapshot_persists_valid_rows_but_signals_failure(self):
        snapshot = {"terms": ["pera"], "products": [{}], "fetched_at": "2026-12-23T12:00:00Z",
                    "source_status": [{"status": "ok"}], "elapsed_seconds": 1,
                    "lider_paused": False, "retries": 0}
        with patch.object(sys, "argv", ["ingest"]), patch.object(ingestion, "collect_snapshot", return_value=snapshot), \
                patch.object(ingestion, "persist_snapshot", return_value={"status": "partial"}) as persist:
            self.assertEqual(ingestion.main(), 2)
            persist.assert_called_once_with(snapshot)

    def test_pauses_only_lider_after_rejection(self):
        def ok(query, limit):
            return [], SourceStatus("Other", query, "ok")

        with patch.object(ingestion, "scrape_jumbo", return_value={}), patch.multiple(
            ingestion, scrape_santa_isabel=ok, scrape_acuenta=ok, scrape_irurzun=ok, scrape_unimarc=ok
        ), patch.object(ingestion, "scrape_lider", return_value=(
            [], SourceStatus("Lider", "arroz", "error", "HTTP Error 412: Precondition Failed")
        )) as lider:
            result = ingestion.collect_snapshot(["arroz", "leche"], 5)
        lider.assert_called_once_with("arroz", 5)
        self.assertEqual(sum(item["query"] == "leche" for item in result["source_status"]), 5)

    def test_search_price_wins_over_old_listing_price(self):
        sku = "00780292077754"
        current = {
            "usItemId": sku,
            "offerId": "5101",
            "name": "Leche Entera Natural Caja 1 l, 1 L",
            "brand": {"name": "Colun"},
            "canonicalUrl": f"/ip/leche/{sku}",
            "price": 1290,
            "canAddToCart": True,
        }
        old_listing = {"@type": "Product", "name": current["name"], "offers": {"price": 790}}
        page = (
            f'<script type="application/ld+json">{json.dumps(old_listing)}</script>'
            f'<script id="__NEXT_DATA__">{json.dumps({"products": [current]})}</script>'
        )
        with patch("scrape_supermarkets.fetch", return_value=page) as fetch:
            products, status = scrape_lider("leche entera colun", 5)
        self.assertIn("/search?q=leche+entera+colun", fetch.call_args.args[0])
        self.assertEqual(status.status, "ok")
        self.assertEqual([(product.sku, product.price) for product in products], [(sku, 1290)])


if __name__ == "__main__":
    unittest.main()
