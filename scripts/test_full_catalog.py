#!/usr/bin/env python3

from __future__ import annotations

import html
import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import full_catalog
import ingest_full_supermarket_catalog as ingest

from full_catalog import (
    ACUENTA_FALLBACK_CATEGORIES,
    JUMBO_CATEGORIES,
    CatalogCoverageWarning,
    acuenta_categories_from_html,
    acuenta_category_looks_promotional,
    crawl_acuenta,
    crawl_lider,
    crawl_santa,
    extract_santa_render_data,
    extract_next_flight_stream,
    jumbo_category_page_url,
    jumbo_category_coverage_sufficient,
    jumbo_page_count_from_links,
    jumbo_pagination_target,
    jumbo_payload_candidates,
    lider_department_browse_urls,
    lider_departments_from_search,
    lider_rotation_slice,
    parse_acuenta_categories,
    parse_acuenta_category_page,
    parse_irurzun_products,
    parse_jumbo_html,
    parse_jumbo_payload,
    parse_lider_browse_page,
    parse_lider_browse_products,
    parse_santa_render_data,
    parse_santa_listing_html,
    parse_santa_vtex_products,
    santa_department_slugs,
    santa_products_from_listing,
    santa_vtex_sku_url,
    parse_tottus_categories,
    parse_tottus_page,
    parse_unimarc_next_data,
    santa_categories,
    unique_products,
)
from scrape_supermarkets import santa_isabel_search_url, scrape_lider, scrape_santa_isabel


