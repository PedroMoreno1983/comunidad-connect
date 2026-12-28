#!/usr/bin/env python3
"""
Scrape public supermarket product listings and emit normalized JSON.

This is intentionally a batch-ingestion helper, not request-time app logic.
Use it from a scheduled job, inspect the freshness timestamp, and persist the
result before showing prices to residents.
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
import unicodedata
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, quote_plus
from urllib.request import Request, urlopen

from supermarket_gtin import normalize_gtin
import lider_guard
from supermarket_promotions import lider_volume_promo


REQUEST_TIMEOUT_SECONDS = 18
MAX_TERMS = 12

HEADERS = {
    "Accept": "text/html,application/xhtml+xml,application/json",
    "Accept-Language": "es-CL,es;q=0.9",
    "User-Agent": "Mozilla/5.0 (compatible; ConviveConnect/1.0; +https://conviveconnect.com)",
}

STOP_WORDS = {
    "a",
    "al",
    "con",
    "de",
    "del",
    "el",
    "en",
    "la",
    "las",
    "los",
    "para",
    "por",
    "un",
    "una",
    "comprar",
    "compra",
    "necesito",
    "quiero",
    "agrega",
    "agregar",
    "anade",
    "anadir",
    "lista",
}


@dataclass(frozen=True)
class Product:
    store: str
    query: str
    name: str
    price: int
    list_price: int | None
    in_stock: bool
    brand: str | None = None
    sku: str | None = None
    ean: str | None = None
    product_url: str | None = None
    image_url: str | None = None
    scraped_at: str | None = None
    channel_type: str = "retail"
    pack_units: int = 1
    minimum_packs: int = 1
    # Promocion por volumen (issue #96): `promo_total_price` pesos por cada
    # bloque de `promo_min_qty` unidades. `promo_checked` dice si el parser
    # miro el badge; False deja intacta la promocion guardada en Supabase.
    promo_min_qty: int | None = None
    promo_total_price: int | None = None
    promo_label: str | None = None
    promo_group: str | None = None
    promo_checked: bool = False
    # GTIN canónico (supermarket_gtin.normalize_gtin): se deriva del ean para
    # cruzar el mismo producto entre cadenas. Supabase lo recalcula igual en el
    # trigger supermarket_products_set_gtin.
    gtin: str | None = None

    def __post_init__(self) -> None:
        object.__setattr__(
            self,
            "gtin",
            normalize_gtin(self.ean, self.store) or normalize_gtin(self.gtin),
        )


@dataclass(frozen=True)
class SourceStatus:
    store: str
    query: str
    status: str
    detail: str | None = None
    count: int = 0


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize(value: str) -> str:
    decomposed = unicodedata.normalize("NFD", value)
    ascii_text = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", ascii_text.lower()).strip()


def parse_terms(raw_terms: list[str]) -> list[str]:
    joined = " ".join(raw_terms).strip()
    parts = re.split(r"[,;\n]+|\s+y\s+", joined, flags=re.I)
    terms: list[str] = []

    for part in parts:
        cleaned = re.sub(r"^(hola|necesito|quiero|comprar|agregar)\s+", "", part.strip(), flags=re.I)
        cleaned = re.sub(r"^(un|una|unos|unas)\s+", "", cleaned, flags=re.I)
        term = normalize(cleaned)
        if 2 <= len(term) <= 80 and term not in terms:
            terms.append(term)

    return terms[:MAX_TERMS]


def as_int(value: Any) -> int:
    if isinstance(value, bool) or value is None:
        return 0
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str):
        digits = re.sub(r"[^0-9]", "", value)
        return int(digits) if digits else 0
    return 0


def first(value: Any) -> Any:
    return value[0] if isinstance(value, list) and value else None


def fetch(url: str) -> str:
    request = Request(url, headers=HEADERS)
    with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return response.read().decode(charset, errors="replace")


def score_name(name: str, query: str) -> int:
    normalized_name = normalize(name)
    tokens = [token for token in normalize(query).split() if token not in STOP_WORDS and len(token) > 1]
    if not tokens:
        return 0
    if any(token not in normalized_name for token in tokens):
        return -1

    score = len(tokens) * 20
    normalized_query = " ".join(tokens)
    if normalized_query in normalized_name:
        score += 100
    if normalized_name.startswith(normalized_query):
        score += 25
    return score


def limit_relevant(products: list[Product], query: str, limit: int) -> list[Product]:
    ranked = [
        (score_name(product.name, query), index, product)
        for index, product in enumerate(products)
    ]
    return [
        product
        for score, _, product in sorted(ranked, key=lambda row: (-row[0], row[1]))
        if score >= 0
    ][:limit]


def scrape_jumbo(query: str, limit: int) -> tuple[list[Product], SourceStatus]:
    url = f"https://www.jumbo.cl/busqueda?ft={quote_plus(query)}"
    try:
        page = fetch(url)
        match = re.search(
            r'<script[^>]+id=["\']__REACT_QUERY_STATE__["\'][^>]*>(.*?)</script>',
            page,
            flags=re.I | re.S,
        )
        if not match:
            return [], SourceStatus("Jumbo", query, "no_state", "No __REACT_QUERY_STATE__ block found")

        state = json.loads(html.unescape(match.group(1)))
        products: list[Product] = []
        for query_state in state.get("dehydratedState", {}).get("queries", []):
            data = query_state.get("state", {}).get("data", {})
            for product in data.get("products", []) or []:
                item = first(product.get("items"))
                if not isinstance(item, dict):
                    continue
                price = as_int(item.get("price"))
                name = str(item.get("name") or product.get("productName") or "")
                if not name or price <= 0:
                    continue
                slug = product.get("slug")
                image_url = first(item.get("images"))
                products.append(Product(
                    store="Jumbo",
                    query=query,
                    name=name,
                    price=price,
                    list_price=as_int(item.get("listPrice")) or None,
                    in_stock=item.get("stock") is not False,
                    brand=str(product.get("brand") or "") or None,
                    sku=str(item.get("skuId") or product.get("reference") or "") or None,
                    product_url=f"https://www.jumbo.cl/{slug}/p" if slug else url,
                    image_url=str(image_url) if image_url else None,
                    scraped_at=utc_now(),
                ))
        relevant = limit_relevant(products, query, limit)
        return relevant, SourceStatus("Jumbo", query, "ok", count=len(relevant))
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        return [], SourceStatus("Jumbo", query, "error", str(error))


SANTA_ISABEL_VTEX_SEARCH = (
    "https://santaisabel.vtexcommercestable.com.br/api/catalog_system/pub/products/search"
)


def santa_isabel_search_url(query: str, size: int = 50) -> str:
    # VTEX rechaza ft con "+" (HTTP 400): los espacios van como %20.
    return f"{SANTA_ISABEL_VTEX_SEARCH}?ft={quote(query)}&_from=0&_to={max(0, size - 1)}"


def parse_santa_isabel_vtex(payload: str, query: str, fallback_url: str) -> list[Product]:
    """Productos de la búsqueda pública VTEX de Santa Isabel (products[].items[])."""
    root = json.loads(payload) if payload else []
    products: list[Product] = []
    for product in root if isinstance(root, list) else []:
        if not isinstance(product, dict):
            continue
        item = first(product.get("items"))
        if not isinstance(item, dict):
            continue
        seller = first(item.get("sellers"))
        offer = seller.get("commertialOffer", {}) if isinstance(seller, dict) else {}
        price = as_int(offer.get("Price"))
        name = str(product.get("productName") or item.get("name") or "")
        if not name or price <= 0:
            continue
        link_text = product.get("linkText")
        image = first(item.get("images"))
        image_url = image.get("imageUrl") if isinstance(image, dict) else None
        products.append(Product(
            store="Santa Isabel",
            query=query,
            name=name,
            price=price,
            list_price=as_int(offer.get("ListPrice")) or None,
            in_stock=as_int(offer.get("AvailableQuantity")) > 0,
            brand=str(product.get("brand") or "") or None,
            sku=str(item.get("itemId") or "") or None,
            ean=str(item.get("ean") or "") or None,
            product_url=f"https://www.santaisabel.cl/{link_text}/p" if link_text else fallback_url,
            image_url=str(image_url) if image_url else None,
            scraped_at=utc_now(),
        ))
    return products


def scrape_santa_isabel(query: str, limit: int) -> tuple[list[Product], SourceStatus]:
    # Desde el 15-oct-2026 santaisabel.cl es Next.js y ya no trae
    # window.__renderData; la búsqueda VTEX pública devuelve el mismo payload.
    url = f"https://www.santaisabel.cl/busqueda?ft={quote_plus(query)}"
    try:
        products = parse_santa_isabel_vtex(fetch(santa_isabel_search_url(query)), query, url)
        relevant = limit_relevant(products, query, limit)
        return relevant, SourceStatus("Santa Isabel", query, "ok", count=len(relevant))
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        return [], SourceStatus("Santa Isabel", query, "error", str(error))


def collect_lider_products(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, list):
        items: list[dict[str, Any]] = []
        for item in value:
            items.extend(collect_lider_products(item))
        return items
    if not isinstance(value, dict):
        return []
    if value.get("@type") == "ItemList":
        collected = []
        for element in value.get("itemListElement", []) or []:
            item = element.get("item") if isinstance(element, dict) else None
            if isinstance(item, dict) and item.get("@type") == "Product":
                collected.append(item)
        return collected
    collected = []
    for child in value.values():
        collected.extend(collect_lider_products(child))
    return collected


def scrape_lider(query: str, limit: int) -> tuple[list[Product], SourceStatus]:
    # /v/<slug> still serves JSON-LD prices, but they can disagree with the
    # current search and product pages. Read the same search data the buyer sees.
    url = f"https://super.lider.cl/search?q={quote_plus(query)}"
    try:
        page = fetch(url)
        lider_guard.record_response(200)
        products = parse_lider_search_products(page, query)
        relevant = [product for score, _, product in sorted(
            ((score_name(f"{product.name} {product.brand or ''}", query), index, product)
             for index, product in enumerate(products)),
            key=lambda row: (-row[0], row[1]),
        ) if score >= 0][:limit]
        return relevant, SourceStatus("Lider", query, "ok" if products else "error", count=len(relevant))
    except (HTTPError, URLError, TimeoutError) as error:
        if isinstance(error, HTTPError):
            lider_guard.record_response(error.code, (error.headers or {}).get("Retry-After"))
        return [], SourceStatus("Lider", query, "error", str(error))


def parse_lider_search_products(page: str, query: str) -> list[Product]:
    match = re.search(r'<script[^>]*id=["\']?__NEXT_DATA__["\']?[^>]*>(.*?)</script>', page, re.I | re.S)
    if not match:
        return []
    try:
        root = json.loads(match.group(1))
    except json.JSONDecodeError:
        return []

    products: dict[str, Product] = {}
    def walk(value: Any) -> None:
        if isinstance(value, list):
            for child in value:
                walk(child)
            return
        if not isinstance(value, dict):
            return
        sku = str(value.get("usItemId") or "")
        canonical = str(value.get("canonicalUrl") or "")
        name = str(value.get("name") or "")
        price_info = value.get("priceInfo")
        current = price_info.get("currentPrice") if isinstance(price_info, dict) else None
        price = as_int(current.get("price") if isinstance(current, dict) else value.get("price"))
        if re.fullmatch(r"\d{14}", sku) and canonical.startswith("/ip/") and name and price > 0:
            brand = value.get("brand")
            image = value.get("image")
            promo = lider_volume_promo(value, price)
            products[sku] = Product(
                store="Lider", query=query, name=name, price=price,
                list_price=None, in_stock=value.get("canAddToCart") is not False,
                brand=brand.get("name") if isinstance(brand, dict) else brand if isinstance(brand, str) else None,
                sku=sku, ean=sku, product_url=f"https://super.lider.cl{canonical}",
                image_url=image if isinstance(image, str) and image.startswith("https://") else None,
                scraped_at=utc_now(),
                **(promo.as_product_fields() if promo else {}),
                promo_checked=True,
            )
            return
        for child in value.values():
            walk(child)
    walk(root)
    return list(products.values())


def decode_next_text(value: str) -> str:
    try:
        return json.loads(f'"{value}"')
    except json.JSONDecodeError:
        return value.replace(r"\"", '"').replace(r"\u0026", "&")


def pack_units_from_name(name: str) -> int:
    normalized = normalize(name)
    patterns = (
        r"\b(?:manga|caja|pack|display)\s+(?:de\s+)?(\d{1,3})\s*(?:unidades?|un|uds?)?\b",
        r"\b(\d{1,3})\s*x\s*\d+(?:[.,]\d+)?\s*(?:kg|g|l|ml|cc)\b",
        r"\b(\d{1,3})\s*(?:unidades?|un|uds?)\b",
    )
    for pattern in patterns:
        match = re.search(pattern, normalized, flags=re.I)
        if match:
            return max(1, min(10000, int(match.group(1))))
    return 1


ACUENTA_PRODUCT_RE = re.compile(
    r'\\"product\\":\{\\"name\\":\\"(?P<name>.*?)\\",'
    r'\\"price\\":(?P<price>\d+),'
    r'\\"photosUrl\\":\[(?P<photos>.*?)\],'
    r'.*?\\"sku\\":\\"(?P<sku>\d+)\\"'
    r'.*?\\"ean\\":\[(?P<ean>.*?)\]'
    r'.*?\\"slug\\":\\"(?P<slug>.*?)\\"'
    r'.*?\\"brand\\":\\"(?P<brand>.*?)\\"'
    r'.*?\\"stock\\":(?P<stock>\d+)',
    flags=re.I | re.S,
)


def scrape_acuenta(query: str, limit: int) -> tuple[list[Product], SourceStatus]:
    url = f"https://www.acuenta.cl/search?name={quote_plus(query)}"
    try:
        page = fetch(url)
        products: list[Product] = []
        seen: set[str] = set()
        for match in ACUENTA_PRODUCT_RE.finditer(page):
            sku = match.group("sku")
            if sku in seen:
                continue
            seen.add(sku)
            name = decode_next_text(match.group("name"))
            price = as_int(match.group("price"))
            stock = as_int(match.group("stock"))
            if not name or price <= 0:
                continue
            photos_match = re.search(r'\\"(?P<url>https?[^"]+?)\\"', match.group("photos"))
            ean_match = re.search(r'\\"(?P<ean>\d{8,14})\\"', match.group("ean"))
            slug = decode_next_text(match.group("slug"))
            products.append(Product(
                store="aCuenta",
                query=query,
                name=name,
                price=price,
                list_price=None,
                in_stock=stock > 0,
                brand=decode_next_text(match.group("brand")) or None,
                sku=sku,
                ean=ean_match.group("ean") if ean_match else None,
                product_url=f"https://www.acuenta.cl/p/{slug}" if slug else url,
                image_url=decode_next_text(photos_match.group("url")) if photos_match else None,
                scraped_at=utc_now(),
                channel_type="wholesale",
                pack_units=pack_units_from_name(name),
                minimum_packs=1,
            ))
        relevant = limit_relevant(products, query, limit)
        status = "ok" if relevant else "no_results"
        return relevant, SourceStatus("aCuenta", query, status, count=len(relevant))
    except (HTTPError, URLError, TimeoutError) as error:
        return [], SourceStatus("aCuenta", query, "error", str(error))


def scrape_irurzun(query: str, limit: int) -> tuple[list[Product], SourceStatus]:
    url = "https://irurzun.cl/collections/all/products.json?limit=250&page=1"
    try:
        root = json.loads(fetch(url))
        products: list[Product] = []
        for raw in root.get("products") or []:
            title = str(raw.get("title") or "").strip()
            handle = str(raw.get("handle") or "").strip()
            vendor = str(raw.get("vendor") or "").strip() or None
            images = raw.get("images") or []
            image = images[0] if images else {}
            for variant in raw.get("variants") or []:
                price = as_int(variant.get("price"))
                if not title or not handle or price <= 0 or variant.get("available") is not True:
                    continue
                variant_title = str(variant.get("title") or "").strip()
                name = title
                if variant_title and variant_title.casefold() != "default title":
                    name = f"{title} - {variant_title}"
                public_sku = str(variant.get("sku") or "").strip() or None
                sku = public_sku or str(variant.get("id") or "").strip() or None
                barcode = str(variant.get("barcode") or "").strip() or None
                ean = barcode or (
                    public_sku if public_sku and re.fullmatch(r"\d{8,14}", public_sku) else None
                )
                products.append(Product(
                    store="Irurzun",
                    query=query,
                    name=name,
                    price=price,
                    list_price=None,
                    in_stock=True,
                    brand=vendor,
                    sku=sku,
                    ean=ean,
                    product_url=f"https://irurzun.cl/products/{handle}",
                    image_url=str(image.get("src") or "").strip() or None,
                    scraped_at=utc_now(),
                    channel_type="wholesale",
                    pack_units=pack_units_from_name(name),
                    minimum_packs=1,
                ))
        relevant = limit_relevant(products, query, limit)
        status = "ok" if relevant else "no_results"
        return relevant, SourceStatus("Irurzun", query, status, count=len(relevant))
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        return [], SourceStatus("Irurzun", query, "error", str(error))

def scrape_unimarc(query: str, limit: int) -> tuple[list[Product], SourceStatus]:
    # The public web app currently renders prices for users, but its BFF rejects
    # server-side requests from this environment. Keep this explicit so we do
    # not mix stale/search-engine prices into production data.
    endpoint = (
        "https://bff-unimarc-ecommerce.unimarc.cl"
        f"/products/intelligence-search/{quote_plus(query)}/?from=0&to={max(limit - 1, 0)}&hideUnavailableItems=1"
    )
    try:
        fetch(endpoint)
        return [], SourceStatus("Unimarc", query, "unsupported", "Unexpectedly reachable; adapter not normalized")
    except (HTTPError, URLError, TimeoutError) as error:
        return [], SourceStatus("Unimarc", query, "blocked", str(error))


SCRAPERS = {
    "jumbo": scrape_jumbo,
    "santaisabel": scrape_santa_isabel,
    "lider": scrape_lider,
    "unimarc": scrape_unimarc,
    "acuenta": scrape_acuenta,
    "irurzun": scrape_irurzun,
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Scrape supermarket prices from public retailer pages.")
    parser.add_argument("terms", nargs="+", help="Product terms, e.g. arroz leche huevos")
    parser.add_argument("--limit", type=int, default=8, help="Max products per store/query")
    parser.add_argument(
        "--stores",
        default="jumbo,santaisabel,lider,unimarc,acuenta,irurzun",
        help="Comma-separated stores: jumbo,santaisabel,lider,unimarc,acuenta,irurzun",
    )
    parser.add_argument("--pretty", action="store_true", help="Pretty-print JSON")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    terms = parse_terms(args.terms)
    stores = [store.strip().lower() for store in args.stores.split(",") if store.strip()]
    unknown = [store for store in stores if store not in SCRAPERS]
    if unknown:
        print(json.dumps({"error": f"Unknown stores: {', '.join(unknown)}"}), file=sys.stderr)
        return 2

    started = time.time()
    all_products: list[Product] = []
    statuses: list[SourceStatus] = []

    for query in terms:
        for store in stores:
            products, status = SCRAPERS[store](query, max(1, args.limit))
            all_products.extend(products)
            statuses.append(status)

    payload = {
        "fetched_at": utc_now(),
        "elapsed_seconds": round(time.time() - started, 2),
        "terms": terms,
        "products": [asdict(product) for product in all_products],
        "source_status": [asdict(status) for status in statuses],
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2 if args.pretty else None))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
