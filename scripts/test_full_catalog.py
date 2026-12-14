#!/usr/bin/env python3

from __future__ import annotations

import html
import json
import sys
import unittest
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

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
    lider_stalest_departments,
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

    def test_lider_department_skips_a_first_level_with_id_zero(self) -> None:
        # 14-12-2026: path[0] "/content/alimentacion/0" responde 404, y por eso
        # lácteos y frutas y verduras nunca entraban a la rotación.
        item = {"category": {"path": [
            {"name": "Alimentación", "url": "/content/alimentacion/0"},
            {"name": "Lácteos", "url": "/content/alimentacion/lacteos/0_6432551"},
            {"name": "Leches", "url": "/content/alimentacion/lacteos/leches/0_6432551_1"},
        ]}}
        html = self._lider_next_data_html({"itemStacks": [{"items": [item]}]})
        self.assertEqual(lider_departments_from_search(html), [
            "https://super.lider.cl/browse/alimentacion/lacteos/0_6432551",
        ])
        only_zero = {"category": {"path": [{"name": "Mascotas", "url": "/content/mascotas/0"}]}}
        html = self._lider_next_data_html({"itemStacks": [{"items": [only_zero]}]})
        self.assertEqual(lider_departments_from_search(html), [])

    def test_lider_stalest_departments_start_with_never_read_discoveries(self) -> None:
        known = "https://super.lider.cl/browse/belleza/70159643"
        state = {"departments": {
            "https://super.lider.cl/browse/a/1": {"last_crawled_at": 200.0},
            "https://super.lider.cl/browse/b/2": {"last_crawled_at": 100.0},
            known: {},
            "https://super.lider.cl/browse/lacteos/3": {},
        }}
        self.assertEqual(lider_stalest_departments(state), [
            "https://super.lider.cl/browse/lacteos/3",
            known,
            "https://super.lider.cl/browse/b/2",
            "https://super.lider.cl/browse/a/1",
        ])

    def _rotate_lider_with_state(self, state: dict, pages: dict[str, str], discovered: list[str]) -> tuple[list, list[str], dict]:
        requested: list[str] = []
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "state.json")
            Path(path).write_text(json.dumps(state), encoding="utf-8")

            def fake_fetch(url: str, **_: object) -> str:
                requested.append(url)
                key = url.split("browse/", 1)[-1]
                if key not in pages:
                    raise RuntimeError(f"Public catalog request failed after 3 attempts (HTTP 404): {url}")
                return pages[key]

            products: list = []
            env = {"LIDER_DEPARTMENTS_PER_RUN": "1", "LIDER_ROTATION_STATE": path}
            with patch.dict(os.environ, env), patch("full_catalog.fetch_text", side_effect=fake_fetch), patch(
                "full_catalog.discover_lider_departments", return_value=discovered
            ) as discover, patch("full_catalog.LIDER_KNOWN_DEPARTMENTS", ()), patch("full_catalog.time.sleep"):
                with self.assertRaises(CatalogCoverageWarning):
                    for product in crawl_lider():
                        products.append(product)
            saved = json.loads(Path(path).read_text(encoding="utf-8"))
            saved["_discovered"] = discover.called
        return products, requested, saved

    def test_lider_rotation_reads_the_stalest_department_and_records_it(self) -> None:
        items = [self._lider_item("00780000000001")]
        page = self._lider_browse_html(items, max_page=1, aggregated=1)
        state = {"discovered_at": 9e12, "departments": {
            "https://super.lider.cl/browse/fresh/1": {"last_crawled_at": 9e12},
            "https://super.lider.cl/browse/stale/2": {"last_crawled_at": 1.0},
        }}
        products, requested, saved = self._rotate_lider_with_state(
            state, {"stale/2?sort=price_low&page=1": page, "fresh/1?sort=price_low&page=1": page}, []
        )
        self.assertEqual(len(products), 1)
        self.assertTrue(all("stale/2" in url for url in requested))
        self.assertFalse(saved["_discovered"])
        self.assertGreater(saved["departments"]["https://super.lider.cl/browse/stale/2"]["last_crawled_at"], 1.0)

    def test_lider_rotation_replaces_a_missing_department_and_forgets_it(self) -> None:
        items = [self._lider_item("00780000000001")]
        page = self._lider_browse_html(items, max_page=1, aggregated=1)
        state = {"departments": {}}
        products, requested, saved = self._rotate_lider_with_state(
            state,
            {"lacteos/7?sort=price_low&page=1": page},
            ["https://super.lider.cl/browse/alimentacion/9", "https://super.lider.cl/browse/lacteos/7"],
        )
        self.assertEqual(len(products), 1)
        self.assertTrue(saved["_discovered"])
        self.assertIn("discovered_at", saved)
        self.assertNotIn("https://super.lider.cl/browse/alimentacion/9", saved["departments"])
        self.assertIn("last_crawled_at", saved["departments"]["https://super.lider.cl/browse/lacteos/7"])
        self.assertEqual(sum("alimentacion/9" in url for url in requested), 1)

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