class FullCatalogParserTests(unittest.TestCase):
    def test_lider_price_refresh_keeps_cart_sku_from_product_url(self) -> None:
        # The live price refresh reads the buyer-facing Next.js search data.
        # Keep the cart SKU and canonical product URL from that source.
        catalog = {"props": {"pageProps": {"initialData": {"searchResult": {
            "itemStacks": [{"items": [{
                "usItemId": "00780257527115",
                "canonicalUrl": "/ip/leche/leche-natural/00780257527115",
                "name": "Leche natural 1 L",
                "priceInfo": {"currentPrice": {"price": 1000}},
                "canAddToCart": True,
            }]}],
        }}}}}
        page = f'<script id="__NEXT_DATA__">{json.dumps(catalog)}</script>'
        with patch("scrape_supermarkets.fetch", return_value=page):
            products, status = scrape_lider("leche", 5)
        self.assertEqual(status.status, "ok")
        self.assertEqual(len(products), 1)
        self.assertEqual(products[0].sku, "00780257527115")
        self.assertEqual(products[0].ean, "00780257527115")
        self.assertEqual(
            products[0].product_url,
            "https://super.lider.cl/ip/leche/leche-natural/00780257527115",
        )

    def test_jumbo_crawls_panaderia_and_fiambres_not_just_eight_aisles(self) -> None:
        self.assertIn("panaderia-y-pasteleria", JUMBO_CATEGORIES)
        self.assertIn("quesos-y-fiambres", JUMBO_CATEGORIES)
        self.assertIn("chocolates-galletas-y-snacks", JUMBO_CATEGORIES)
        self.assertIn("belleza-y-cuidado-personal", JUMBO_CATEGORIES)
        self.assertIn("bebe-y-jugueteria", JUMBO_CATEGORIES)
        self.assertIn("hogar-electro-y-libreria", JUMBO_CATEGORIES)
        self.assertNotIn("desayuno-y-dulces", JUMBO_CATEGORIES)
        self.assertNotIn("congelados", JUMBO_CATEGORIES)
        self.assertNotIn("cuidado-personal-y-bebe", JUMBO_CATEGORIES)
        self.assertNotIn("hogar", JUMBO_CATEGORIES)
        self.assertGreaterEqual(len(JUMBO_CATEGORIES), 12)

    def test_acuenta_uses_stable_categories_when_homepage_is_blocked(self) -> None:
        categories = acuenta_categories_from_html("")
        self.assertEqual(categories, list(ACUENTA_FALLBACK_CATEGORIES))
        self.assertIn(("Despensa", "despensa/05"), categories)

    def test_acuenta_does_not_lead_with_luka_promo_shell(self) -> None:
        # Run 77: homepage discovery opened on "Luka, dos y tres lukas"
        # (total>0, zero SKUs) and aborted in 1.77s. Grocery aisles first.
        self.assertTrue(
            acuenta_category_looks_promotional("Luka, dos y tres lukas", "luka-dos-y-tres-lukas/01")
        )
        self.assertFalse(acuenta_category_looks_promotional("Despensa", "despensa/05"))
        category_tree = (
            '{"active":true,"boost":1,"hasChildren":false,'
            '"categoryNamesPath":"/Luka","isAvailableInHome":true,'
            '"level":1,"name":"Luka, dos y tres lukas","path":"/01",'
            '"reference":"01","slug":"luka-dos-y-tres-lukas/01"}'
            '{"active":true,"boost":1,"hasChildren":true,'
            '"categoryNamesPath":"/Despensa","isAvailableInHome":true,'
            '"level":1,"name":"Despensa","path":"/05","reference":"05",'
            '"slug":"despensa/05"}'
        )
        encoded = json.dumps(category_tree, ensure_ascii=False)
        page_html = f"<script>self.__next_f.push([1,{encoded}])</script>"
        categories = acuenta_categories_from_html(page_html)
        self.assertEqual(categories[0], ("Mascotas", "mascotas/88"))
        self.assertIn(("Despensa", "despensa/05"), categories)
        self.assertFalse(any("luka" in slug for _, slug in categories))

    def test_acuenta_skips_empty_aisles_and_keeps_grocery_skus(self) -> None:
        from unittest.mock import patch

        product = (
            'a1:{"name":"Arroz Caja 10 unidades","price":1590,'
            '"photosUrl":"$a2","sku":"123","ean":"$a3",'
            '"slug":"arroz-123","brand":"Acuenta","stock":8,'
            '"promotion":null,"__typename":"CatalogProductModel","index":0}\n'
            'a2:["https://img/arroz.jpg"]\n'
            'a3:["7800000000123"]\n'
        )
        pagination = '"pagination":{"page":1,"pages":1,"total":{"value":1,"relation":"eq"}}'
        encoded = json.dumps(product + pagination, ensure_ascii=False)
        despensa_html = f"<script>self.__next_f.push([1,{encoded}])</script>"

        def fake_fetch(url: str, timeout: int = 35, missing_statuses=(), headers=None) -> str:
            if "despensa/05" in url:
                return despensa_html
            return "<html><body>empty</body></html>"

        products: list[object] = []
        with patch("full_catalog.fetch_text", side_effect=fake_fetch):
            with self.assertRaises(CatalogCoverageWarning):
                for item in crawl_acuenta(max_pages=1):
                    products.append(item)
        self.assertEqual(len(products), 1)
        self.assertEqual(getattr(products[0], "sku"), "123")
        self.assertEqual(getattr(products[0], "query"), "Despensa")

    def test_jumbo_paginates_by_url_not_visible_page_41_button(self) -> None:
        self.assertEqual(
            jumbo_category_page_url("lacteos-huevos-y-congelados", 1),
            "https://www.jumbo.cl/lacteos-huevos-y-congelados",
        )
        self.assertEqual(
            jumbo_category_page_url("lacteos-huevos-y-congelados", 41),
            "https://www.jumbo.cl/lacteos-huevos-y-congelados?page=41",
        )
        source = Path(__file__).with_name("full_catalog.py").read_text(encoding="utf-8")
        self.assertIn("jumbo_category_page_url", source)
        self.assertNotIn("does not expose a visible control", source)
        self.assertIn("_playwright_goto_with_retry", source)

    def test_jumbo_stops_at_pager_last_page_not_inflated_bff_total(self) -> None:
        from full_catalog import jumbo_final_page

        self.assertEqual(jumbo_final_page(None, 40, 41), (40, False))
        self.assertEqual(jumbo_final_page(2, 40, 41), (2, False))
        self.assertEqual(jumbo_final_page(None, 1, 1), (200, True))

    def test_jumbo_coverage_accepts_filtered_tail_but_rejects_early_cutoff(self) -> None:
        self.assertTrue(jumbo_category_coverage_sufficient(2873, 3760))
        self.assertTrue(jumbo_category_coverage_sufficient(437, 520))
        self.assertFalse(jumbo_category_coverage_sufficient(77, 1880))
        self.assertFalse(jumbo_category_coverage_sufficient(119, 640))

    def test_tottus_categories_split_catalog_below_page_cap(self) -> None:
        payload = json.dumps(
            {
                "data": {
                    "facets": [
                        {
                            "name": "Categoría",
                            "values": [
                                {"id": "CATG27055", "title": "Despensa", "count": 2635},
                                {
                                    "id": "CATG27084",
                                    "title": "Cuidado Personal",
                                    "count": 2277,
                                },
                            ],
                        }
                    ]
                }
            }
        )
        self.assertEqual(
            parse_tottus_categories(payload),
            [("CATG27055", "Despensa", 2635), ("CATG27084", "Cuidado Personal", 2277)],
        )

    def test_tottus_page_parses_total_and_offer(self) -> None:
        payload = json.dumps(
            {
                "data": {
                    "pagination": {"count": 17887, "perPage": 48},
                    "results": [
                        {
                            "displayName": "Arroz Grado 2 1 kg",
                            "brand": "Tottus",
                            "skuId": "123",
                            "url": "https://www.tottus.cl/tottus-cl/articulo/123",
                            "mediaUrls": ["https://img/123.jpg"],
                            "prices": [
                                {"type": "internetPrice", "price": ["1.090"], "crossed": False},
                                {"type": "normalPrice", "price": ["1.390"], "crossed": True},
                            ],
                        }
                    ],
                }
            }
        )
        products, total, per_page = parse_tottus_page(payload)
        self.assertEqual((total, per_page), (17887, 48))
        self.assertEqual(products[0].price, 1090)
        self.assertEqual(products[0].list_price, 1390)
        self.assertEqual(products[0].sku, "123")

    def test_unimarc_next_data_parses_products_and_resource_total(self) -> None:
        payload = json.dumps(
            {
                "props": {
                    "pageProps": {
                        "dehydratedState": {
                            "queries": [
                                {
                                    "state": {
                                        "data": {
                                            "resource": "1614",
                                            "availableProducts": [
                                                {
                                                    "name": "Arroz Tucapel 1 kg",
                                                    "brand": "Tucapel",
                                                    "itemId": "sku-1",
                                                    "slug": "arroz-tucapel-1-kg",
                                                    "images": ["https://img/arroz.jpg"],
                                                    "sellers": [
                                                        {
                                                            "price": 1290,
                                                            "listPrice": 1490,
                                                            "availableQuantity": 8,
                                                        }
                                                    ],
                                                }
                                            ],
                                        }
                                    }
                                }
                            ]
                        }
                    }
                }
            }
        )
        products, total = parse_unimarc_next_data(payload, "despensa")
        self.assertEqual(total, 1614)
        self.assertEqual(products[0].store, "Unimarc")
        self.assertEqual(products[0].price, 1290)

    def test_jumbo_page_count_reads_rendered_pagination_links(self) -> None:
        hrefs = [
            "/frutas-y-verduras?page=2",
            "https://www.jumbo.cl/frutas-y-verduras?sort=asc&page=16",
            None,
        ]
        self.assertEqual(jumbo_page_count_from_links(hrefs), 16)

    def test_jumbo_pagination_uses_anchor_target_instead_of_click(self) -> None:
        self.assertEqual(
            jumbo_pagination_target(
                "https://www.jumbo.cl/frutas-y-verduras",
                "/frutas-y-verduras?page=2",
            ),
            "https://www.jumbo.cl/frutas-y-verduras?page=2",
        )
        self.assertIsNone(
            jumbo_pagination_target(
                "https://www.jumbo.cl/frutas-y-verduras",
                None,
            )
        )

    def test_jumbo_payload_candidates_find_nested_browser_response(self) -> None:
        payload = {
            "data": {
                "catalog": {
                    "results": 617,
                    "products": [
                        {
                            "reference": "123",
                            "items": [
                                {
                                    "skuId": "sku-1",
                                    "name": "Leche Entera 1 L",
                                    "price": 1190,
                                    "stock": True,
                                }
                            ],
                        }
                    ],
                }
            }
        }
        candidates = list(jumbo_payload_candidates(payload))
        self.assertEqual(len(candidates), 1)
        self.assertEqual(candidates[0]["results"], 617)

    def test_jumbo_payload_parses_current_category_response(self) -> None:
        products, total = parse_jumbo_payload(
            {
                "results": 3742,
                "products": [
                    {
                        "reference": "888644",
                        "slug": "mermelada-light",
                        "brand": "Watt's",
                        "items": [
                            {
                                "skuId": "4333",
                                "price": 1190,
                                "listPrice": 1730,
                                "name": "Mermelada Light 200 g",
                                "stock": True,
                                "images": ["https://img/jumbo.jpg"],
                            }
                        ],
                    }
                ],
            },
            "despensa",
        )
        self.assertEqual(total, 3742)
        self.assertEqual(products[0].product_url, "https://www.jumbo.cl/mermelada-light/p")
        self.assertEqual(products[0].list_price, 1730)

    def test_jumbo_html_parses_server_rendered_json_ld(self) -> None:
        document = {
            "@context": "https://schema.org",
            "@type": "ItemList",
            "itemListElement": [
                {
                    "@type": "ListItem",
                    "position": 1,
                    "item": {
                        "@type": "Product",
                        "name": "Arroz Grado 1 1 kg",
                        "url": "https://www.jumbo.cl/arroz-grado-1-2034586/p",
                        "image": "https://img/jumbo-arroz.jpg",
                        "brand": {"@type": "Brand", "name": "Miraflores"},
                        "offers": {
                            "@type": "Offer",
                            "priceCurrency": "CLP",
                            "price": 2290,
                            "availability": "https://schema.org/InStock",
                        },
                    },
                }
            ],
        }
        page_html = (
            "<html><body><h1>Despensa</h1><p>3.736 productos</p>"
            f'<script type="application/ld+json">{json.dumps(document)}</script>'
            "</body></html>"
        )
        products, total = parse_jumbo_html(page_html, "despensa")
        self.assertEqual(total, 3736)
        self.assertEqual(len(products), 1)
        self.assertEqual(products[0].store, "Jumbo")
        self.assertEqual(products[0].price, 2290)
        self.assertEqual(products[0].brand, "Miraflores")
        self.assertEqual(products[0].sku, "2034586")
        self.assertEqual(
            products[0].product_url,
            "https://www.jumbo.cl/arroz-grado-1-2034586/p",
        )

    def test_jumbo_html_reads_counts_across_nested_markup(self) -> None:
        document = {
            "@context": "https://schema.org",
            "@type": "ItemList",
            "itemListElement": [
                {
                    "item": {
                        "@type": "Product",
                        "name": "Leche Entera 1 L",
                        "url": "https://www.jumbo.cl/leche-entera-1234567/p",
                        "offers": {
                            "price": 1190,
                            "availability": "https://schema.org/InStock",
                        },
                    }
                }
            ],
        }
        page_html = (
            '<span class="total">617</span><span> productos</span>'
            '<label>Página <strong>1</strong> de <strong>16</strong></label>'
            f'<script type="application/ld+json">{json.dumps(document)}</script>'
        )
        products, total = parse_jumbo_html(page_html, "lacteos")
        self.assertEqual(len(products), 1)
        self.assertEqual(total, 617)

    def test_santa_render_data_and_menu_categories(self) -> None:
        render_data = {
            "menu": {
                "acf": {
                    "items": [
                        {"title": "Despensa", "url": "/despensa", "active": True},
                        {
                            "title": "Marcas",
                            "url": "/marcas-exclusivas",
                            "active": True,
                        },
                        {
                            "title": "Subcategoría",
                            "url": "/despensa/arroz",
                            "active": True,
                        },
                    ]
                }
            },
            "plp": {
                "plp_products": {
                    "products": [
                        {
                            "productName": "Leche Entera 1 L",
                            "brand": "Colun",
                            "linkText": "leche-entera",
                            "items": [
                                {
                                    "itemId": "si-1",
                                    "ean": "7800000000001",
                                    "images": [{"imageUrl": "https://img/santa.jpg"}],
                                    "sellers": [
                                        {
                                            "commertialOffer": {
                                                "Price": 990,
                                                "ListPrice": 1090,
                                                "AvailableQuantity": 4,
                                            }
                                        }
                                    ],
                                }
                            ],
                        }
                    ]
                }
            },
        }
        encoded = json.dumps(json.dumps(render_data, ensure_ascii=False))
        extracted = extract_santa_render_data(f"<script>window.__renderData = {encoded}</script>")
        self.assertEqual(santa_categories(extracted), ["despensa"])
        products = parse_santa_render_data(extracted, "despensa")
        self.assertEqual(products[0].price, 990)
        self.assertEqual(products[0].ean, "7800000000001")

    @staticmethod
    def _santa_vtex_product(item_id: str, ean: str | None, stock: int = 10) -> dict:
        # Forma real de santaisabel.vtexcommercestable.com.br (17-oct-2026).
        return {
            "productId": f"p{item_id}",
            "productName": f"Producto {item_id}",
            "brand": "Soprole",
            "linkText": f"producto-{item_id}",
            "items": [{
                "itemId": item_id,
                "ean": ean,
                "images": [{"imageUrl": f"https://santaisabel.vteximg.com.br/{item_id}.jpg"}],
                "sellers": [{"commertialOffer": {
                    "Price": 1150.0, "ListPrice": 1290.0, "AvailableQuantity": stock,
                }}],
            }],
        }

    @staticmethod
    def _santa_listing_html(entries: list[tuple[str, str, int]], total: int,
                            carousel: list[tuple[str, str, int]] = ()) -> str:
        # Tarjetas como las sirve santaisabel.cl (Next.js) desde el 15-oct-2026.
        def card(sku: str, name: str, price: int, listing: str) -> str:
            impression = {"name": name, "id": sku, "refId": f"r{sku}", "brand": "Soprole",
                          "price": price, "list": listing, "stock": True}
            return f'<div data-gtm-impression="{html.escape(json.dumps(impression))}"></div>'

        cards = [card(*entry, "PLP Categorías: Despensa") for entry in entries]
        cards += [card(*entry, "PLP - Los más vendidos") for entry in carousel]
        return f'<div data-cnstrc-num-results="{total}"></div>' + "".join(cards)

    def test_santa_department_slugs_skip_collections(self) -> None:
        tree = json.dumps([
            {"id": 1, "url": "https://santaisabel.vtexcommercestable.com.br/lacteos-huevos-y-congelados"},
            {"id": 27, "url": "https://santaisabel.vtexcommercestable.com.br/despensa"},
            {"id": 938, "url": "https://santaisabel.vtexcommercestable.com.br/marcas-exclusivas"},
            {"id": 189, "url": "https://santaisabel.vtexcommercestable.com.br/mypes"},
        ])
        self.assertEqual(santa_department_slugs(tree), ["lacteos-huevos-y-congelados", "despensa"])
        self.assertEqual(santa_department_slugs("<html>"), [])

    def test_santa_listing_html_reads_plp_cards_only(self) -> None:
        page = self._santa_listing_html(
            [("887", "Leche Soprole Entera Natural 1 L", 1150)], 1670,
            carousel=[("2922", "Café Nescafé 200 g", 9890)],
        )
        listing, total = parse_santa_listing_html(page)
        self.assertEqual(total, 1670)
        self.assertEqual([entry["id"] for entry in listing], ["887"])
        self.assertEqual(parse_santa_listing_html("<!DOCTYPE html><html></html>"), ([], 0))

    def test_santa_listing_gets_ean_from_vtex_and_keeps_site_price(self) -> None:
        listing, _ = parse_santa_listing_html(self._santa_listing_html(
            [("887", "Producto 887", 990), ("404", "Solo en el sitio", 500)], 2,
        ))
        vtex = json.dumps([self._santa_vtex_product("887", "7802900001308")])
        products = santa_products_from_listing(listing, vtex, "despensa")
        self.assertEqual(len(products), 2)
        self.assertEqual(products[0].ean, "7802900001308")
        self.assertEqual(products[0].gtin, "7802900001308")
        self.assertEqual(products[0].price, 990)  # precio del sitio, no el de VTEX (1150)
        self.assertEqual(products[0].list_price, 1290)
        self.assertEqual(products[0].product_url, "https://www.santaisabel.cl/producto-887/p")
        self.assertEqual(products[1].sku, "404")
        self.assertIsNone(products[1].ean)
        self.assertEqual(products[1].price, 500)
        self.assertIn("fq=skuId%3A887&fq=skuId%3A404", santa_vtex_sku_url(["887", "404"]))

    def test_santa_vtex_payload_keeps_ean_and_drops_out_of_stock(self) -> None:
        payload = json.dumps([
            self._santa_vtex_product("887", "7802900001308"),
            self._santa_vtex_product("999", "7800000000001", stock=0),
        ])
        products = parse_santa_vtex_products(payload, "lacteos-huevos-y-congelados")
        self.assertEqual([product.sku for product in products], ["887"])
        self.assertEqual(parse_santa_vtex_products("<!DOCTYPE html>", "x"), [])

    def test_santa_crawl_pages_site_then_batches_vtex_eans(self) -> None:
        tree = json.dumps([{"id": 27, "url": "https://x/despensa"}])
        pages = {
            1: self._santa_listing_html([("1", "Producto 1", 1150), ("2", "Producto 2", 1150)], 3),
            2: self._santa_listing_html([("3", "Producto 3", 1150)], 3),
        }
        requested: list[str] = []

        def fake_fetch_many(urls, optional=False):
            for url in urls:
                requested.append(url)
                if "santaisabel.cl/despensa?page=" in url:
                    yield pages.get(int(url.rsplit("=", 1)[1]), "")  # 404 -> ""
                else:
                    self.assertTrue(optional)
                    yield json.dumps([self._santa_vtex_product(n, f"780290000130{n}")
                                      for n in ("1", "2", "3")])

        with patch("full_catalog.fetch_text", return_value=tree), \
                patch("full_catalog._santa_fetch_many", side_effect=fake_fetch_many):
            products = list(crawl_santa())
        self.assertEqual([product.sku for product in products], ["1", "2", "3"])
        self.assertTrue(all(product.ean for product in products))
        self.assertTrue(all(product.query == "despensa" for product in products))
        vtex_calls = [url for url in requested if "vtexcommercestable" in url]
        self.assertEqual(len(vtex_calls), 1)

    def test_santa_crawl_retries_a_repeated_page_mid_listing(self) -> None:
        tree = json.dumps([{"id": 27, "url": "https://x/despensa"}])
        first = self._santa_listing_html([("1", "Producto 1", 1150)], 2)
        second = self._santa_listing_html([("2", "Producto 2", 1150)], 2)

        def fake_fetch_many(urls, optional=False):
            for url in urls:
                if "santaisabel.cl/despensa?page=" in url:
                    # Bajo carga, la página 2 vuelve repetida (la 1) la primera vez.
                    yield first if url.endswith("page=1") or url.endswith("page=2") else ""
                else:
                    yield json.dumps([self._santa_vtex_product(n, f"780290000130{n}") for n in ("1", "2")])

        with patch("full_catalog.fetch_text", return_value=tree), \
                patch("full_catalog._santa_fetch_many", side_effect=fake_fetch_many), \
                patch("full_catalog._santa_fetch", return_value=second) as refetch, \
                patch("full_catalog.time.sleep"):
            products = list(crawl_santa())
        self.assertEqual([product.sku for product in products], ["1", "2"])
        self.assertTrue(refetch.call_args.args[0].endswith("page=2"))

    def test_santa_crawl_flags_listing_far_below_advertised(self) -> None:
        tree = json.dumps([{"id": 27, "url": "https://x/despensa"}])
        page = self._santa_listing_html([("1", "Producto 1", 1150)], 500)

        def fake_fetch_many(urls, optional=False):
            for url in urls:
                yield page if url.endswith("page=1") else ("[]" if optional else "")

        with patch("full_catalog.fetch_text", return_value=tree), \
                patch("full_catalog._santa_fetch_many", side_effect=fake_fetch_many), \
                patch("full_catalog.time.sleep"):
            with self.assertRaises(CatalogCoverageWarning):
                list(crawl_santa())

    def test_santa_fetch_retries_transient_errors(self) -> None:
        from full_catalog import _santa_fetch, _santa_fetch_optional

        responses = [RuntimeError("HTTP 500"), "[]"]

        def flaky(*_args, **_kwargs):
            value = responses.pop(0)
            if isinstance(value, Exception):
                raise value
            return value

        with patch("full_catalog.fetch_text", side_effect=flaky), patch("full_catalog.time.sleep"):
            self.assertEqual(_santa_fetch("https://x"), "[]")
        with patch("full_catalog.fetch_text", side_effect=RuntimeError("down")), \
                patch("full_catalog.time.sleep"):
            self.assertEqual(_santa_fetch_optional("https://x"), "")

    def test_santa_crawl_fails_loudly_without_category_tree(self) -> None:
        with patch("full_catalog.fetch_text", return_value="<!DOCTYPE html>"):
            with self.assertRaises(RuntimeError):
                list(crawl_santa())

    def test_santa_price_refresh_reads_vtex_search_with_ean(self) -> None:
        payload = json.dumps([{
            **self._santa_vtex_product("887", "7802920777542"),
            "productName": "Leche Colun Entera 1 L",
        }])
        requested: list[str] = []

        def fake_fetch(url: str) -> str:
            requested.append(url)
            return payload

        with patch("scrape_supermarkets.fetch", side_effect=fake_fetch):
            products, status = scrape_santa_isabel("leche entera colun", 5)
        self.assertEqual(status.status, "ok")
        self.assertEqual(products[0].ean, "7802920777542")
        self.assertEqual(products[0].price, 1150)
        # VTEX responde 400 a ft con "+": los espacios deben ir como %20.
        self.assertIn("ft=leche%20entera%20colun", requested[0])
        self.assertEqual(requested[0], santa_isabel_search_url("leche entera colun"))

    @staticmethod
    def _lider_browse_html(items: list[dict], max_page: int = 1, aggregated: int = 0) -> str:
        payload = {"props": {"pageProps": {"initialData": {"searchResult": {
            "aggregatedCount": aggregated,
            "paginationV2": {"maxPage": max_page},
            "itemStacks": [{"items": items}],
        }}}}}
        return ('<script id="__NEXT_DATA__" type="application/json">'
                + json.dumps(payload) + "</script>")

    @staticmethod
    def _lider_item(sku: str, price: int = 1090, **extra: object) -> dict:
        item = {
            "usItemId": sku, "name": f"Producto {sku}", "brand": "Lider", "price": price,
            "canonicalUrl": f"/ip/arroz/{sku}?athbdg=L1600",
            "image": f"https://img.lider/{sku}.jpg",
            "availabilityStatusV2": {"value": "IN_STOCK"},
            "priceInfo": {"wasPrice": ""},
        }
        item.update(extra)
        return item

    def test_lider_browse_products_parse_stock_offer_and_url(self) -> None:
        page = self._lider_browse_html([
            self._lider_item("00780000000001", 1090, priceInfo={"wasPrice": "$1.590"}),
            self._lider_item("00780000000002", 990, availabilityStatusV2={"value": "OUT_OF_STOCK"}),
            self._lider_item("00780000000003", 0),
        ], max_page=23, aggregated=1636)
        products, max_page, aggregated = parse_lider_browse_products(page)
        self.assertEqual((max_page, aggregated), (23, 1636))
        self.assertEqual([p.sku for p in products], ["00780000000001", "00780000000002"])
        offer, sold_out = products
        self.assertEqual((offer.price, offer.list_price, offer.in_stock), (1090, 1590, True))
        self.assertEqual(offer.ean, "00780000000001")
        self.assertEqual(offer.product_url, "https://super.lider.cl/ip/arroz/00780000000001")
        self.assertEqual(offer.brand, "Lider")
        self.assertFalse(sold_out.in_stock)
        self.assertIsNone(sold_out.list_price)

    def _crawl_lider_with_pages(self, pages: dict[str, str]) -> tuple[list, list[str]]:
        requested: list[str] = []
        taxonomy = self._lider_next_data_html({})

        def fake_fetch(url: str, **_: object) -> str:
            requested.append(url)
            if "/search?" in url:
                return taxonomy
            return pages.get(url.split("browse/", 1)[1], self._lider_browse_html([]))

        with patch("full_catalog.fetch_text", side_effect=fake_fetch), patch(
            "full_catalog.lider_department_browse_urls",
            return_value=["https://super.lider.cl/browse/despensa/1"],
        ), patch("full_catalog.time.sleep"), patch("full_catalog.LIDER_MIN_CATALOG_SIZE", 1):
            products = list(crawl_lider())
        return products, requested

    def test_lider_crawl_walks_both_price_orders_past_the_page_cap(self) -> None:
        low = [self._lider_item(f"0078000000{n:04d}") for n in (1, 2)]
        high = [self._lider_item(f"0078000000{n:04d}") for n in (3, 2)]
        products, requested = self._crawl_lider_with_pages({
            "despensa/1?sort=price_low&page=1": self._lider_browse_html(low, max_page=1, aggregated=3),
            "despensa/1?sort=price_high&page=1": self._lider_browse_html(high, max_page=1, aggregated=3),
        })
        self.assertEqual(sorted(p.sku for p in products), ["00780000000001", "00780000000002", "00780000000003"])
        self.assertTrue(any("sort=price_high" in url for url in requested))

    def test_lider_crawl_skips_second_order_when_first_covers_department(self) -> None:
        items = [self._lider_item(f"0078000000{n:04d}") for n in (1, 2)]
        _, requested = self._crawl_lider_with_pages({
            "despensa/1?sort=price_low&page=1": self._lider_browse_html(items, max_page=1, aggregated=2),
        })
        self.assertFalse(any("sort=price_high" in url for url in requested))

    def test_lider_crawl_reports_short_department_after_yielding(self) -> None:
        items = [self._lider_item("00780000000001")]
        page = self._lider_browse_html(items, max_page=1, aggregated=50)
        with self.assertRaises(CatalogCoverageWarning) as raised:
            self._crawl_lider_with_pages({
                "despensa/1?sort=price_low&page=1": page,
                "despensa/1?sort=price_high&page=1": page,
            })
        self.assertIn("despensa/1: 1 of 50", str(raised.exception))

    def test_lider_crawl_refuses_a_catalog_too_small_to_be_real(self) -> None:
        items = [self._lider_item("00780000000001")]
        page = self._lider_browse_html(items, max_page=1, aggregated=1)
        with patch("full_catalog.fetch_text", return_value=page), patch(
            "full_catalog.lider_department_browse_urls",
            return_value=["https://super.lider.cl/browse/despensa/1"],
        ), patch("full_catalog.time.sleep"):
            with self.assertRaises(RuntimeError):
                list(crawl_lider())

    def test_lider_keeps_offer_with_its_own_sku(self) -> None:
        item = self._lider_item("00780000000001")
        item.update(offerId="A123", salesUnit="EACH")
        page = self._lider_browse_html([item, self._lider_item("00780000000002")])
        refs = {}
        parse_lider_browse_products(page, cart_refs=refs)
        self.assertEqual(refs, {"00780000000001": {"offerId": "A123", "salesUnit": "EACH"}})

    def test_lider_rejection_stops_without_retry(self) -> None:
        url = "https://super.lider.cl/search?q=arroz"
        with patch("full_catalog.urlopen", side_effect=HTTPError(url, 412, "Rejected", {}, None)) as request:
            with self.assertRaisesRegex(RuntimeError, "HTTP 412"):
                full_catalog.fetch_text(url)
            request.assert_called_once()

    def _branch_page(self, category, skus, total, children=(), pages=1):
        facet = {"type": "cat_id", "values": [
            {"id": path.rsplit("/", 1)[-1], "baseSeoURL": path} for path in children
        ]}
        data = {
            "searchResult": {
                "catInfo": {"catId": category}, "aggregatedCount": total,
                "paginationV2": {"maxPage": pages},
                "itemStacks": [{"items": [self._lider_item(sku) for sku in skus]}],
            },
            "contentLayout": {"modules": [{"configs": {"allSortAndFilterFacets": [facet]}}]},
        }
        return '<script id="__NEXT_DATA__">' + json.dumps({"props": {"pageProps": {"initialData": data}}}) + "</script>"

    def test_lider_children_require_parent_id_department_and_local_path(self):
        root = "https://super.lider.cl/browse/mascotas/92129034"
        valid = "/browse/mascotas/gatos/92129034_70005573"
        page = self._branch_page("92129034", ["10"], 100, [
            valid, valid, "/browse/mascotas/alias/92129034_70005573",
            "/browse/mascotas/perros/92129034_0", "/browse/otros/aves/92129034_2",
            "/browse/mascotas/aves/66_1", valid + "_3", "https://example.org" + valid,
        ])
        self.assertEqual(full_catalog.lider_subcategories(page, root, root), ["https://super.lider.cl" + valid])
        self.assertEqual(full_catalog.lider_subcategories("invalid", root, root), [])

    def test_lider_nested_rotation_shares_budget_and_resumes_after_commit(self):
        root = "https://super.lider.cl/browse/mascotas/1"
        cats = "/browse/mascotas/gatos/1_2"
        dogs = "/browse/mascotas/perros/1_3"
        food = "/browse/mascotas/alimento/1_2_4"
        supplies = "/browse/mascotas/arena/1_2_5"
        pages = [
            self._branch_page("1", ["1"], 6, [cats, dogs]),
            self._branch_page("1_2", ["1"], 4, [food, supplies]),
            self._branch_page("1_3", ["2", "3"], 2),
            self._branch_page("1_2_4", ["1", "4"], 2),
            self._branch_page("1_2_5", ["5", "6"], 2),
        ]
        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep") as sleep:
            path = Path(temp) / "queue.json"
            pending = Path(str(path) + ".next")
            original = json.dumps({root: {"attempt": 1}})
            path.write_text(original)
            with patch("full_catalog.fetch_text", side_effect=pages[:3]) as fetch:
                items = []
                with self.assertRaisesRegex(CatalogCoverageWarning, "continuation .*3/6"):
                    for item in full_catalog.crawl_lider_window(root, path, 7, 3):
                        items.append(item.sku)
                self.assertEqual(items, ["1", "2", "3"])
                self.assertEqual(fetch.call_count, 3)
                self.assertEqual([c.args for c in sleep.call_args_list], [(7,), (7,)])
                self.assertEqual(path.read_text(), original)
            pending.replace(path)
            with patch("full_catalog.fetch_text", side_effect=pages[3:]) as fetch:
                with self.assertRaisesRegex(CatalogCoverageWarning, "covered .*6/6"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 23))
                self.assertEqual(fetch.call_count, 2)
                self.assertIn(food + "?sort=price_low&page=1", fetch.call_args_list[0].args[0])
                self.assertNotIn("cursor", json.loads(pending.read_text())[root])

    def test_lider_subcategory_stops_on_rejection_or_wrong_page(self):
        root = "https://super.lider.cl/browse/mascotas/1"
        child = "/browse/mascotas/gatos/1_2"
        first = self._branch_page("1", ["1"], 20, [child])
        for failure in (RuntimeError("HTTP 412"), self._branch_page("1", ["2"], 20)):
            with TemporaryDirectory() as temp, patch("full_catalog.time.sleep"), patch(
                "full_catalog.fetch_text", side_effect=[first, failure]
            ) as fetch:
                path = Path(temp) / "queue.json"
                path.write_text(json.dumps({root: {}}))
                with self.assertRaisesRegex(CatalogCoverageWarning, "interrupted .*page 1.*1/20"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 23))
                self.assertEqual(fetch.call_count, 2)
                pending = json.loads(Path(str(path) + ".next").read_text())
                self.assertEqual(pending[root]["cursor"]["tasks"][0]["url"], "https://super.lider.cl" + child)

    def test_lider_branches_reach_middle_prices_with_same_page_budget(self):
        root = "https://super.lider.cl/browse/mascotas/1"
        children = [f"/browse/mascotas/branch-{i}/1_{i}" for i in range(1, 4)]
        # A capped parent exposes only the two price extremes (four SKUs).
        # Each child fits on one page. Discovery is charged against the same cap.
        generic = [self._branch_page("1", [str(i)], 6, pages=2) for i in (1, 2, 6, 5)]
        split = [self._branch_page("1", ["1"], 6, children, pages=2)]
        split.extend(self._branch_page(f"1_{i}", [str(2*i-1), str(2*i)], 2) for i in range(1, 4))
        for pages, expected, status in [(generic, 4, "incomplete"), (split, 6, "covered")]:
            with TemporaryDirectory() as temp, patch("full_catalog.time.sleep") as sleep, patch(
                "full_catalog.fetch_text", side_effect=pages
            ) as fetch:
                path = Path(temp) / "queue.json"
                path.write_text(json.dumps({root: {}}))
                items = set()
                with self.assertRaisesRegex(CatalogCoverageWarning, status + " .*pages=4"):
                    for product in full_catalog.crawl_lider_window(root, path, 7, 4):
                        items.add(product.sku)
                self.assertEqual(len(items), expected)
                self.assertEqual(fetch.call_count, 4)
                self.assertEqual([c.args for c in sleep.call_args_list], [(7,)] * 3)

    def test_lider_412_cools_department_without_losing_unconfirmed_cursor(self):
        root = "https://super.lider.cl/browse/mascotas/1"
        other = "https://super.lider.cl/browse/bebe/2"
        with TemporaryDirectory() as temp, patch("full_catalog.time.time", return_value=100000), patch(
            "full_catalog.fetch_text", side_effect=RuntimeError("HTTP 412")
        ) as fetch, patch.object(ingest, "catalog_count") as count:
            path = Path(temp) / "queue.json"
            cursor = {"start": 99000, "page": 4, "skus": ["123"]}
            path.write_text(json.dumps({root: {"attempt": 1, "seen": 99999, "cursor": cursor},
                                        other: {"attempt": 2, "seen": 99999}}))
            with patch.dict(full_catalog.os.environ, {
                "LIDER_ROTATION_STATE": str(path), "LIDER_DEPARTMENTS_PER_RUN": "1", "LIDER_WINDOW_PAGES": "23",
            }, clear=True):
                result = ingest.crawl_store("lider", 50, None, False)
            self.assertIn("HTTP 412", result["warning"])
            self.assertEqual(result["persisted_count"], 0)
            count.assert_not_called()
            fetch.assert_called_once_with(root + "?sort=price_low&page=4")
            entry = json.loads(path.read_text())[root]
            self.assertEqual(entry["cursor"], cursor)
            self.assertEqual(entry["retry_after"], 100000 + 4 * 3600)
            self.assertEqual(full_catalog.lider_next_roots(path, 1), [other])

    def test_lider_category_variants_need_confirmed_ancestry(self):
        branch = "https://super.lider.cl/browse/bebidas-y-licores/licores-y-destilados/3294424_18800914"
        def matches(actual, paged, last):
            return full_catalog.lider_category_matches({
                "catInfo": {"catId": actual}, "breadCrumb": [{"id": last}],
                "paginationV2": {"pageProperties": {"cat_id": paged}},
            }, branch)
        expected = "3294424_18800914"
        self.assertTrue(matches("18800914", expected, expected))
        self.assertTrue(matches(None, expected, "18800914"))
        self.assertTrue(matches("3294424_42_18800914", expected, expected))
        self.assertFalse(matches("18800914", "", ""))
        self.assertFalse(matches(expected, "3294424_2", expected))
        self.assertFalse(matches("77_18800914", expected, expected))

    def test_lider_no_discovery_during_cooldown_and_retry_resumes_same_page(self):
        root = "https://super.lider.cl/browse/mascotas/1"
        with TemporaryDirectory() as temp, patch("full_catalog.fetch_text") as fetch:
            path = Path(temp) / "queue.json"
            path.write_text(json.dumps({root: {"attempt": 1, "seen": 90000, "retry_after": 210000,
                                              "cursor": {"start": 180000, "page": 4}}}))
            with patch("full_catalog.time.time", return_value=200000), self.assertRaisesRegex(
                CatalogCoverageWarning, "cooling down"
            ):
                full_catalog.lider_next_roots(path, 1)
            fetch.assert_not_called()
            fetch.return_value = self._branch_page("1", ["1"], 8, pages=8)
            with patch("full_catalog.time.time", return_value=210001), patch(
                "full_catalog.lider_department_browse_urls", return_value=[root]
            ):
                self.assertEqual(full_catalog.lider_next_roots(path, 1), [root])
                with self.assertRaisesRegex(CatalogCoverageWarning, "continuation"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 1))
                self.assertEqual(fetch.call_args.args[0], root + "?sort=price_low&page=4")
                self.assertNotIn("retry_after", json.loads(Path(str(path) + ".next").read_text())[root])

    def test_lider_different_category_does_not_block_sibling_or_skip_failed_page(self):
        root = "https://super.lider.cl/browse/bebidas/1"
        wrong, valid = [f"{root[:-1]}rama/{name}" for name in ("1_2", "1_3")]
        tasks = [{"url": wrong, "page": 4}, {"url": valid}]
        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep") as sleep, patch(
            "full_catalog.fetch_text", side_effect=[
                self._branch_page("1_9", ["999"], 1), self._branch_page("1_3", ["123"], 1)
            ]
        ) as fetch:
            path = Path(temp) / "queue.json"
            path.write_text(json.dumps({root: {"cursor": {"start": int(full_catalog.time.time()),
                                                           "tasks": tasks, "total": 50}}}))
            items = []
            with self.assertRaisesRegex(CatalogCoverageWarning, "continuation .*deferred=1"):
                for product in full_catalog.crawl_lider_window(root, path, 7, 23):
                    items.append(product.sku)
            self.assertEqual(items, ["123"])
            self.assertEqual(fetch.call_count, 2)
            sleep.assert_called_once_with(7)
            pending = json.loads(Path(str(path) + ".next").read_text())[root]["cursor"]
            self.assertEqual(pending["tasks"], tasks[:1])
            self.assertEqual(pending["skus"], ["123"])

    def test_lider_taxonomy_is_charged_to_the_same_window(self):
        root = "https://super.lider.cl/browse/mascotas/1"
        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep") as sleep, patch(
            "full_catalog.fetch_text", side_effect=["taxonomy", self._branch_page("1", ["11"], 5, pages=3)]
        ) as fetch, patch("full_catalog.lider_department_browse_urls", return_value=[root]):
            with patch.dict(full_catalog.os.environ, {
                "LIDER_ROTATION_STATE": str(Path(temp) / "queue.json"),
                "LIDER_DEPARTMENTS_PER_RUN": "1", "LIDER_WINDOW_PAGES": "2",
            }, clear=True), self.assertRaisesRegex(CatalogCoverageWarning, "continuation"):
                list(crawl_lider())
            self.assertEqual(fetch.call_count, 2)
            sleep.assert_called_once_with(7)

    def test_lider_smoke_samples_a_real_branch_without_saving_cursor(self):
        root = "https://super.lider.cl/browse/mascotas/92129034"
        child = "/browse/mascotas/camas/92129034_73368248_10578043"
        sibling = "/browse/mascotas/juguetes/92129034_73368248_9"
        pages = [self._branch_page("92129034_73368248", ["1"], 100, [sibling, child]),
                 self._branch_page("92129034_73368248_10578043", ["2"], 1)]
        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep") as sleep, patch(
            "full_catalog.fetch_text", side_effect=pages
        ) as fetch:
            path = Path(temp) / "queue.json"
            original = json.dumps({root: {"seen": 1, "attempt": 1}})
            path.write_text(original)
            with patch.dict(full_catalog.os.environ, {"LIDER_SAMPLE_QUEUE": str(path)}, clear=True):
                self.assertEqual([p.sku for p in crawl_lider(2)], ["1", "2"])
            self.assertEqual(path.read_text(), original)
            self.assertEqual(fetch.call_count, 2)
            self.assertIn(child, fetch.call_args_list[1].args[0])
            sleep.assert_called_once_with(7)

    def test_lider_priority_moves_only_first_page_and_keeps_every_branch(self):
        parent = full_catalog.LIDER_PET_ACCESSORIES
        child = "/browse/mascotas/rascadores-fuera-de-rama/92129034_70005573_36354259"
        bed = "/browse/mascotas/camas/92129034_73368248_10578043"
        sibling = "/browse/mascotas/juguetes/92129034_73368248_9"
        pages = [self._branch_page("92129034_73368248", ["1"], 100, [sibling, child, bed]),
                 self._branch_page("92129034_73368248_10578043", ["2"], 2, pages=2)]
        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep"), patch(
            "full_catalog.fetch_text", side_effect=pages
        ):
            path = Path(temp) / "queue.json"
            cursor = {"start": int(full_catalog.time.time()), "tasks": [{"url": parent}]}
            path.write_text(json.dumps({full_catalog.LIDER_PETS: {"cursor": cursor}}))
            with self.assertRaisesRegex(CatalogCoverageWarning, "continuation"):
                list(full_catalog.crawl_lider_window(full_catalog.LIDER_PETS, path, 7, 2))
            pending = json.loads(Path(str(path) + ".next").read_text())[full_catalog.LIDER_PETS]["cursor"]
            self.assertEqual([(task["url"], task.get("page", 1)) for task in pending["tasks"]], [
                (full_catalog.LIDER_BROWSE_BASE + sibling, 1), (full_catalog.LIDER_BROWSE_BASE + bed, 2)
            ])

    def test_lider_mascotas_has_priority_only_once(self):
        root = "https://super.lider.cl/browse/mascotas/1"
        other = "https://super.lider.cl/browse/aceite/2"
        with TemporaryDirectory() as temp, patch("full_catalog.time.time", return_value=100000):
            path = Path(temp) / "queue.json"
            path.write_text(json.dumps({root: {"seen": 90000, "attempt": 50000},
                                        other: {"seen": 90000, "attempt": 0}}))
            self.assertEqual(full_catalog.lider_next_roots(path, 1), [root])
            self.assertEqual(full_catalog.lider_next_roots(path, 1), [other])

    def test_lider_rotation_no_hidden_retry_on_timeout(self):
        with patch.dict(full_catalog.os.environ, {"LIDER_WINDOW_PAGES": "23"}), patch(
            "full_catalog.urlopen", side_effect=TimeoutError()
        ) as fetch:
            with self.assertRaisesRegex(RuntimeError, "after 1 attempts"):
                full_catalog.fetch_text("https://super.lider.cl/browse/mascotas/1")
            fetch.assert_called_once()

    def test_lider_window_resumes_only_after_confirmation(self) -> None:
        root = "https://super.lider.cl/browse/despensa/1"
        def page(n):
            return self._lider_browse_html([self._lider_item(f"{n:014d}")], max_page=2, aggregated=4)

        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep") as sleep:
            path = Path(temp) / "queue.json"
            original = json.dumps({root: {"seen": 100, "attempt": 1}})
            path.write_text(original)
            pending = Path(str(path) + ".next")
            with patch("full_catalog.fetch_text", side_effect=[page(1), page(2)]) as fetch:
                with self.assertRaisesRegex(CatalogCoverageWarning, "continuation"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 2))
                self.assertEqual(fetch.call_count, 2)
                sleep.assert_called_once_with(7)
            self.assertEqual(path.read_text(), original)
            pending.replace(path)
            with patch("full_catalog.fetch_text", side_effect=[page(4), RuntimeError("HTTP 412")]) as fetch:
                with self.assertRaisesRegex(CatalogCoverageWarning, "interrupted price_high page 2"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 23))
                self.assertEqual(fetch.call_count, 2)
                self.assertIn("price_high&page=1", fetch.call_args_list[0].args[0])
            pending.replace(path)
            with patch("full_catalog.fetch_text", return_value=page(3)) as fetch:
                with self.assertRaisesRegex(CatalogCoverageWarning, "covered .*4/4"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 23))
                fetch.assert_called_once_with(root + "?sort=price_high&page=2")
                self.assertNotIn("cursor", json.loads(pending.read_text())[root])

    def test_lider_window_caps_requests_and_preserves_empty_results(self) -> None:
        root = "https://super.lider.cl/browse/despensa/1"
        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep"):
            path = Path(temp) / "queue.json"
            path.write_text(json.dumps({root: {"seen": 100, "attempt": 1}}))
            pages = [self._lider_browse_html([self._lider_item(f"{n:014d}")], max_page=50, aggregated=90)
                     for n in range(1, 24)]
            with patch("full_catalog.fetch_text", side_effect=pages) as fetch:
                with self.assertRaisesRegex(CatalogCoverageWarning, "continuation"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 99))
                self.assertEqual(fetch.call_count, 23)
            pending = Path(str(path) + ".next")
            self.assertEqual(json.loads(pending.read_text())[root]["cursor"]["page"], 24)
            with patch("full_catalog.fetch_text", return_value=self._lider_browse_html([])) as fetch:
                with self.assertRaisesRegex(CatalogCoverageWarning, "interrupted .*empty"):
                    list(full_catalog.crawl_lider_window(root, path, 7, 23))
                fetch.assert_called_once()

    def test_rotation_persists_only_confirmed_pages_without_reconciling(self) -> None:
        root = "https://super.lider.cl/browse/despensa/1"
        page = self._lider_browse_html([self._lider_item("00780000000001")], max_page=3, aggregated=3)
        with TemporaryDirectory() as temp, patch("full_catalog.time.sleep"), patch(
            "full_catalog.fetch_text", side_effect=[page, page]
        ) as fetch, patch.object(ingest, "persist_batch", return_value={"product_count": 1}), patch.object(
            ingest, "catalog_count", return_value=100
        ):
            path = Path(temp) / "queue.json"
            path.write_text(json.dumps({root: {"seen": int(full_catalog.time.time()), "attempt": 0}}))
            with patch.dict(full_catalog.os.environ, {
                "LIDER_ROTATION_STATE": str(path), "LIDER_DEPARTMENTS_PER_RUN": "1", "LIDER_WINDOW_PAGES": "23",
            }, clear=True):
                result = ingest.crawl_store("lider", 50, None, False)
            self.assertTrue(result["reconciliation_skipped"])
            self.assertEqual(result["persisted_count"], 1)
            self.assertIn("interrupted price_low page 2: repeated", result["warning"])
            self.assertEqual(fetch.call_count, 2)
            self.assertEqual(json.loads(Path(str(path) + ".next").read_text())[root]["cursor"]["page"], 2)

    def test_lider_smoke_reads_one_cached_department_without_changing_queue(self) -> None:
        roots = ["https://super.lider.cl/browse/d" + str(i) + "/" + str(i) for i in (1, 2)]
        page = self._lider_browse_html([self._lider_item("00780000000001")], max_page=1, aggregated=9)
        with TemporaryDirectory() as temp, patch("full_catalog.time.time", return_value=200000), patch(
            "full_catalog.fetch_text", return_value=page
        ) as fetch:
            path = Path(temp) / "queue.json"
            original = json.dumps({url: {"seen": 199999, "attempt": 0} for url in roots})
            path.write_text(original)
            with patch.dict(full_catalog.os.environ, {"LIDER_SAMPLE_QUEUE": str(path)}, clear=True):
                self.assertEqual(len(list(crawl_lider(2))), 1)
            fetch.assert_called_once()
            self.assertTrue(fetch.call_args.args[0].startswith(roots[0] + "?"))
            self.assertEqual(path.read_text(), original)

    def test_lider_rotation_keeps_queue_and_ignores_zero_id(self) -> None:
        bad = {"category": {"path": [{"url": "/content/bebidas-y-licores/0"}]}}
        self.assertEqual(lider_departments_from_search(self._lider_next_data_html({"items": [bad]})), [])
        roots = ["https://super.lider.cl/browse/d" + str(i) + "/" + str(i) for i in (1, 2, 3)]
        with TemporaryDirectory() as temp, patch("full_catalog.time.time", side_effect=[100000, 110000, 200000]), patch(
            "full_catalog.fetch_text", return_value="taxonomy"
        ) as fetch, patch("full_catalog.lider_department_browse_urls", side_effect=[roots, roots[:2]]):
            path = Path(temp) / "queue.json"
            selected = [full_catalog.lider_next_roots(path, 1)[0] for _ in range(3)]
            self.assertEqual(selected, roots)
            self.assertEqual(fetch.call_count, 2)

    def test_lider_partial_preserves_observations_but_empty_is_not_a_refresh(self) -> None:
        page = self._lider_browse_html([self._lider_item("00780000000001")], max_page=2, aggregated=3)
        for pages, expected in (([page], "refreshed"), ([], "empty")):
            with patch("full_catalog.lider_next_roots", return_value=["https://super.lider.cl/browse/leche/1"]), patch(
                "full_catalog.fetch_text", side_effect=[*pages, RuntimeError("HTTP 412")]
            ) as fetch, patch("full_catalog.time.sleep"), patch.object(ingest, "persist_batch", return_value={"product_count": 1}) as save, patch.object(ingest, "catalog_count", return_value=1):
                result = ingest.crawl_store("lider", 50, None, False)
                self.assertEqual(result["status"], expected)
                self.assertEqual(result["persisted_count"], len(pages))
                self.assertEqual(save.call_count, len(pages))
                self.assertEqual(fetch.call_count, len(pages) + 1)
                self.assertTrue(result["reconciliation_skipped"])

    def test_lider_rotation_covers_every_department_across_turns(self) -> None:
        roots = [f"https://super.lider.cl/browse/d{n}/{n}" for n in range(11)]
        six_hours = 6 * 3600
        covered: set[str] = set()
        for turn in range(6):
            chosen = lider_rotation_slice(list(reversed(roots)), 2, now=turn * six_hours)
            self.assertEqual(len(chosen), 2)
            covered.update(chosen)
        self.assertEqual(covered, set(roots))
        self.assertEqual(lider_rotation_slice(roots, 20), sorted(roots))

    def test_lider_departments_come_from_product_category_paths(self) -> None:
        # 20-11-2026: Lider sacó el menú; el departamento sigue en category.path[0].
        item = {"category": {"path": [
            {"name": "Despensa y panadería", "url": "/content/despensa-y-panaderia/1473433"},
            {"name": "Arroz", "url": "/content/despensa-y-panaderia/arroz/1473433_8214833"},
        ]}}
        other = {"category": {"path": [{"name": "Lácteos", "url": "/content/lacteos/1473434"}]}}
        html = self._lider_next_data_html({"itemStacks": [{"items": [item, item, other]}]})
        self.assertEqual(lider_departments_from_search(html), [
            "https://super.lider.cl/browse/despensa-y-panaderia/1473433",
            "https://super.lider.cl/browse/lacteos/1473434",
        ])
        self.assertEqual(lider_departments_from_search("<html></html>"), [])

    @staticmethod
    def _lider_next_data_html(search_result: dict) -> str:
        payload = {
            "props": {
                "pageProps": {
                    "initialData": {"searchResult": search_result},
                }
            }
        }
        return (
            '<html><body><script id="__NEXT_DATA__" type="application/json">'
            + json.dumps(payload)
            + "</script></body></html>"
        )

    def test_lider_browse_page_parses_offers_and_pagination(self) -> None:
        page_html = self._lider_next_data_html(
            {
                "paginationV2": {"maxPage": 23, "pageProperties": None},
                "itemStacks": [
                    {
                        "items": [
                            {
                                "usItemId": "00780000000001",
                                "name": "Arroz Grado 2 Bolsa 1 kg",
                                "price": 1090,
                                "priceInfo": {"linePrice": "$1.090", "wasPrice": "$1.590"},
                            },
                            {
                                "usItemId": "00780000000002",
                                "name": "Fideos Tallarines 400 g",
                                "price": 990,
                                "priceInfo": {"linePrice": "$990", "wasPrice": ""},
                            },
                            {"name": "Sin sku", "price": 500},
                        ]
                    }
                ],
            }
        )
        rows, max_page = parse_lider_browse_page(page_html)
        self.assertEqual(max_page, 23)
        self.assertEqual(
            rows,
            [
                ("00780000000001", 1090, 1590),
                ("00780000000002", 990, 0),
            ],
        )

    def test_lider_browse_page_without_next_data_returns_empty(self) -> None:
        self.assertEqual(parse_lider_browse_page("<html></html>"), ([], 0))
        self.assertEqual(
            parse_lider_browse_page('<script id="__NEXT_DATA__">no-json</script>'),
            ([], 0),
        )

    def test_lider_department_browse_urls_filters_supermarket(self) -> None:
        departments = [
            {
                "name": "Despensa",
                "cta": {"clickThrough": {"value": "/content/despensa/46589040"}},
            },
            {
                "name": "Vestuario",
                "cta": {"clickThrough": {"value": "/content/vestuario/27137193"}},
            },
            {
                "name": "Mascotas",
                "cta": {"clickThrough": {"value": "/content/mascotas/12345678"}},
            },
            {"name": "Despensa", "cta": {"clickThrough": {"value": "/content/despensa/46589040"}}},
            {"name": "Roto", "cta": {"clickThrough": {"value": "/otro/formato"}}},
        ]
        payload = {
            "props": {
                "pageProps": {
                    "bootstrapData": {
                        "header": {
                            "data": {
                                "contentLayout": {
                                    "modules": [{"configs": {"departments": departments}}]
                                }
                            }
                        }
                    }
                }
            }
        }
        page_html = (
            '<script id="__NEXT_DATA__" type="application/json">'
            + json.dumps(payload)
            + "</script>"
        )
        self.assertEqual(
            lider_department_browse_urls(page_html),
            [
                "https://super.lider.cl/browse/despensa/46589040",
                "https://super.lider.cl/browse/mascotas/12345678",
            ],
        )

    def test_lider_department_browse_urls_without_next_data(self) -> None:
        self.assertEqual(lider_department_browse_urls("<html></html>"), [])

    def test_unique_products_prefers_sku_identity(self) -> None:
        render_data = {
            "plp": {
                "plp_products": {
                    "products": [
                        {
                            "productName": "Leche 1 L",
                            "brand": "Colun",
                            "linkText": "leche",
                            "items": [
                                {
                                    "itemId": "same",
                                    "sellers": [
                                        {
                                            "commertialOffer": {
                                                "Price": 1000,
                                                "ListPrice": 1000,
                                                "AvailableQuantity": 5,
                                            }
                                        }
                                    ],
                                }
                            ],
                        }
                    ]
                }
            }
        }
        product = parse_santa_render_data(render_data, "lacteos")[0]
        self.assertEqual(len(list(unique_products([product, product]))), 1)


    def test_acuenta_next_flight_categories_and_products(self) -> None:
        category_tree = (
            '{"active":true,"boost":1,"hasChildren":true,'
            '"categoryNamesPath":"/Despensa","isAvailableInHome":true,'
            '"level":1,"name":"Despensa","path":"/05","reference":"05",'
            '"slug":"despensa/05"}'
        )
        product = (
            'a1:{"name":"Arroz Caja 10 unidades","price":1590,'
            '"photosUrl":"$a2","sku":"123","ean":"$a3",'
            '"slug":"arroz-123","brand":"Acuenta","stock":8,'
            '"promotion":"$a4","promotionPricePerSubUnit":129,'
            '"__typename":"CatalogProductModel","index":0}\n'
            'a2:["https://img/arroz.jpg"]\n'
            'a3:["7800000000123"]\n'
            'a4:{"type":"specialPrice","isActive":true,"conditions":"$a5"}\n'
            'a5:["$a6"]\n'
            'a6:{"quantity":0,"price":1290}\n'
        )
        pagination = (
            '"pagination":{"page":1,"pages":3,'
            '"total":{"value":120,"relation":"eq"}}'
        )
        stream = category_tree + "\n" + product + pagination
        encoded = json.dumps(stream, ensure_ascii=False)
        page_html = f"<script>self.__next_f.push([1,{encoded}])</script>"
        self.assertIn("CatalogProductModel", extract_next_flight_stream(page_html))
        self.assertEqual(parse_acuenta_categories(page_html), [("Despensa", "despensa/05")])
        products, pages, total = parse_acuenta_category_page(page_html, "Despensa")
        self.assertEqual((pages, total), (3, 120))
        self.assertEqual(products[0].store, "aCuenta")
        self.assertEqual(products[0].price, 1290)
        self.assertEqual(products[0].list_price, 1590)
        self.assertEqual(products[0].pack_units, 10)
        self.assertEqual(products[0].ean, "7800000000123")
        self.assertEqual(products[0].image_url, "https://img/arroz.jpg")

    def test_acuenta_parses_catalog_product_when_typename_is_not_last_field(self) -> None:
        # Run 80: live RSC added "index" after CatalogProductModel; advertised
        # totals were present (Despensa 683) but the line-end regex yielded 0 SKUs.
        product = (
            'd4:{"name":"Aceite Vegetal Botella 900 ml Acuenta","price":1520,'
            '"photosUrl":"$d5","sku":"696785","ean":"$d6",'
            '"slug":"aceite-vegetal-900","brand":"Acuenta","stock":2748,'
            '"promotion":null,"__typename":"CatalogProductModel","index":0}\n'
            'd5:["https://img/aceite.jpg"]\n'
            'd6:["7800000000123"]\n'
        )
        pagination = '"pagination":{"page":1,"pages":14,"total":{"value":683,"relation":"eq"}}'
        encoded = json.dumps(product + pagination, ensure_ascii=False)
        page_html = f"<script>self.__next_f.push([1,{encoded}])</script>"
        products, pages, total = parse_acuenta_category_page(page_html, "Despensa")
        self.assertEqual((pages, total), (14, 683))
        self.assertEqual(len(products), 1)
        self.assertEqual(products[0].sku, "696785")
        self.assertEqual(products[0].name, "Aceite Vegetal Botella 900 ml Acuenta")
        self.assertEqual(products[0].price, 1520)

    def test_irurzun_rate_limit_stops_immediately(self) -> None:
        url = full_catalog.IRURZUN_PRODUCTS_URL + "&page=1"
        with patch("full_catalog.urlopen", side_effect=HTTPError(url, 429, "Too Many Requests", {}, None)) as request:
            with self.assertRaisesRegex(RuntimeError, "HTTP 429"):
                list(full_catalog.crawl_irurzun(1))
            request.assert_called_once()

    def test_irurzun_only_accepts_available_positive_prices(self) -> None:
        payload = json.dumps(
            {
                "products": [
                    {
                        "id": 1,
                        "title": "Canasta Mayorista",
                        "handle": "canasta-mayorista",
                        "vendor": "Irurzun",
                        "images": [{"src": "https://img/irurzun.jpg"}],
                        "variants": [
                            {
                                "id": 11,
                                "title": "Default Title",
                                "price": "14990",
                                "sku": "",
                                "barcode": None,
                                "available": True,
                            }
                        ],
                    },
                    {
                        "id": 2,
                        "title": "Producto a cotizar",
                        "handle": "producto-cotizar",
                        "variants": [
                            {
                                "id": 22,
                                "title": "Caja 12",
                                "price": "0",
                                "available": True,
                            }
                        ],
                    },
                ]
            }
        )
        products = parse_irurzun_products(payload)
        self.assertEqual(len(products), 1)
        self.assertEqual(products[0].store, "Irurzun")
        self.assertEqual(products[0].price, 14990)
        self.assertEqual(products[0].sku, "11")

if __name__ == "__main__":
    unittest.main()
