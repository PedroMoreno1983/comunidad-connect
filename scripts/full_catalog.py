#!/usr/bin/env python3
"""Full, paginated supermarket catalog crawlers for scheduled ingestion."""

from __future__ import annotations

import html
import json
import math
import os
import re
import sys
import time
from collections.abc import Callable, Iterable, Iterator, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, replace
from http.client import IncompleteRead
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urljoin
from urllib.request import Request, urlopen

from jumbo_vtex_ean import jumbo_item_ean, with_jumbo_eans
import lider_guard
from scrape_supermarkets import Product, pack_units_from_name, utc_now
from supermarket_promotions import (
    VolumePromo,
    acuenta_volume_promo,
    jumbo_volume_promo,
    lider_volume_promo,
)


USER_AGENT = "Mozilla/5.0 (compatible; ConviveConnect/1.0; +https://conviveconnect.com)"
HTTP_HEADERS = {
    "Accept": "text/html,application/xhtml+xml,application/json",
    "Accept-Language": "es-CL,es;q=0.9",
    "User-Agent": USER_AGENT,
}
TOTTUS_BASE = (
    "https://www.tottus.cl/s/browse/v1/listing/cl"
    "?store=to_com&subdomain=tottus&categoryId=CATG27054&categoryName=Tottus"
    "&pgid=34&pid=9e635d19-b626-4171-8beb-d92e58c2a417"
)
UNIMARC_CATEGORIES = (
    "carnes",
    "frutas-y-verduras",
    "lacteos-huevos-y-refrigerados",
    "quesos-y-fiambres",
    "panaderia-y-pasteleria",
    "congelados",
    "despensa",
    "desayuno-y-dulces",
    "bebidas-y-licores",
    "limpieza",
    "perfumeria",
    "bebes-y-ninos",
    "mascotas",
    "hogar",
    "veganos-y-vegetarianos",
)
# El catálogo de Lider se lee de los departamentos del app Next.js (/browse/...).
# Hasta 2026-10 se leía del listado Verbolia /v/precios-en-oferta-sin-sello, que
# tenía ~10.000 productos; Lider lo redujo a ~900 ofertas y la conciliación de
# stock empezó a rechazar cada corrida (observed 929 of 10213).
LIDER_BROWSE_BASE = "https://super.lider.cl"
# Cualquier búsqueda SSR sirve para leer la taxonomía de departamentos.
LIDER_TAXONOMY_URL = f"{LIDER_BROWSE_BASE}/search?q=arroz"
LIDER_NEXT_DATA_RE = re.compile(
    r'<script[^>]*id=["\']?__NEXT_DATA__["\']?[^>]*>([\s\S]*?)</script>',
    re.IGNORECASE,
)
# Válvula de seguridad: ningún departamento debiera superar este tope de páginas.
LIDER_BROWSE_PAGE_CAP = 60
# Lider corta la paginación en 23 páginas (~1.100 productos) aunque el departamento
# tenga más (Desayunos: 1.636). Recorrerlo por precio ascendente y descendente
# cubre ambos extremos: medido el 2026-11-10, 1.609 de 1.636.
LIDER_BROWSE_SORTS = ("price_low", "price_high")
LIDER_BROWSE_DELAY_SECONDS = 0.5


def lider_rotation_settings() -> tuple[int | None, float]:
    """Rotación de Lider (20-11-2026): departamentos por corrida y pausa entre páginas.

    Lider corta con HTTP 412 tras ~50 páginas seguidas. En vez de forzarlo, el
    job de rotación limita las páginas por turno y conserva el avance.
    Sin LIDER_DEPARTMENTS_PER_RUN se recorre todo.
    """
    raw = os.environ.get("LIDER_DEPARTMENTS_PER_RUN", "").strip()
    per_run = int(raw) if raw.isdigit() and int(raw) > 0 else None
    try:
        delay = float(os.environ.get("LIDER_PAGE_DELAY_SECONDS", "") or LIDER_BROWSE_DELAY_SECONDS)
    except ValueError:
        delay = LIDER_BROWSE_DELAY_SECONDS
    return per_run, max(delay, LIDER_BROWSE_DELAY_SECONDS)


def lider_rotation_slice(roots: list[str], per_run: int, now: float | None = None) -> list[str]:
    """Departamentos de este turno: ventana que avanza cada LIDER_ROTATION_HOURS (6 por defecto) sobre la lista ordenada."""
    ordered = sorted(roots)
    if per_run >= len(ordered):
        return ordered
    raw_hours = os.environ.get("LIDER_ROTATION_HOURS", "").strip()
    hours = int(raw_hours) if raw_hours.isdigit() and int(raw_hours) > 0 else 6
    slot = int((now if now is not None else time.time()) // (hours * 3600))
    start = (slot * per_run) % len(ordered)
    return [ordered[(start + index) % len(ordered)] for index in range(per_run)]
# Un departamento con menos de esta fracción de su aggregatedCount se reporta como
# cobertura incompleta (la ingesta guarda lo leído y omite la conciliación).
LIDER_DEPARTMENT_MIN_COVERAGE = 0.9
# Menos productos que esto en total no es un catálogo: es un bloqueo.
LIDER_MIN_CATALOG_SIZE = 5000
# Departamentos del supermercado (el resto es marketplace: Vestuario, Tecno, etc.).
LIDER_SUPERMARKET_DEPARTMENTS = (
    "Bebidas y Snacks",
    "Carnes y Pescados",
    "Chocolates",
    "Colaciones",
    "Congelados",
    "Desayunos y Dulces",
    "Despensa",
    "Frutas y Verduras",
    "Hogar",
    "La Boti",
    "Limpieza y Aseo",
    "Lácteos, Fiambrería y Huevos",
    "Marcas Americanas",
    "Marcas Propias",
    "Mascotas",
    "Mundo Bebé y Juguetería",
    "Panadería y Pastelería",
    "Perfumería y Salud",
    "Platos Preparados",
    "Salud y Estilos De Vida",
)
JUMBO_CATEGORIES = (
    "frutas-y-verduras",
    "lacteos-huevos-y-congelados",
    "despensa",
    "carnes-y-pescados",
    "quesos-y-fiambres",
    "panaderia-y-pasteleria",
    "chocolates-galletas-y-snacks",
    "licores-bebidas-y-aguas",
    "limpieza",
    "belleza-y-cuidado-personal",
    "bebe-y-jugueteria",
    "mascotas",
    "hogar-electro-y-libreria",
)
# Pausas (ms) antes de cada reintento profundo de una pagina intermedia que
# llego vacia o repetida aunque una pagina posterior si trajo productos. En
# las corridas programadas del 29-sep, 30-sep, 9-oct y 13-oct de 2026 fue
# siempre UNA pagina suelta (limpieza 37, bebe 28, belleza 83-85, despensa 78)
# que luego cargaba bien: un render tardio de Jumbo, no un cambio de catalogo.
# Solo se pagan cuando hay un hueco confirmado, nunca en la cola del catalogo.
JUMBO_GAP_RETRY_DELAYS_MS = (5_000, 15_000, 30_000)
# Segunda oportunidad al final de la corrida, cuando Jumbo ya tuvo minutos
# para recuperarse (corrida real del 13-oct: chocolates pagina 43 siguio vacia
# tras los reintentos inmediatos y dejo la reconciliacion sin hacer).
JUMBO_DEFERRED_GAP_DELAYS_MS = (60_000, 120_000)
ACUENTA_HOME_URL = "https://www.acuenta.cl/"
ACUENTA_HEADERS = {
    **HTTP_HEADERS,
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Referer": ACUENTA_HOME_URL,
}
ACUENTA_FALLBACK_CATEGORIES = (
    ("Mascotas", "mascotas/88"),
    ("Belleza", "belleza/99"),
    ("Higiene y Cuidado Personal", "higiene-y-cuidado-personal/98"),
    ("Frescos y Lacteos", "frescos-y-lacteos/07"),
    ("Carnes y Pescados", "carnes-y-pescados/03"),
    ("Aseo y limpieza", "aseo-y-limpieza/11"),
    ("La Boti", "la-boti/80"),
    ("Despensa", "despensa/05"),
    ("Congelados", "congelados/04"),
    ("Desayuno y Dulces", "desayuno-y-dulces/44"),
    ("Bebidas, aguas y jugos", "bebidas-aguas-y-jugos/02"),
    ("Papas fritas y picoteo", "papas-fritas-y-picoteo/51"),
    ("Mundo bebe", "mundo-bebe/09"),
    ("Panaderia y Pasteleria", "panaderia-y-pasteleria/10"),
    ("Frutas y Verduras", "frutas-y-verduras/06"),
    ("Hogar, entretencion y tecnologia", "hogar-entretencion-y-tecnologia/47"),
)


class CatalogCoverageWarning(RuntimeError):
    """Catalog products were refreshed, but stock reconciliation is unsafe."""
IRURZUN_PRODUCTS_URL = "https://irurzun.cl/collections/all/products.json?limit=250"


def fetch_text(
    url: str,
    timeout: int = 35,
    missing_statuses: tuple[int, ...] = (),
    headers: Mapping[str, str] | None = None,
) -> str:
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            request = Request(url, headers=dict(headers or HTTP_HEADERS))
            with urlopen(request, timeout=timeout) as response:
                if url.startswith(LIDER_BROWSE_BASE + "/"):
                    lider_guard.record_response(200)
                charset = response.headers.get_content_charset() or "utf-8"
                return response.read().decode(charset, errors="replace")
        except (OSError, TimeoutError, IncompleteRead) as error:
            if url.startswith(LIDER_BROWSE_BASE + "/") and isinstance(error, HTTPError):
                lider_guard.record_response(error.code, (error.headers or {}).get("Retry-After"))
            if isinstance(error, HTTPError) and error.code in missing_statuses:
                return ""
            last_error = error
            # A rotation has a fixed request budget. Resume transient errors
            # on the next turn instead of issuing extra requests inside a page.
            if url.startswith(LIDER_BROWSE_BASE + "/") and (
                os.getenv("LIDER_WINDOW_PAGES") or os.getenv("LIDER_SAMPLE_QUEUE")
            ):
                break
            if url.startswith(IRURZUN_PRODUCTS_URL) and isinstance(error, HTTPError) and error.code == 429:
                break
            if (url.startswith(LIDER_BROWSE_BASE + "/") and isinstance(error, HTTPError)
                    and error.code in (403, 404, 412, 429)):
                break
            if attempt < 2:
                time.sleep(2**attempt)
    if isinstance(last_error, HTTPError):
        detail = f"HTTP {last_error.code}"
    elif isinstance(last_error, URLError):
        detail = f"URLError: {last_error.reason}"
    elif last_error is not None:
        detail = type(last_error).__name__
    else:
        detail = "unknown error"
    raise RuntimeError(
        f"Public catalog request failed after {attempt + 1} attempts ({detail}): {url}"
    ) from last_error


def fetch_many(
    urls: Iterable[str],
    workers: int = 4,
    missing_statuses: tuple[int, ...] = (),
    headers: Mapping[str, str] | None = None,
) -> Iterator[str]:
    with ThreadPoolExecutor(max_workers=workers) as executor:
        yield from executor.map(
            lambda url: fetch_text(
                url,
                missing_statuses=missing_statuses,
                headers=headers,
            ),
            urls,
        )


def parse_price(value: Any) -> int:
    if isinstance(value, bool) or value is None:
        return 0
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, list):
        return parse_price(value[0] if value else None)
    if not isinstance(value, str):
        return 0
    normalized = value.strip().replace(".", "").replace(",", ".")
    try:
        return int(float(normalized))
    except ValueError:
        digits = re.sub(r"[^0-9]", "", value)
        return int(digits) if digits else 0


def product_key(product: Product) -> str:
    return (
        product.sku
        or product.ean
        or product.product_url
        or f"{product.store}:{product.name.casefold()}"
    )


def unique_products(products: Iterable[Product]) -> Iterator[Product]:
    seen: set[str] = set()
    for product in products:
        key = product_key(product)
        if key in seen:
            continue
        seen.add(key)
        yield product


def extract_next_flight_stream(page_html: str) -> str:
    chunks: list[str] = []
    for match in re.finditer(
        r'self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)</script>',
        page_html,
    ):
        chunk = json.loads(match.group(1))
        if isinstance(chunk, str):
            chunks.append(chunk)
    return "".join(chunks)


def parse_acuenta_categories(page_html: str) -> list[tuple[str, str]]:
    stream = extract_next_flight_stream(page_html)
    pattern = re.compile(
        r'\{"active":true,"boost":(?:null|\d+),'
        r'"hasChildren":(?:true|false),'
        r'"categoryNamesPath":"[^"]+",'
        r'"isAvailableInHome":true,"level":1,'
        r'"name":"(?P<name>[^"]+)",'
        r'"path":"[^"]+","reference":"[^"]+",'
        r'"slug":"(?P<slug>[^"]+)"'
    )
    categories: list[tuple[str, str]] = []
    seen: set[str] = set()
    for match in pattern.finditer(stream):
        slug = match.group("slug")
        if slug in seen:
            continue
        seen.add(slug)
        categories.append((match.group("name"), slug))
    return categories


def acuenta_category_looks_promotional(name: str, slug: str) -> bool:
    haystack = f"{name} {slug}".casefold()
    return any(
        token in haystack
        for token in (
            "luka",
            "oferta",
            "cyber",
            "black friday",
            "black-friday",
            "hot sale",
            "hot-sale",
            "solo hoy",
            "solo-hoy",
        )
    )


def acuenta_categories_from_html(page_html: str) -> list[tuple[str, str]]:
    """Stable grocery aisles first; homepage discovery cannot lead with a promo shell.

    Run 77 died in 1.77s because the live menu opened on
    "Luka, dos y tres lukas" (total>0, zero CatalogProductModel). Grocery
    aisles were never fetched. Fallback slugs stay first; promo names are skipped.
    """
    discovered = parse_acuenta_categories(page_html)
    merged: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(name: str, slug: str) -> None:
        if slug in seen or acuenta_category_looks_promotional(name, slug):
            return
        seen.add(slug)
        merged.append((name, slug))

    for name, slug in ACUENTA_FALLBACK_CATEGORIES:
        add(name, slug)
    for name, slug in discovered:
        add(name, slug)
    return merged or list(ACUENTA_FALLBACK_CATEGORIES)


def parse_acuenta_category_page(
    page_html: str,
    query: str,
) -> tuple[list[Product], int, int]:
    stream = extract_next_flight_stream(page_html)
    references: dict[str, Any] = {}
    for reference in re.finditer(r'(?m)^([0-9a-z]+):(.+)$', stream):
        try:
            references[reference.group(1)] = json.loads(reference.group(2))
        except json.JSONDecodeError:
            continue

    def resolve(value: Any) -> Any:
        if isinstance(value, str) and value.startswith("$"):
            return references.get(value[1:])
        return value

    products: list[Product] = []
    observed_at = utc_now()
    # Live RSC records now append fields after __typename (e.g. "index":0).
    # Run 80 advertised Despensa total 683 with zero SKUs because the parser
    # required CatalogProductModel to be the last key. Walk decoded flight
    # references instead of a line-end regex; never invent missing SKUs.
    for raw in references.values():
        if not isinstance(raw, dict) or raw.get("__typename") != "CatalogProductModel":
            continue
        name = str(raw.get("name") or "").strip()
        regular_price = parse_price(raw.get("price"))
        promotion_price = 0
        promotion = resolve(raw.get("promotion"))
        if (
            isinstance(promotion, dict)
            and promotion.get("type") == "specialPrice"
            and promotion.get("isActive") is not False
        ):
            conditions = resolve(promotion.get("conditions"))
            if isinstance(conditions, list):
                for condition_reference in conditions:
                    condition = resolve(condition_reference)
                    if not isinstance(condition, dict):
                        continue
                    quantity = parse_price(condition.get("quantity"))
                    candidate = parse_price(condition.get("price"))
                    if quantity in (0, 1) and 0 < candidate < regular_price:
                        promotion_price = candidate
                        break
        price = promotion_price or regular_price
        # Umbrales por volumen ("4 X $990"): se guardan aparte y se aplican en
        # la canasta solo cuando la cantidad pedida los alcanza (issue #96).
        volume_promo = acuenta_volume_promo(promotion, price, resolve)
        stock = parse_price(raw.get("stock"))
        sku = str(raw.get("sku") or "").strip() or None
        slug = str(raw.get("slug") or "").strip()
        if not name or price <= 0 or stock <= 0:
            continue
        photos = resolve(raw.get("photosUrl"))
        eans = resolve(raw.get("ean"))
        photos = photos if isinstance(photos, list) else []
        eans = eans if isinstance(eans, list) else []
        ean = next(
            (
                value
                for value in eans
                if isinstance(value, str) and re.fullmatch(r"\d{8,14}", value)
            ),
            None,
        )
        products.append(
            Product(
                store="aCuenta",
                query=query,
                name=name,
                price=price,
                list_price=regular_price if regular_price > price else None,
                in_stock=True,
                brand=str(raw.get("brand") or "").strip() or None,
                sku=sku,
                ean=ean,
                product_url=f"https://www.acuenta.cl/p/{slug}" if slug else None,
                image_url=photos[0] if photos else None,
                scraped_at=observed_at,
                channel_type="wholesale",
                pack_units=pack_units_from_name(name),
                minimum_packs=1,
                **(volume_promo.as_product_fields() if volume_promo else {}),
                promo_checked=True,
            )
        )

    pagination = re.search(
        r'"pagination":\{"page":(?P<page>\d+),"pages":(?P<pages>\d+),'
        r'"total":\{"value":(?P<total>\d+)',
        stream,
    )
    if pagination is None:
        return products, 1, len(products)
    return products, int(pagination.group("pages")), int(pagination.group("total"))


def parse_irurzun_products(payload: str, query: str = "catalogo") -> list[Product]:
    root = json.loads(payload)
    products: list[Product] = []
    observed_at = utc_now()
    for raw in root.get("products") or []:
        title = str(raw.get("title") or "").strip()
        handle = str(raw.get("handle") or "").strip()
        vendor = str(raw.get("vendor") or "").strip() or None
        images = raw.get("images") or []
        image = images[0] if images else {}
        for variant in raw.get("variants") or []:
            price = parse_price(variant.get("price"))
            available = variant.get("available") is True
            if not title or not handle or price <= 0 or not available:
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
            products.append(
                Product(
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
                    scraped_at=observed_at,
                    channel_type="wholesale",
                    pack_units=pack_units_from_name(name),
                    minimum_packs=1,
                )
            )
    return products

def parse_tottus_categories(payload: str) -> list[tuple[str, str, int]]:
    root = json.loads(payload)
    data = root.get("data", root)
    for facet in data.get("facets") or []:
        if facet.get("name") != "Categoría":
            continue
        categories: list[tuple[str, str, int]] = []
        for raw in facet.get("values") or []:
            category_id = str(raw.get("id") or "").strip()
            title = str(raw.get("title") or "").strip()
            count = parse_price(raw.get("count"))
            if category_id and title and count > 0:
                categories.append((category_id, title, count))
        return categories
    return []


def tottus_listing_url(category_id: str, category_name: str, page: int) -> str:
    return (
        "https://www.tottus.cl/s/browse/v1/listing/cl"
        "?store=to_com&subdomain=tottus"
        f"&categoryId={quote(category_id, safe='')}"
        f"&categoryName={quote(category_name, safe='')}"
        "&pgid=34&pid=9e635d19-b626-4171-8beb-d92e58c2a417"
        f"&page={page}"
    )


def tottus_listing_ean(raw: Mapping[str, Any]) -> str | None:
    """EAN si el listado lo trae. Hoy (17-oct-2026) el listado de Tottus no lo
    expone: solo la ficha (okayToShopBarcodes / data-ean), y no se scrapea cada
    ficha. Se lee igual por si Falabella lo agrega al listado."""
    for key in ("gtin", "ean", "barcode", "okayToShopBarcodes", "barcodes"):
        value = raw.get(key)
        if isinstance(value, list):
            value = value[0] if value else None
        text = str(value or "").strip()
        if text.isdigit() and len(text) >= 8:
            return text
    return None


def parse_tottus_page(payload: str, query: str = "catalogo") -> tuple[list[Product], int, int]:
    root = json.loads(payload)
    data = root.get("data", root)
    pagination = data.get("pagination") or {}
    products: list[Product] = []
    observed_at = utc_now()

    for raw in data.get("results") or []:
        prices = raw.get("prices") or []
        current = next(
            (
                price
                for price in prices
                if price.get("crossed") is not True and price.get("type") == "internetPrice"
            ),
            None,
        )
        if current is None:
            current = next((price for price in prices if price.get("crossed") is not True), None)
        regular = next(
            (
                price
                for price in prices
                if price.get("crossed") is True or price.get("type") == "normalPrice"
            ),
            None,
        )
        price = parse_price((current or {}).get("price"))
        list_price = parse_price((regular or {}).get("price")) or None
        name = str(raw.get("displayName") or "").strip()
        sku = str(raw.get("skuId") or raw.get("offeringId") or "").strip() or None
        base_url = str(raw.get("url") or "").strip()
        if not name or price <= 0:
            continue
        product_url = base_url
        if base_url and sku and not base_url.rstrip("/").endswith(f"/{sku}"):
            product_url = f"{base_url.rstrip('/')}/{sku}"
        media = raw.get("mediaUrls") or []
        products.append(
            Product(
                store="Tottus",
                ean=tottus_listing_ean(raw),
                query=query,
                name=name,
                price=price,
                list_price=list_price if list_price and list_price >= price else None,
                in_stock=True,
                brand=str(raw.get("brand") or "").strip() or None,
                sku=sku,
                product_url=product_url or None,
                image_url=str(media[0]) if media else None,
                scraped_at=observed_at,
            )
        )

    return products, int(pagination.get("count") or len(products)), int(
        pagination.get("perPage") or len(products) or 48
    )


def parse_unimarc_next_data(payload: str, query: str) -> tuple[list[Product], int]:
    root = json.loads(html.unescape(payload))
    queries = (
        root.get("props", {})
        .get("pageProps", {})
        .get("dehydratedState", {})
        .get("queries", [])
    )
    available: list[dict[str, Any]] = []
    total = 0
    for entry in queries:
        data = entry.get("state", {}).get("data", {})
        candidate = data.get("availableProducts")
        if isinstance(candidate, list) and len(candidate) > len(available):
            available = candidate
        resource = data.get("resource")
        if isinstance(resource, dict):
            resource = resource.get("total") or resource.get("count")
        total = max(total, parse_price(resource))

    products: list[Product] = []
    observed_at = utc_now()
    for raw in available:
        sellers = raw.get("sellers") or []
        seller = sellers[0] if sellers else {}
        price = parse_price(seller.get("price"))
        list_price = parse_price(seller.get("listPrice")) or None
        available_quantity = parse_price(seller.get("availableQuantity"))
        name = str(raw.get("name") or raw.get("nameComplete") or "").strip()
        if not name or price <= 0 or available_quantity <= 0:
            continue
        raw_slug = str(raw.get("slug") or raw.get("detailUrl") or "").strip()
        slug = re.sub(r"^/+|/p/?$", "", raw_slug)
        images = raw.get("images") or []
        products.append(
            Product(
                store="Unimarc",
                query=query,
                name=name,
                price=price,
                list_price=list_price if list_price and list_price >= price else None,
                in_stock=True,
                brand=str(raw.get("brand") or "").strip() or None,
                sku=str(raw.get("itemId") or raw.get("sku") or "").strip() or None,
                ean=str(raw.get("ean") or "").strip() or None,
                product_url=f"https://www.unimarc.cl/product/{slug}" if slug else None,
                image_url=str(images[0]) if images else None,
                scraped_at=observed_at,
            )
        )
    return products, total or len(products)


def parse_jumbo_payload(data: dict[str, Any], query: str) -> tuple[list[Product], int]:
    products: list[Product] = []
    observed_at = utc_now()
    for raw in data.get("products") or []:
        items = raw.get("items") or []
        item = items[0] if items else {}
        price = parse_price(item.get("price"))
        list_price = parse_price(item.get("listPrice")) or None
        name = str(item.get("name") or "").strip()
        if not name or price <= 0 or item.get("stock") is False:
            continue
        slug = str(raw.get("slug") or "").strip()
        images = item.get("images") or []
        volume_promo = jumbo_volume_promo(item, price)
        products.append(
            Product(
                store="Jumbo",
                query=query,
                name=name,
                price=price,
                list_price=list_price if list_price and list_price >= price else None,
                in_stock=True,
                brand=str(raw.get("brand") or "").strip() or None,
                sku=str(item.get("skuId") or raw.get("reference") or "").strip() or None,
                ean=jumbo_item_ean(item),
                product_url=f"https://www.jumbo.cl/{slug}/p" if slug else None,
                image_url=str(images[0]) if images else None,
                scraped_at=observed_at,
                **(volume_promo.as_product_fields() if volume_promo else {}),
                # Solo si el payload trae la lista: sin ella no se sabe si hay promo.
                promo_checked=isinstance(item.get("promotions"), list),
            )
        )
    return products, parse_price(data.get("results")) or len(products)


def jumbo_payload_candidates(value: Any) -> Iterator[dict[str, Any]]:
    """Find Jumbo product-list payloads nested in browser JSON responses."""
    if isinstance(value, dict):
        products = value.get("products")
        if (
            isinstance(products, list)
            and products
            and any(
                isinstance(product, dict) and isinstance(product.get("items"), list)
                for product in products
            )
        ):
            yield value
        for nested in value.values():
            yield from jumbo_payload_candidates(nested)
    elif isinstance(value, list):
        for nested in value:
            yield from jumbo_payload_candidates(nested)


def jumbo_page_count_from_links(hrefs: Iterable[Any]) -> int:
    page_count = 1
    for href in hrefs:
        match = re.search(r"(?:[?&])page=(\d+)", str(href), flags=re.I)
        if match:
            page_count = max(page_count, int(match.group(1)))
    return page_count


def jumbo_pagination_target(current_url: str, href: str | None) -> str | None:
    """Resolve a Jumbo page link so cookie overlays cannot block pagination."""
    normalized_href = str(href or "").strip()
    if not normalized_href:
        return None
    return urljoin(current_url, normalized_href)


def jumbo_category_page_url(category: str, page_number: int) -> str:
    """Jumbo PLP pages are addressable as `?page=N`. Do not click pager buttons.

    The visible control for page 41 is often missing even when pages 1–40
    exist; `jumbo_final_page` caps N to the pager's last link. Page 41 of
    lacteos is a 404 on the live site (checked 2026-08-28).
    """
    slug = str(category or "").strip().strip("/")
    if page_number <= 1:
        return f"https://www.jumbo.cl/{slug}"
    return f"https://www.jumbo.cl/{slug}?page={page_number}"


def jumbo_final_page(
    max_pages: int | None,
    pager_last: int,
    advertised_pages: int,
) -> tuple[int, bool]:
    """Prefer the last page number in the PLP pager over ceil(BFF total / page size).

    Lacteos advertised enough results for page 41, but the pager and live site
    stop at page 40 (page 41 is 404). Using the inflated BFF total aborted the
    whole Jumbo job.
    """
    if max_pages is not None:
        return max_pages, False
    if pager_last > 1:
        return pager_last, False
    if advertised_pages > 1:
        return advertised_pages, False
    return 200, True


def jumbo_category_coverage_sufficient(observed: int, advertised: int) -> bool:
    """Allow stock-filtered totals, but reject a category that ended far too early."""
    return advertised <= 0 or observed >= math.ceil(advertised * 0.75)


def _json_ld_objects(page_html: str) -> Iterator[dict[str, Any]]:
    for match in re.finditer(
        r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        page_html,
        flags=re.I | re.S,
    ):
        raw = html.unescape(match.group(1)).strip()
        try:
            document = json.loads(raw)
        except json.JSONDecodeError:
            continue
        pending: list[Any] = [document]
        while pending:
            value = pending.pop()
            if isinstance(value, dict):
                yield value
                pending.extend(value.values())
            elif isinstance(value, list):
                pending.extend(value)


def jumbo_unavailable_page(page_html: str, number: int, *, last: bool = False) -> set[str]:
    """Sólo una lista explícita, ordenada y completa demuestra falta de stock.

    Jumbo numera los resultados desde 1 en bloques de 40, incluso si ninguno
    se vende. Si cambia el formato, conservar la detección normal de huecos.
    """
    lists = [doc for doc in _json_ld_objects(page_html) if doc.get("@type") == "ItemList"]
    if len(lists) != 1:
        return set()
    entries = lists[0].get("itemListElement")
    if not isinstance(entries, list) or not 1 <= len(entries) <= 40 or (not last and len(entries) != 40):
        return set()
    urls: set[str] = set()
    for position, entry in enumerate(entries, start=40 * (number - 1) + 1):
        if not isinstance(entry, dict) or entry.get("position") != position:
            return set()
        item = entry.get("item")
        if not isinstance(item, dict) or item.get("@type") != "Product":
            return set()
        url = str(item.get("url") or "")
        offer = item.get("offers")
        if not re.fullmatch(r"https://www\.jumbo\.cl/[^/?#]+/p/?", url) or url in urls:
            return set()
        if not isinstance(offer, dict) or offer.get("availability") != "https://schema.org/OutOfStock":
            return set()
        urls.add(url)
    return urls


def parse_jumbo_html(page_html: str, query: str) -> tuple[list[Product], int]:
    products: list[Product] = []
    observed_at = utc_now()

    for document in _json_ld_objects(page_html):
        if document.get("@type") != "ItemList":
            continue
        for entry in document.get("itemListElement") or []:
            if not isinstance(entry, dict):
                continue
            raw = entry.get("item") or entry
            if not isinstance(raw, dict):
                continue
            offers = raw.get("offers") or {}
            if isinstance(offers, list):
                offers = offers[0] if offers else {}
            if not isinstance(offers, dict):
                continue
            name = str(raw.get("name") or entry.get("name") or "").strip()
            product_url = str(raw.get("url") or entry.get("url") or "").strip()
            price = parse_price(offers.get("price"))
            availability = str(offers.get("availability") or "")
            if (
                not name
                or not product_url
                or price <= 0
                or (availability and not availability.endswith("/InStock"))
            ):
                continue
            brand_value = raw.get("brand")
            brand = (
                str(brand_value.get("name") or "").strip()
                if isinstance(brand_value, dict)
                else str(brand_value or "").strip()
            )
            image_value = raw.get("image")
            if isinstance(image_value, list):
                image_value = image_value[0] if image_value else None
            sku_match = re.search(r"-(\d{5,})(?:/p)?/?$", product_url)
            products.append(
                Product(
                    store="Jumbo",
                    query=query,
                    name=name,
                    price=price,
                    list_price=None,
                    in_stock=True,
                    brand=brand or None,
                    sku=sku_match.group(1) if sku_match else None,
                    product_url=product_url,
                    image_url=str(image_value).strip() if image_value else None,
                    scraped_at=observed_at,
                )
            )

    # Jumbo renders the product count through nested markup. Searching the raw
    # HTML misses values such as "<span>617</span> productos" and silently
    # reduces the crawl to the first page. Normalize the visible text first so
    # pagination remains complete even when Jumbo changes wrapper elements.
    page_text = html.unescape(re.sub(r"<[^>]+>", " ", page_html))
    page_text = re.sub(r"\s+", " ", page_text)
    total_match = re.search(r"(\d[\d.]*)\s+productos", page_text, flags=re.I)
    page_count_match = re.search(
        r"p[aá]gina\s+\d+\s+de\s+(\d+)",
        page_text,
        flags=re.I,
    )
    page_count = parse_price(page_count_match.group(1)) if page_count_match else 0
    total = parse_price(total_match.group(1)) if total_match else 0
    if total <= 0 and page_count > 0:
        total = len(products) * page_count
    return list(unique_products(products)), total or len(products)

def extract_santa_render_data(page_html: str) -> dict[str, Any]:
    match = re.search(r'window\.__renderData\s*=\s*("(?:\\.|[^"\\])*")', page_html)
    if not match:
        raise ValueError("Santa Isabel page does not contain window.__renderData")
    serialized = json.loads(match.group(1))
    if not isinstance(serialized, str):
        raise ValueError("Santa Isabel render data is not a JSON string")
    return json.loads(serialized)


def parse_santa_render_data(data: dict[str, Any], query: str) -> list[Product]:
    raw_products = data.get("plp", {}).get("plp_products", {}).get("products") or []
    products: list[Product] = []
    observed_at = utc_now()
    for raw in raw_products:
        items = raw.get("items") or []
        item = items[0] if items else {}
        sellers = item.get("sellers") or []
        seller = sellers[0] if sellers else {}
        offer = seller.get("commertialOffer") or {}
        price = parse_price(offer.get("Price"))
        list_price = parse_price(offer.get("ListPrice")) or None
        name = str(raw.get("productName") or item.get("name") or "").strip()
        if not name or price <= 0 or parse_price(offer.get("AvailableQuantity")) <= 0:
            continue
        link_text = str(raw.get("linkText") or "").strip()
        images = item.get("images") or []
        image = images[0] if images else {}
        products.append(
            Product(
                store="Santa Isabel",
                query=query,
                name=name,
                price=price,
                list_price=list_price if list_price and list_price >= price else None,
                in_stock=True,
                brand=str(raw.get("brand") or "").strip() or None,
                sku=str(item.get("itemId") or "").strip() or None,
                ean=str(item.get("ean") or "").strip() or None,
                product_url=(
                    f"https://www.santaisabel.cl/{link_text.lstrip('/')}/p"
                    if link_text
                    else None
                ),
                image_url=str(image.get("imageUrl") or "").strip() or None,
                scraped_at=observed_at,
            )
        )
    return products


def _lider_search_result(page_html: str) -> dict[str, Any]:
    """props.pageProps.initialData.searchResult de una página /browse/ de Lider, o {}."""
    match = LIDER_NEXT_DATA_RE.search(page_html)
    if not match:
        return {}
    try:
        root = json.loads(match.group(1))
    except json.JSONDecodeError:
        return {}
    search_result = (
        (root.get("props") or {})
        .get("pageProps", {})
        .get("initialData", {})
        .get("searchResult")
    )
    return search_result if isinstance(search_result, dict) else {}


def _lider_browse_items(search_result: Mapping[str, Any]) -> Iterator[dict[str, Any]]:
    for stack in search_result.get("itemStacks") or []:
        if not isinstance(stack, dict):
            continue
        for item in stack.get("items") or []:
            if isinstance(item, dict):
                yield item


def parse_lider_browse_products(
    page_html: str,
    query: str = "catalogo",
    cart_refs: dict[str, dict[str, str]] | None = None,
) -> tuple[list[Product], int, int]:
    """Productos, maxPage y aggregatedCount de una página /browse/ de Lider.

    Cada item trae usItemId (el SKU que usan el carro y la URL /ip/), nombre,
    marca, imagen, stock, precio y priceInfo.wasPrice (precio normal en ofertas).
    """
    search_result = _lider_search_result(page_html)
    max_page = parse_price((search_result.get("paginationV2") or {}).get("maxPage"))
    aggregated = parse_price(search_result.get("aggregatedCount"))
    products: list[Product] = []
    observed_at = utc_now()
    for item in _lider_browse_items(search_result):
        sku = str(item.get("usItemId") or "").strip()
        name = str(item.get("name") or "").strip()
        price = parse_price(item.get("price"))
        if not sku or not name or price <= 0:
            continue
        offer = str(item.get("offerId") or "").strip()
        unit = str(item.get("salesUnit") or "EACH").strip()
        if (cart_refs is not None and sku.isdigit() and re.fullmatch(r"[A-Za-z0-9_-]{1,160}", offer)
                and re.fullmatch(r"[A-Z_]{1,32}", unit)):
            cart_refs[sku] = {"offerId": offer, "salesUnit": unit}
        was_price = parse_price((item.get("priceInfo") or {}).get("wasPrice"))
        availability = str((item.get("availabilityStatusV2") or {}).get("value") or "")
        canonical = str(item.get("canonicalUrl") or "").split("?", 1)[0]
        image = item.get("image") or (item.get("imageInfo") or {}).get("thumbnailUrl")
        products.append(
            Product(
                store="Lider",
                query=query,
                name=name,
                price=price,
                list_price=was_price if was_price > price else None,
                in_stock=availability == "IN_STOCK" and not item.get("isOutOfStock"),
                brand=str(item.get("brand") or "").strip() or None,
                sku=sku,
                ean=sku,
                product_url=urljoin(LIDER_BROWSE_BASE, canonical) if canonical else None,
                image_url=str(image or "").strip() or None,
                scraped_at=observed_at,
            )
        )
    return products, max_page, aggregated


def describe_lider_taxonomy_page(page_html: str) -> str:
    """Pista corta de por qué no salieron departamentos: bloqueo o cambio de página."""
    match = LIDER_NEXT_DATA_RE.search(page_html)
    if not match:
        blocked = "px-captcha" in page_html.lower() or "/blocked?" in page_html
        return f"{'bloqueado por anti-bot' if blocked else 'sin __NEXT_DATA__'}, {len(page_html)} bytes"
    # Dónde aparecen hoy los nombres de departamento conocidos, para seguirles la pista.
    hits = []
    for name in ("Despensa", "Lácteos", "Limpieza y Aseo", "Frutas y Verduras"):
        index = page_html.find(name)
        if index >= 0:
            hits.append(" ".join(page_html[max(0, index - 160):index + 40].split()))
    clues = " || ".join(hits)[:900]
    names: set[str] = set()

    def visit(node: Any) -> None:
        if isinstance(node, dict):
            departments = node.get("departments")
            if isinstance(departments, list):
                names.update(str(item.get("name")) for item in departments if isinstance(item, dict) and item.get("name"))
            for child in node.values():
                visit(child)
        elif isinstance(node, list):
            for child in node:
                visit(child)

    try:
        visit(json.loads(match.group(1)))
    except json.JSONDecodeError:
        return "__NEXT_DATA__ ilegible"
    # Departamentos de primer nivel: {name, url: /content|browse/<slug>/<id>} en cualquier parte del JSON.
    tops: dict[str, str] = {}

    def collect(node: Any, path: str) -> None:
        if isinstance(node, dict):
            url = node.get("url") or node.get("cta") or ""
            if isinstance(url, dict):
                url = url.get("clickThrough", {}).get("value", "") if isinstance(url.get("clickThrough"), dict) else ""
            if isinstance(url, str) and re.match(r"^/(content|browse)/[a-z0-9-]+/\d+$", url) and node.get("name"):
                tops.setdefault(f"{node.get('name')}={url}", path)
            for key, child in node.items():
                collect(child, f"{path}.{key}")
        elif isinstance(node, list):
            for child in node[:200]:
                collect(child, f"{path}[]")

    try:
        collect(json.loads(match.group(1)), "$")
    except json.JSONDecodeError:
        pass
    shown = "; ".join(f"{key} @ {path[-80:]}" for key, path in list(tops.items())[:25])
    return "departamentos vistos: " + (", ".join(sorted(names))[:300] or "ninguno") + " | primer nivel: " + (shown[:2500] or "ninguno")


def lider_department_browse_urls(page_html: str) -> list[str]:
    """URLs /browse/<slug>/<id> de los departamentos de supermercado.

    Se leen del bootstrapData.header de cualquier página SSR de super.lider.cl
    (el cta apunta a /content/<slug>/<id> y la página navegable es /browse/...).
    """
    match = LIDER_NEXT_DATA_RE.search(page_html)
    if not match:
        return []
    try:
        root = json.loads(match.group(1))
    except json.JSONDecodeError:
        return []

    urls: list[str] = []
    seen: set[str] = set()

    def visit(node: Any) -> None:
        if isinstance(node, dict):
            departments = node.get("departments")
            if isinstance(departments, list):
                for department in departments:
                    if not isinstance(department, dict):
                        continue
                    if str(department.get("name") or "") not in LIDER_SUPERMARKET_DEPARTMENTS:
                        continue
                    cta = department.get("cta")
                    click = cta.get("clickThrough") if isinstance(cta, dict) else None
                    value = str(click.get("value") or "") if isinstance(click, dict) else ""
                    slug_id = re.match(r"^/content/([a-z0-9-]+/[1-9]\d*)$", value)
                    if slug_id:
                        url = f"{LIDER_BROWSE_BASE}/browse/{slug_id.group(1)}"
                        if url not in seen:
                            seen.add(url)
                            urls.append(url)
            for value in node.values():
                visit(value)
        elif isinstance(node, list):
            for value in node:
                visit(value)

    visit(root)
    return urls


# 20-11-2026: Lider sacó el menú de departamentos del JSON de la página y los
# renombró ("Despensa y panadería"). El departamento sigue en la ruta de
# categoría de cada producto (category.path[0]), así que se descubren con unas
# pocas búsquedas de supermercado, con pausa, y se recorren igual que antes.
LIDER_DEPARTMENT_SEED_QUERIES = (
    "arroz", "leche", "detergente", "pollo", "manzana", "bebida", "yogurt",
    "papel higienico", "comida perro", "pañales", "helado", "galletas", "shampoo", "vino",
)


def lider_departments_from_search(page_html: str) -> list[str]:
    """URLs /browse/<slug>/<id> del primer nivel de category.path de los productos."""
    match = LIDER_NEXT_DATA_RE.search(page_html)
    if not match:
        return []
    try:
        root = json.loads(match.group(1))
    except json.JSONDecodeError:
        return []
    urls: list[str] = []

    def visit(node: Any) -> None:
        if isinstance(node, dict):
            category = node.get("category")
            path = category.get("path") if isinstance(category, dict) else None
            if isinstance(path, list) and path and isinstance(path[0], dict):
                slug_id = re.match(r"^/content/([a-z0-9-]+/[1-9]\d*)$", str(path[0].get("url") or ""))
                if slug_id:
                    url = f"{LIDER_BROWSE_BASE}/browse/{slug_id.group(1)}"
                    if url not in urls:
                        urls.append(url)
            for value in node.values():
                visit(value)
        elif isinstance(node, list):
            for value in node:
                visit(value)

    visit(root)
    return urls


def lider_rejected(error: Exception) -> bool:
    return bool(re.search(r"HTTP (403|412|429)\b", str(error)))


def discover_lider_departments(first_page: str = "", *, read: Callable[[str], str] | None = None) -> list[str]:
    roots: list[str] = []
    for index, query in enumerate(LIDER_DEPARTMENT_SEED_QUERIES):
        if index and read is None:
            time.sleep(lider_rotation_settings()[1])
        try:
            page_html = first_page if not index and first_page else (read or fetch_text)(
                f"{LIDER_BROWSE_BASE}/search?q={quote(query)}"
            )
        except RuntimeError as exc:
            if lider_rejected(exc):
                raise
            print(f"[lider] búsqueda semilla '{query}' falló ({exc})", file=sys.stderr)
            continue
        for url in lider_departments_from_search(page_html):
            if url not in roots:
                roots.append(url)
    print(f"[lider] departamentos descubiertos: {len(roots)}", file=sys.stderr)
    return roots


def parse_lider_browse_page(page_html: str) -> tuple[list[tuple[str, int, int]], int]:
    """Extrae (sku, price, was_price) y maxPage de una página /browse/ de Lider.

    Los items viven en props.pageProps.initialData.searchResult.itemStacks[].items[]
    y cada uno trae usItemId (== SKU de la URL Verbolia), price y priceInfo.wasPrice.
    """
    match = LIDER_NEXT_DATA_RE.search(page_html)
    if not match:
        return [], 0
    try:
        root = json.loads(match.group(1))
    except json.JSONDecodeError:
        return [], 0
    search_result = (
        (root.get("props") or {})
        .get("pageProps", {})
        .get("initialData", {})
        .get("searchResult")
        or {}
    )
    max_page = parse_price((search_result.get("paginationV2") or {}).get("maxPage"))
    rows: list[tuple[str, int, int]] = []
    for stack in search_result.get("itemStacks") or []:
        if not isinstance(stack, dict):
            continue
        for item in stack.get("items") or []:
            if not isinstance(item, dict):
                continue
            sku = str(item.get("usItemId") or "").strip()
            price = parse_price(item.get("price"))
            was_price = parse_price((item.get("priceInfo") or {}).get("wasPrice"))
            if sku and price > 0:
                rows.append((sku, price, was_price))
    return rows, max_page


def parse_lider_browse_promotions(page_html: str) -> dict[str, VolumePromo | None]:
    """sku -> promoción por volumen (o None) de una página /browse/ de Lider.

    Mismos items que `parse_lider_browse_page`; el badge vive en
    `badges.flags[].text` ("Combina 4 x $2.390", "2 x $3.000"). Un sku presente
    con None significa "revisado y sin promoción", distinto de no haberlo visto.
    """
    match = LIDER_NEXT_DATA_RE.search(page_html)
    if not match:
        return {}
    try:
        root = json.loads(match.group(1))
    except json.JSONDecodeError:
        return {}
    search_result = (
        (root.get("props") or {})
        .get("pageProps", {})
        .get("initialData", {})
        .get("searchResult")
        or {}
    )
    promotions: dict[str, VolumePromo | None] = {}
    for stack in search_result.get("itemStacks") or []:
        if not isinstance(stack, dict):
            continue
        for item in stack.get("items") or []:
            if not isinstance(item, dict):
                continue
            sku = str(item.get("usItemId") or "").strip()
            price = parse_price(item.get("price"))
            if sku and price > 0:
                promotions[sku] = lider_volume_promo(item, price)
    return promotions


def santa_categories(home_data: dict[str, Any]) -> list[str]:
    items = home_data.get("menu", {}).get("acf", {}).get("items") or []
    excluded = {"marcas-exclusivas", "productos-importados", "libres-de", "mypes"}
    categories: list[str] = []
    for item in items:
        if item.get("active") is not True:
            continue
        slug = str(item.get("url") or "").strip("/")
        if not slug or "/" in slug or slug in excluded:
            continue
        categories.append(slug)
    return categories


def crawl_tottus(max_pages: int | None = None) -> Iterator[Product]:
    root_payload = fetch_text(f"{TOTTUS_BASE}&page=1")
    categories = parse_tottus_categories(root_payload)
    if not categories:
        raise RuntimeError("Tottus root listing did not publish category facets")

    for category_id, category_name, _ in categories:
        first_payload = fetch_text(tottus_listing_url(category_id, category_name, 1))
        first_products, total, per_page = parse_tottus_page(first_payload, category_name)
        yield from first_products
        page_count = math.ceil(total / max(per_page, 1))
        if max_pages is not None:
            page_count = min(page_count, max_pages)
        if page_count > 200:
            raise RuntimeError(
                f"Tottus category {category_name} still exceeds the public 200-page limit"
            )
        urls = (
            tottus_listing_url(category_id, category_name, page_number)
            for page_number in range(2, page_count + 1)
        )
        for payload in fetch_many(urls):
            products, _, _ = parse_tottus_page(payload, category_name)
            if not products:
                break
            yield from products


SANTA_VTEX_API = "https://santaisabel.vtexcommercestable.com.br/api/catalog_system/pub"
SANTA_EXCLUDED_CATEGORIES = {"marcas-exclusivas", "productos-importados", "libres-de", "mypes"}
SANTA_EAN_BATCH_SIZE = 50
# Pausas antes de reintentar una página que volvió sin productos nuevos en medio del listado.
SANTA_PAGE_RETRY_PAUSES = (3.0, 8.0)
SANTA_LISTING_PREFIX = "PLP Categ"  # "PLP Categorías: Despensa"; los carruseles traen otro `list`


def santa_department_slugs(tree_payload: str) -> list[str]:
    """Departamentos de primer nivel del árbol de categorías VTEX de Santa Isabel."""
    try:
        tree = json.loads(tree_payload) if tree_payload else []
    except json.JSONDecodeError:
        tree = []
    slugs: list[str] = []
    for department in tree if isinstance(tree, list) else []:
        if not isinstance(department, dict):
            continue
        url = str(department.get("url") or "").rstrip("/")
        slug = url.rsplit("/", 1)[-1] if url else ""
        if slug and slug not in SANTA_EXCLUDED_CATEGORIES and slug not in slugs:
            slugs.append(slug)
    return slugs


def parse_santa_listing_html(page_html: str) -> tuple[list[dict[str, Any]], int]:
    """(productos del listado, total anunciado) de una página de categoría.

    Desde el 15-oct-2026 santaisabel.cl es Next.js (igual que jumbo.cl): ya no
    hay window.__renderData. Cada tarjeta trae data-gtm-impression con el skuId
    VTEX (`id`), refId, nombre y precio; el EAN se completa luego por VTEX.
    """
    listing: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in re.findall(r'data-gtm-impression="([^"]+)"', page_html):
        try:
            impression = json.loads(html.unescape(raw))
        except json.JSONDecodeError:
            continue
        if not isinstance(impression, dict):
            continue
        if not str(impression.get("list") or "").startswith(SANTA_LISTING_PREFIX):
            continue
        sku = str(impression.get("id") or "").strip()
        if not sku or sku in seen or impression.get("stock") is False:
            continue
        seen.add(sku)
        listing.append(impression)
    total_match = re.search(r'data-cnstrc-num-results="(\d+)"', page_html)
    return listing, int(total_match.group(1)) if total_match else 0


def santa_vtex_sku_url(sku_ids: Iterable[str]) -> str:
    skus = [sku for sku in sku_ids if sku]
    params = [("fq", f"skuId:{sku}") for sku in skus]
    params += [("_from", "0"), ("_to", str(max(0, len(skus) - 1)))]
    return f"{SANTA_VTEX_API}/products/search?{urlencode(params)}"


def parse_santa_vtex_products(payload: str, query: str) -> list[Product]:
    try:
        root = json.loads(payload) if payload else []
    except json.JSONDecodeError:
        return []
    if not isinstance(root, list):
        return []
    return parse_santa_render_data({"plp": {"plp_products": {"products": root}}}, query)


def santa_products_from_listing(
    listing: list[dict[str, Any]], vtex_payload: str, query: str
) -> list[Product]:
    """Cruza el listado del sitio con el catálogo VTEX (EAN, precio normal, imagen).

    Manda lo que muestra el sitio: precio y skus. Si VTEX no devuelve un sku,
    el producto se guarda igual con los datos del listado, sin EAN.
    """
    by_sku = {product.sku: product for product in parse_santa_vtex_products(vtex_payload, query)}
    products: list[Product] = []
    observed_at = utc_now()
    for entry in listing:
        sku = str(entry.get("id") or "").strip()
        price = parse_price(entry.get("price"))
        vtex = by_sku.get(sku)
        if vtex is not None:
            if price > 0 and price != vtex.price:
                list_price = vtex.list_price if vtex.list_price and vtex.list_price >= price else None
                vtex = replace(vtex, price=price, list_price=list_price)
            products.append(vtex)
            continue
        name = str(entry.get("name") or "").strip()
        if not name or price <= 0:
            continue
        products.append(
            Product(
                store="Santa Isabel",
                query=query,
                name=name,
                price=price,
                list_price=None,
                in_stock=True,
                brand=str(entry.get("brand") or "").strip() or None,
                sku=sku,
                scraped_at=observed_at,
            )
        )
    return products


def _santa_fetch(url: str, attempts: int = 3, pause: float = 5.0) -> str:
    # El sitio y el catálogo VTEX devuelven 500 sueltos bajo carga; fetch_text
    # ya reintenta 3 veces en ~3 s, acá se espera más antes de rendirse.
    for attempt in range(attempts):
        try:
            return fetch_text(url, missing_statuses=(404,))
        except RuntimeError:
            if attempt == attempts - 1:
                raise
            time.sleep(pause * (2**attempt))
    return ""


def _santa_fetch_optional(url: str) -> str:
    # El EAN es un extra: si VTEX no responde, el lote se guarda sin EAN.
    try:
        return _santa_fetch(url)
    except RuntimeError as error:
        print(f"santa isabel ean batch skipped: {error}", file=sys.stderr)
        return ""


def _santa_fetch_many(urls: list[str], optional: bool = False) -> Iterator[str]:
    with ThreadPoolExecutor(max_workers=4) as executor:
        yield from executor.map(_santa_fetch_optional if optional else _santa_fetch, urls)


def crawl_santa(max_pages: int | None = None) -> Iterator[Product]:
    slugs = santa_department_slugs(fetch_text(f"{SANTA_VTEX_API}/category/tree/3"))
    if not slugs:
        raise RuntimeError("Santa Isabel VTEX category tree is empty")
    coverage_warnings: list[str] = []
    for slug in slugs:
        listing: list[dict[str, Any]] = []
        seen_skus: set[str] = set()
        advertised = 0
        page_number = 1
        while max_pages is None or page_number <= max_pages:
            final_page = page_number + 3
            if max_pages is not None:
                final_page = min(final_page, max_pages)
            page_numbers = list(range(page_number, final_page + 1))
            urls = [f"https://www.santaisabel.cl/{quote(slug)}?page={n}" for n in page_numbers]
            reached_end = False
            for url, payload in zip(urls, _santa_fetch_many(urls)):
                entries, total = parse_santa_listing_html(payload)
                advertised = max(advertised, total)
                fresh = [entry for entry in entries if str(entry["id"]) not in seen_skus]
                if not fresh and advertised and len(listing) < advertised * 0.9:
                    # Bajo carga, el sitio a veces sirve una página repetida en medio
                    # del listado: botillería cortaba en 678 de 1.443 cuando, leída de
                    # a una, entrega 1.452. Antes de darlo por terminado, se reintenta.
                    for pause in SANTA_PAGE_RETRY_PAUSES:
                        time.sleep(pause)
                        entries, _ = parse_santa_listing_html(_santa_fetch(url))
                        fresh = [entry for entry in entries if str(entry["id"]) not in seen_skus]
                        if fresh:
                            break
                if not fresh:
                    reached_end = True
                    break
                seen_skus.update(str(entry["id"]) for entry in fresh)
                listing.extend(fresh)
            if reached_end or len(page_numbers) < 4:
                break
            page_number += len(page_numbers)
        if max_pages is None and advertised and len(listing) < advertised * 0.9:
            coverage_warnings.append(f"{slug}: {len(listing)} of {advertised}")
        batches = [
            listing[start : start + SANTA_EAN_BATCH_SIZE]
            for start in range(0, len(listing), SANTA_EAN_BATCH_SIZE)
        ]
        payloads = _santa_fetch_many(
            [santa_vtex_sku_url(str(entry["id"]) for entry in batch) for batch in batches],
            optional=True,
        )
        for batch, payload in zip(batches, payloads):
            yield from santa_products_from_listing(batch, payload, slug)
    if coverage_warnings:
        raise CatalogCoverageWarning(
            "Santa Isabel listing incomplete: " + "; ".join(coverage_warnings)
        )


def _require_playwright() -> Any:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as error:
        raise RuntimeError(
            "Playwright is required for Jumbo and Unimarc. "
            "Run: python -m pip install playwright && python -m playwright install chromium"
        ) from error
    return sync_playwright


def _playwright_goto_with_retry(page: Any, url: str, attempts: int = 3) -> None:
    last_error: Exception | None = None
    for attempt in range(attempts):
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=45_000)
            page.wait_for_timeout(3_000)
            return
        except Exception as error:  # noqa: BLE001 - Playwright timeouts are retryable.
            last_error = error
            if attempt < attempts - 1:
                time.sleep(2 ** attempt)
    raise RuntimeError(
        f"Playwright failed to open {url} after {attempts} attempts: {last_error}"
    ) from last_error


def crawl_unimarc(max_pages: int | None = None) -> Iterator[Product]:
    sync_playwright = _require_playwright()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(user_agent=USER_AGENT, locale="es-CL")
        try:
            for category in UNIMARC_CATEGORIES:
                page_number = 1
                total = 1
                while page_number <= math.ceil(total / 50):
                    if max_pages is not None and page_number > max_pages:
                        break
                    page.goto(
                        f"https://www.unimarc.cl/category/{category}?page={page_number}",
                        wait_until="domcontentloaded",
                        timeout=45_000,
                    )
                    payload = page.locator("script#__NEXT_DATA__").text_content(timeout=20_000)
                    products, total = parse_unimarc_next_data(payload or "", category)
                    if not products:
                        break
                    yield from products
                    page_number += 1
        finally:
            browser.close()


def crawl_jumbo(
    max_pages: int | None = None, *, probe: tuple[str, range] | None = None
) -> Iterator[Product]:
    # Jumbo renders paginated catalog state client-side. Later pages do not
    # consistently publish JSON-LD, so capture the same JSON catalog responses
    # used by the browser and fall back to rendered JSON-LD for page one.
    sync_playwright = _require_playwright()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(user_agent=USER_AGENT, locale="es-CL")
        captured_payloads: list[dict[str, Any]] = []

        def capture_catalog_response(response: Any) -> None:
            content_type = str(response.headers.get("content-type") or "").casefold()
            if "json" not in content_type:
                return
            try:
                body = response.json()
            except Exception:
                return
            captured_payloads.extend(jumbo_payload_candidates(body))

        def current_catalog_page(category: str) -> tuple[list[Product], int]:
            html_products, html_total = parse_jumbo_html(page.content(), category)
            best_products = html_products
            best_total = html_total
            for payload in captured_payloads:
                payload_products, payload_total = parse_jumbo_payload(payload, category)
                if len(payload_products) > len(best_products):
                    best_products = payload_products
                best_total = max(best_total, payload_total)

            page_hrefs = page.locator('a[href*="page="]').evaluate_all(
                "(nodes) => nodes.map((node) => node.getAttribute('href') || '')"
            )
            rendered_page_count = jumbo_page_count_from_links(page_hrefs)
            if best_products and rendered_page_count > 1:
                best_total = max(
                    best_total,
                    len(best_products) * rendered_page_count,
                )
            return best_products, best_total

        def load_catalog_url(url: str, category: str) -> tuple[list[Product], int]:
            captured_payloads.clear()
            _playwright_goto_with_retry(page, url)
            return current_catalog_page(category)

        def load_catalog_page(
            page_number: int,
            category: str,
            seen_signatures: set[tuple[str, ...]] | None = None,
            page_size: int | None = None,
        ) -> tuple[list[Product], int]:
            # Navigation can finish before Jumbo's client-side catalog response.
            # Retry empty, repeated, or short content before treating it as final.
            products: list[Product] = []
            total = 0
            best_products: list[Product] = []
            best_total = 0
            for attempt in range(3):
                products, total = load_catalog_url(
                    jumbo_category_page_url(category, page_number), category
                )
                signature = tuple(product_key(product) for product in products)
                # Read late PLP responses before navigation clears the captured payloads.
                if not products or (seen_signatures and signature in seen_signatures) or (
                    page_size and len(products) < page_size
                ):
                    page.wait_for_timeout(1_500 * (attempt + 1))
                    later, later_total = current_catalog_page(category)
                    later_signature = tuple(product_key(product) for product in later)
                    if later and not (seen_signatures and later_signature in seen_signatures) and (
                        len(later) >= len(products) or (seen_signatures and signature in seen_signatures)
                    ):
                        products, total, signature = later, later_total, later_signature
                if products and (seen_signatures is None or signature not in seen_signatures):
                    if len(products) > len(best_products):
                        best_products, best_total = products, total
                    if page_size is None or len(products) >= page_size:
                        return products, total
            return (best_products, best_total) if best_products else (products, total)

        def recover_catalog_page(
            page_number: int,
            category: str,
            seen_signatures: set[tuple[str, ...]],
            page_size: int,
            delays_ms: tuple[int, ...] = JUMBO_GAP_RETRY_DELAYS_MS,
        ) -> list[Product]:
            """Reintenta con backoff una pagina intermedia que fallo en un hueco.

            Se usa solo cuando ya se sabe que el catalogo sigue despues de esa
            pagina. Pasa por about:blank para descartar el estado del cliente
            (una pagina repetida es el render anterior que quedo pegado).
            """
            for delay_ms in delays_ms:
                try:
                    page.goto("about:blank")
                except Exception:  # noqa: BLE001 - solo limpia estado; el reintento decide.
                    pass
                page.wait_for_timeout(delay_ms)
                try:
                    products, _ = load_catalog_page(
                        page_number, category, seen_signatures, page_size
                    )
                except RuntimeError:
                    continue
                signature = tuple(product_key(product) for product in products)
                if products and signature not in seen_signatures:
                    return products
            return []

        page.on("response", capture_catalog_response)
        coverage_warnings: list[str] = []
        yielded = 0
        # Huecos que no se recuperaron en el momento: se reintentan al final.
        deferred_gaps: list[tuple[str, int, int, int]] = []
        category_seen_pages: dict[str, set[tuple[str, ...]]] = {}
        category_counts: dict[str, int] = {}
        category_totals: dict[str, int] = {}
        try:
            # Diagnóstico de páginas interiores sin pasar por la ingesta ni conciliar stock.
            if probe is not None:
                category, pages = probe
                keys: set[str] = set()
                signatures: set[tuple[str, ...]] = set()
                for number in pages:
                    products, _ = load_catalog_page(number, category, signatures)
                    if not products:
                        unavailable = jumbo_unavailable_page(page.content(), number, last=number == pages[-1])
                        if unavailable and unavailable.isdisjoint(keys):
                            keys.update(unavailable)
                            print(f"[jumbo] {category} página {number}: {len(unavailable)} agotados verificados")
                            continue
                    signature = tuple(product_key(product) for product in products)
                    new_keys = set(signature) - keys
                    print(f"[jumbo] {category} página {number}: {len(new_keys)} productos nuevos")
                    if not new_keys:
                        raise CatalogCoverageWarning(f"{category}: empty or repeated page {number}")
                    signatures.add(signature)
                    keys.update(new_keys)
                    keys.update(p.product_url for p in products if p.product_url)
                    yield from products
                return
            for category in JUMBO_CATEGORIES:
                try:
                    first_products, total = load_catalog_page(1, category)
                except RuntimeError as error:
                    coverage_warnings.append(str(error))
                    continue
                if not first_products:
                    coverage_warnings.append(
                        f"{category}: published no usable products after retries"
                    )
                    continue
                yield from first_products
                yielded += len(first_products)

                hrefs = page.locator('a[href*="page="]').evaluate_all(
                    "(nodes) => nodes.map((node) => node.getAttribute('href') || '')"
                )
                pager_last = jumbo_page_count_from_links(hrefs)
                page_size = max(len(first_products), 1)
                advertised_pages = math.ceil(total / page_size) if total else 1
                final_page, probes_until_repeat = jumbo_final_page(
                    max_pages,
                    pager_last,
                    advertised_pages,
                )
                published_page_count = pager_last if pager_last > 1 else advertised_pages

                first_signature = tuple(product_key(product) for product in first_products)
                seen_pages = {first_signature}
                category_product_count = len(first_products)
                repeated_page = False
                first_empty_page: int | None = None
                unavailable_pages: set[int] = set()
                listed_urls = {p.product_url for p in first_products if p.product_url}
                for page_number in range(2, final_page + 1):
                    try:
                        products, _ = load_catalog_page(
                            page_number, category, seen_pages, page_size
                        )
                    except RuntimeError as error:
                        coverage_warnings.append(
                            f"{category}: page {page_number} failed ({error})"
                        )
                        break
                    signature = tuple(product_key(product) for product in products)
                    if not products:
                        unavailable = jumbo_unavailable_page(page.content(), page_number)
                        if unavailable and unavailable.isdisjoint(listed_urls):
                            listed_urls.update(unavailable)
                            unavailable_pages.add(page_number)
                            print(f"[jumbo] {category} página {page_number}: {len(unavailable)} agotados verificados", file=sys.stderr)
                            continue
                        if probes_until_repeat:
                            coverage_warnings.append(
                                f"{category}: page {page_number} was empty without a published last page"
                            )
                            break
                        if first_empty_page is None:
                            first_empty_page = page_number
                        continue
                    if signature in seen_pages:
                        if probes_until_repeat:
                            repeated_page = True
                            break
                        # Antes de la ultima pagina publicada, una repeticion es
                        # casi siempre el render anterior pegado: reintentar.
                        recovered = recover_catalog_page(
                            page_number, category, seen_pages, page_size
                        )
                        if not recovered:
                            coverage_warnings.append(
                                f"{category}: repeated page {page_number} before "
                                f"published page {published_page_count}"
                            )
                            break
                        products = recovered
                        signature = tuple(product_key(product) for product in products)
                    seen_pages.add(signature)
                    listed_urls.update(p.product_url for p in products if p.product_url)
                    if first_empty_page is not None:
                        # Hueco confirmado: el catalogo sigue en esta pagina.
                        # Recuperar las paginas vacias en vez de saltarlas,
                        # porque saltarlas obliga a omitir la reconciliacion
                        # de stock y deja la corrida en rojo.
                        for gap_page in range(first_empty_page, page_number):
                            if gap_page in unavailable_pages:
                                continue
                            gap_products = recover_catalog_page(
                                gap_page, category, seen_pages, page_size
                            )
                            if not gap_products:
                                deferred_gaps.append(
                                    (category, gap_page, page_number, page_size)
                                )
                                continue
                            seen_pages.add(
                                tuple(product_key(product) for product in gap_products)
                            )
                            category_product_count += len(gap_products)
                            yielded += len(gap_products)
                            yield from gap_products
                        first_empty_page = None
                    category_product_count += len(products)
                    yielded += len(products)
                    yield from products

                category_seen_pages[category] = seen_pages
                category_counts[category] = category_product_count
                category_totals[category] = total

                if (
                    probes_until_repeat
                    and max_pages is None
                    and not repeated_page
                    and category_product_count > 0
                ):
                    coverage_warnings.append(
                        f"{category}: exceeded the 200-page safety limit"
                    )
            for category, gap_page, next_page, gap_page_size in deferred_gaps:
                seen_pages = category_seen_pages[category]
                gap_products = recover_catalog_page(
                    gap_page,
                    category,
                    seen_pages,
                    gap_page_size,
                    JUMBO_DEFERRED_GAP_DELAYS_MS,
                )
                if not gap_products:
                    coverage_warnings.append(
                        f"{category}: empty page {gap_page} before page "
                        f"{next_page} returned products"
                    )
                    continue
                seen_pages.add(tuple(product_key(product) for product in gap_products))
                category_counts[category] += len(gap_products)
                yielded += len(gap_products)
                yield from gap_products

            if max_pages is None:
                for category, category_product_count in category_counts.items():
                    total = category_totals[category]
                    if not jumbo_category_coverage_sufficient(category_product_count, total):
                        coverage_warnings.append(
                            f"{category}: only {category_product_count} of {total} advertised products were visible"
                        )

            if yielded == 0:
                detail = "; ".join(coverage_warnings) or "all categories empty"
                raise RuntimeError(f"Jumbo returned no usable products ({detail})")
            if coverage_warnings:
                raise CatalogCoverageWarning("; ".join(coverage_warnings))
        finally:
            browser.close()


def with_lider_promotion(
    product: Product,
    promotions: Mapping[str, VolumePromo | None],
) -> Product:
    """Aplica la promoción cosechada si el sku se vio en /browse/.

    Un sku no visto queda con promo_checked=False: la ingesta conserva lo que
    hubiera en Supabase en vez de borrar una promoción que no se pudo revisar.
    """
    if not product.sku or product.sku not in promotions:
        return product
    promo = promotions[product.sku]
    if promo is not None and promo.total_price >= promo.min_qty * product.price:
        promo = None
    return replace(
        product,
        promo_min_qty=promo.min_qty if promo else None,
        promo_total_price=promo.total_price if promo else None,
        promo_label=promo.label if promo else None,
        promo_group=promo.group if promo else None,
        promo_checked=True,
    )


# The first pages of these branches had 80–98% missing SKUs in the December
# audit. Only promote links returned by the live parent, never invent URLs.
LIDER_PET_PRIORITY = (
    "92129034_73368248_10578043",  # Camas
    "92129034_73368248_97794972",  # Jaulas y transportadores
    "92129034_73368248_65734528",  # Casas
    "92129034_70005573_36354259",  # Rascadores
    "92129034_70005573_2648803",   # Ropa gatos
)
LIDER_PETS = LIDER_BROWSE_BASE + "/browse/mascotas/92129034"
LIDER_PET_ACCESSORIES = LIDER_BROWSE_BASE + "/browse/mascotas/accesorios-mascotas/92129034_73368248"


def lider_branch_url(root: str, url: str) -> bool:
    """Only browse paths under this department, including restored queue entries."""
    prefix, department = root.rsplit("/", 1)
    return bool(re.fullmatch(re.escape(prefix) + r"/[a-z0-9-]+/" + re.escape(department)
                             + r"(?:_[1-9]\d*){1,4}", url))


def lider_subcategories(content: str, root: str, parent: str) -> list[str]:
    """Use the department filter already present on the first results page."""
    match = LIDER_NEXT_DATA_RE.search(content)
    if not match:
        return []
    parent_id = parent.rsplit("/", 1)[1]
    children: dict[str, str] = {}
    try:
        data = json.loads(match.group(1))["props"]["pageProps"]["initialData"]
        for module in data["contentLayout"]["modules"]:
            for facet in (module.get("configs") or {}).get("allSortAndFilterFacets") or []:
                if facet.get("type") != "cat_id":
                    continue
                for value in facet.get("values") or []:
                    child_id = str(value.get("id") or "")
                    path = str(value.get("baseSeoURL") or "")
                    url = LIDER_BROWSE_BASE + path
                    if (re.fullmatch(re.escape(parent_id) + r"_[1-9]\d*", child_id)
                            and path.endswith("/" + child_id) and lider_branch_url(root, url)):
                        children.setdefault(child_id, url)
    except (ValueError, KeyError, TypeError, AttributeError):
        return []
    return list(children.values())


def lider_category_matches(result: Mapping[str, Any], branch: str) -> bool:
    """Accept a short leaf ID only with independent evidence of its ancestry."""
    expected = branch.rsplit("/", 1)[1]
    actual = str((result.get("catInfo") or {}).get("catId") or "")
    properties = (result.get("paginationV2") or {}).get("pageProperties") or {}
    paged = str(properties.get("cat_id") or "")
    crumbs = result.get("breadCrumb") or []
    last = str(crumbs[-1].get("id") or "") if crumbs and isinstance(crumbs[-1], dict) else ""
    parts = expected.split("_")
    # Lider can expand a path with a hidden intermediate level. Accept that
    # only if both the requested ancestry and the final leaf are preserved.
    def compatible(value: str) -> bool:
        if value in ("", expected, parts[-1]):
            return True
        return len(parts) > 1 and bool(re.fullmatch(
            re.escape("_".join(parts[:-1])) + r"(?:_[1-9]\d*)+_" + re.escape(parts[-1]), value
        ))

    if not all(compatible(v) for v in (actual, paged, last)):
        return False
    if expected in (actual, paged, last) or ("_" in actual and actual in (paged, last)):
        return True
    if "_" not in expected:
        return not (actual or paged or last)
    return [str(c.get("id")) for c in crumbs if isinstance(c, dict)] == parts


def lider_next_roots(state_path: Path | None, per_run: int | None, *,
                     read: Callable[[str], str] | None = None) -> list[str]:
    """Conservar la cola entre ejecuciones aunque falten categorías en una búsqueda."""
    now = int(time.time())
    state = {}
    if state_path and state_path.exists():
        state = json.loads(state_path.read_text(encoding="utf8"))
    roots = {
        url: entry for url, entry in state.items()
        if re.fullmatch(r"https://super\.lider\.cl/browse/[a-z0-9-]+/[1-9]\d*", url)
        and entry["seen"] > now - 7 * 86400
    }
    if per_run and roots and all(entry.get("retry_after", 0) > now for entry in roots.values()):
        raise CatalogCoverageWarning("Lider rotation paused: all departments are cooling down")
    if not roots or max(entry["seen"] for entry in roots.values()) <= now - 86400:
        page = (read or fetch_text)(LIDER_TAXONOMY_URL)
        discovered = lider_department_browse_urls(page) or discover_lider_departments(page, read=read)
        for url in discovered:
            roots.setdefault(url, {"attempt": 0})["seen"] = now
        if not roots:
            raise RuntimeError("Lider taxonomy did not list supermarket departments (" + describe_lider_taxonomy_page(page) + ")")
    if not per_run:
        return list(roots)
    if not state_path:
        return lider_rotation_slice(list(roots), per_run)
    # Una continuación normal tiene prioridad. Tras un rechazo o varios
    # turnos seguidos, volver al orden de la cola para no bloquear otras áreas.
    ready = [url for url in roots if roots[url].get("retry_after", 0) <= now]
    chosen = sorted(ready, key=lambda url: (
        not roots[url].get("continue_once"),
        not ("/mascotas/" in url and not roots[url].get("recovery_attempted")),
        roots[url]["attempt"], url
    ))[:per_run]
    for url in chosen:
        roots[url]["attempt"] = now
        if "/mascotas/" in url:
            roots[url]["recovery_attempted"] = True
    state_path.write_text(json.dumps(roots), encoding="utf8")
    print(f"[lider] turno de {len(roots)} departamentos: {chosen}", file=sys.stderr)
    return chosen


def crawl_lider_window(root: str, state_path: Path, delay: float, limit: int) -> Iterator[Product]:
    """El workflow promueve .next sólo después de persistir todo el lote."""
    state = json.loads(state_path.read_text(encoding="utf8"))
    entry = state[root]
    priority = entry.pop("continue_once", False)
    cursor = entry.pop("cursor", {})
    # Caduca tras 72 horas de inactividad. Una categoría grande puede necesitar
    # más de tres días de turnos intercalados para recorrer todas sus ramas.
    started = int(time.time())
    if started - cursor.get("updated", cursor.get("start", 0)) > 72 * 3600:
        cursor = {}
    advertised = cursor.get("total", 0)
    observed = set(cursor.get("skus", []))
    previous_count = len(observed)
    # Old queues have a single department cursor. Keep it until it finishes.
    tasks = cursor.get("tasks") or [{
        "url": root, "page": cursor.get("page", 1), "sort": cursor.get("sort", 0),
        "last": cursor.get("last", LIDER_BROWSE_PAGE_CAP),
    }]
    if any(t["url"] != root and not lider_branch_url(root, t["url"]) for t in tasks):
        raise RuntimeError("Invalid Lider subcategory in rotation queue")
    emitted: set[str] = set()
    signatures: set[tuple[str, int, tuple[str, ...]]] = set()
    refs: dict[str, dict[str, str]] = {}
    refs_file = os.getenv("LIDER_CART_REFS")
    reason = "continuation"
    deferred: list[dict[str, Any]] = []
    for index in range(min(23, max(1, limit))):
        if index:
            time.sleep(max(7.0, delay))
        task = tasks[0]
        branch = task["url"]
        sort_index = task.get("sort", 0)
        number = task.get("page", 1)
        last = task.get("last", LIDER_BROWSE_PAGE_CAP)
        sort = LIDER_BROWSE_SORTS[sort_index]
        try:
            content = fetch_text(f"{branch}?sort={sort}&page={number}")
        except RuntimeError as exc:
            reason = f"interrupted {sort} page {number}: {exc}"
            if lider_rejected(exc):
                # Back off across scheduled runs even when nothing was saved.
                # Only update the cooldown, never promote unconfirmed pages.
                committed = json.loads(state_path.read_text(encoding="utf8"))
                failures = min(4, committed[root].get("rejections", 0) + 1)
                until = int(time.time()) + min(24, 2 ** (failures + 1)) * 3600
                for target in (committed[root], entry):
                    target.update(rejections=failures, retry_after=until, continue_once=False)
                state_path.write_text(json.dumps(committed), encoding="utf8")
                print(f"[lider] {branch} page={number} {exc} retry_after={until}", file=sys.stderr)
            break
        result = _lider_search_result(content)
        if not lider_category_matches(result, branch):
            print(f"[lider] unexpected category {branch} {sort} page {number}, "
                  f"received={(result.get('catInfo') or {}).get('catId')}", file=sys.stderr)
            if len(tasks) > 1:
                deferred.append(tasks.pop(0))
                continue
            reason = f"interrupted {sort} page {number}: unexpected category {branch}"
            break
        products, maximum, total = parse_lider_browse_products(content, cart_refs=refs)
        if not products:
            reason = f"interrupted {sort} page {number}: empty {branch}"
            break
        if os.getenv("LIDER_SAMPLE_QUEUE") and not os.getenv("LIDER_ROTATION_STATE"):
            available = sorted({p.sku for p in products if p.in_stock and p.sku and p.sku.isdigit()})
            print(f"[lider] sample codes {branch} {','.join(available)}", file=sys.stderr)
        signature = (branch, sort_index, tuple(sorted(product.sku or "" for product in products)))
        if signature in signatures:
            reason = f"interrupted {sort} page {number}: repeated {branch}"
            break
        signatures.add(signature)
        if maximum:
            last = min(maximum, LIDER_BROWSE_PAGE_CAP)
        if branch == root:
            advertised = max(advertised, total)
        # The same SKU can appear in the parent and several siblings.
        branch_seen = observed if branch == root else set(task.get("skus", []))
        branch_total = advertised if branch == root else max(total, task.get("total", 0))
        promos = parse_lider_browse_promotions(content)
        for product in products:
            sku = product.sku or ""
            observed.add(sku)
            branch_seen.add(sku)
            if sku not in emitted:
                emitted.add(sku)
                yield with_lider_promotion(product, promos)
        tasks.pop(0)
        # Split only when even two disjoint price orders cannot cover 90%.
        # Every child shares the original request budget, including deeper levels.
        capacity = last * max(len(products), parse_price(result.get("gridItemsCount")))
        if (number == 1 and sort_index == 0 and maximum
                and branch_total * LIDER_DEPARTMENT_MIN_COVERAGE > 2 * capacity):
            children = lider_subcategories(content, root, branch)
            if children:
                print(f"[lider] {branch}: {len(children)} subcategorías", file=sys.stderr)
                # Only the first page moves forward. Page two goes to the
                # back of the same queue, keeping all siblings in rotation.
                urls = {child.rsplit("/", 1)[1]: child for child in children}
                tasks[:0] = [{"url": urls.pop(key)} for key in LIDER_PET_PRIORITY if key in urls]
                # Newly discovered siblings precede repeat pages of earlier
                # branches, so a short turn still reaches more distinct leaves.
                next_page = next((i for i, t in enumerate(tasks)
                                  if t.get("page", 1) > 1 or t.get("sort", 0)), len(tasks))
                tasks[next_page:next_page] = [{"url": child} for child in urls.values()]
                continue
        number += 1
        if number > last or (branch_total and len(branch_seen) >= branch_total):
            if sort_index == 0 and (not branch_total or len(branch_seen) < branch_total):
                sort_index, number, last = 1, 1, LIDER_BROWSE_PAGE_CAP
            elif not tasks and deferred:
                break
            elif not tasks:
                enough = advertised and len(observed) >= advertised * LIDER_DEPARTMENT_MIN_COVERAGE
                reason = "covered" if enough else "incomplete"
                break
            else:
                continue
        task.update(sort=sort_index, page=number, last=last)
        if branch != root:
            task.update(total=branch_total, skus=sorted(branch_seen))
        tasks.append(task)
    tasks.extend(deferred)
    if emitted and not reason.startswith("interrupted"):
        entry.pop("retry_after", None)
        entry.pop("rejections", None)
    if refs_file and refs:
        Path(refs_file).write_text(json.dumps(refs), encoding="utf8")
    if reason == "continuation" or reason.startswith("interrupted"):
        entry["cursor"] = {"tasks": tasks, "page": tasks[0].get("page", 1), "total": advertised,
                           "start": cursor.get("start", started), "updated": started, "skus": sorted(observed)}
        entry["continue_once"] = reason == "continuation" and not priority and bool(emitted)
    Path(str(state_path) + ".next").write_text(json.dumps(state), encoding="utf8")
    raise CatalogCoverageWarning(
        f"Lider rotation: {root} {reason} ({len(observed)}/{advertised})"
        f" | pages={index + 1} new_skus={len(observed) - previous_count} pending={len(tasks)} deferred={len(deferred)}"
    )


def crawl_lider(max_pages: int | None = None) -> Iterator[Product]:
    """Catálogo de Lider desde los departamentos del supermercado (/browse/...).

    El app tiene anti-bot (HTTP 412): se avanza en secuencia y con pausa. Cada
    departamento se recorre por precio ascendente y, si no alcanzó, descendente,
    porque Lider corta la paginación en 23 páginas. Un departamento que falla o
    queda corto no detiene a los demás: se reporta al final como cobertura
    incompleta, y la ingesta guarda lo leído sin conciliar stock.
    """
    per_run, page_delay = lider_rotation_settings()
    state_file = os.getenv("LIDER_ROTATION_STATE")
    sample = os.getenv("LIDER_SAMPLE_QUEUE") if max_pages and not per_run else None
    budget = os.getenv("LIDER_WINDOW_PAGES")
    if budget and per_run == 1 and state_file and max_pages is None:
        allowance = min(23, max(1, int(budget)))
        remaining = allowance
        pause = max(7.0, page_delay)

        def read_taxonomy(url: str) -> str:
            nonlocal remaining
            if remaining <= 1:
                raise ValueError("Lider rotation paused: taxonomy budget exhausted")
            if remaining < allowance:
                time.sleep(pause)
            remaining -= 1
            return fetch_text(url)

        roots = lider_next_roots(Path(state_file), per_run, read=read_taxonomy)
        if remaining < allowance:
            time.sleep(pause)
        yield from crawl_lider_window(roots[0], Path(state_file), pause, remaining)
        return
    if sample:
        # Use the two existing smoke requests for a real split. No discovery
        # searches and no writes to the scheduled queue or to the catalog.
        cached = json.loads(Path(sample).read_text(encoding="utf8")) if Path(sample).exists() else {}
        pets = LIDER_PETS
        if pets in cached or not cached:
            if cached.get(pets, {}).get("retry_after", 0) > time.time():
                raise CatalogCoverageWarning("Lider sample paused: Mascotas cooldown")
            with TemporaryDirectory() as directory:
                scratch = Path(directory) / "sample.json"
                # Exercise the actual parent -> leaf transition within two reads.
                cursor = {"start": int(time.time()), "tasks": [{"url": LIDER_PET_ACCESSORIES}]}
                scratch.write_text(json.dumps({pets: {"cursor": cursor}}), encoding="utf8")
                try:
                    yield from crawl_lider_window(pets, scratch, page_delay, min(2, max_pages or 1))
                except CatalogCoverageWarning as warning:
                    if not str(warning).startswith((f"Lider rotation: {pets} continuation (",
                                                    f"Lider rotation: {pets} covered (")):
                        raise
                    print(f"[lider] sample {warning}", file=sys.stderr)
            return
        roots = [url for url, entry in cached.items()
                 if re.fullmatch(r"https://super\.lider\.cl/browse/[a-z0-9-]+/[1-9]\d*", url)
                 and entry.get("retry_after", 0) <= time.time()][:1]
        if not roots:
            raise CatalogCoverageWarning("Lider sample: no eligible departments")
        print(f"[lider] muestra de un departamento: {roots}", file=sys.stderr)
    else:
        roots = lider_next_roots(Path(state_file) if state_file and per_run else None, per_run)
    refs_file = os.getenv("LIDER_CART_REFS")
    cart_refs: dict[str, dict[str, str]] = {}
    page_cap = min(LIDER_BROWSE_PAGE_CAP, max_pages or LIDER_BROWSE_PAGE_CAP)
    seen: set[str] = set()
    coverage_warnings: list[str] = []
    for root_url in roots:
        department = root_url.split("/browse/", 1)[-1]
        department_seen: set[str] = set()
        advertised = 0
        for sort in (LIDER_BROWSE_SORTS[:1] if sample else LIDER_BROWSE_SORTS):
            if advertised and len(department_seen) >= advertised:
                break
            signatures: set[tuple[str, ...]] = set()
            page_number = 1
            last_page = page_cap
            while page_number <= last_page:
                if page_number > 1 or sort != LIDER_BROWSE_SORTS[0]:
                    time.sleep(page_delay)
                try:
                    page_html = fetch_text(f"{root_url}?sort={sort}&page={page_number}")
                except RuntimeError as exc:
                    print(f"[lider] {department} {sort} página {page_number} falló ({exc})", file=sys.stderr)
                    if lider_rejected(exc) or "HTTP 404" in str(exc):
                        raise CatalogCoverageWarning(f"Lider {department}: {exc}") from exc
                    coverage_warnings.append(f"{department} {sort} page {page_number}: {exc}")
                    break
                products, max_page, aggregated = parse_lider_browse_products(page_html, cart_refs=cart_refs)
                if refs_file and cart_refs:
                    Path(refs_file).write_text(json.dumps(cart_refs), encoding="utf8")
                advertised = max(advertised, aggregated)
                if page_number == 1 and max_page:
                    last_page = min(max_page, page_cap)
                signature = tuple(product.sku or "" for product in products)
                if not products or signature in signatures:
                    break
                signatures.add(signature)
                promotions = parse_lider_browse_promotions(page_html)
                for product in products:
                    sku = product.sku or ""
                    department_seen.add(sku)
                    if sku in seen:
                        continue
                    seen.add(sku)
                    yield with_lider_promotion(product, promotions)
                page_number += 1
        if max_pages is None and advertised and len(department_seen) < advertised * LIDER_DEPARTMENT_MIN_COVERAGE:
            coverage_warnings.append(f"{department}: {len(department_seen)} of {advertised}")
    if sample and not seen:
        raise RuntimeError("Lider sample returned no products")
    if per_run:
        # Una parte del catálogo: se guarda lo leído y no se concilia stock
        # (los demás departamentos no se tocaron en esta corrida).
        print(f"[lider] rotación: {len(seen)} productos de {len(roots)} departamentos", file=sys.stderr)
        raise CatalogCoverageWarning(
            f"Lider rotation: {', '.join(roots)}"
            + (" (" + "; ".join(coverage_warnings) + ")" if coverage_warnings else "")
        )
    if max_pages is None and len(seen) < LIDER_MIN_CATALOG_SIZE:
        raise RuntimeError(f"Lider catalog too small ({len(seen)} products); likely blocked")
    print(f"[lider] catálogo: {len(seen)} productos de {len(roots)} departamentos", file=sys.stderr)
    if coverage_warnings:
        raise CatalogCoverageWarning("Lider listing incomplete: " + "; ".join(coverage_warnings))


def crawl_acuenta(max_pages: int | None = None) -> Iterator[Product]:
    try:
        home_html = fetch_text(ACUENTA_HOME_URL, headers=ACUENTA_HEADERS)
    except RuntimeError:
        home_html = ""
    categories = acuenta_categories_from_html(home_html)
    coverage_warnings: list[str] = []
    yielded = 0

    for category_name, slug in categories:
        base_url = f"https://www.acuenta.cl/ca/{slug}"
        try:
            first_html = fetch_text(base_url, headers=ACUENTA_HEADERS)
        except RuntimeError as error:
            coverage_warnings.append(f"{category_name}: {error}")
            continue
        first_products, page_count, total = parse_acuenta_category_page(
            first_html,
            category_name,
        )
        if not first_products:
            coverage_warnings.append(
                f"{category_name}: published no usable products "
                f"(advertised total {total})"
            )
            continue
        yield from first_products
        yielded += len(first_products)
        final_page = min(page_count, max_pages) if max_pages is not None else page_count
        urls = (
            f"{base_url}?currentPage={page_number}"
            for page_number in range(2, final_page + 1)
        )
        try:
            page_htmls = list(fetch_many(urls, workers=4, headers=ACUENTA_HEADERS))
        except RuntimeError as error:
            coverage_warnings.append(f"{category_name}: later pages failed ({error})")
            continue
        for page_html in page_htmls:
            products, _, _ = parse_acuenta_category_page(page_html, category_name)
            if not products:
                coverage_warnings.append(
                    f"{category_name}: returned an empty page before completion"
                )
                break
            yield from products
            yielded += len(products)

    if yielded == 0:
        detail = "; ".join(coverage_warnings) or "no grocery aisles returned products"
        raise RuntimeError(f"aCuenta returned no usable products ({detail})")
    if coverage_warnings:
        raise CatalogCoverageWarning("; ".join(coverage_warnings))


def crawl_irurzun(max_pages: int | None = None) -> Iterator[Product]:
    page_number = 1
    while max_pages is None or page_number <= max_pages:
        payload = fetch_text(f"{IRURZUN_PRODUCTS_URL}&page={page_number}")
        root = json.loads(payload)
        raw_products = root.get("products") or []
        if not raw_products:
            break
        yield from parse_irurzun_products(payload)
        page_number += 1

CRAWLERS: dict[str, Callable[[int | None], Iterator[Product]]] = {
    "tottus": crawl_tottus,
    "santaisabel": crawl_santa,
    "unimarc": crawl_unimarc,
    # El listado de Jumbo no trae EAN; se completa en lotes desde VTEX.
    "jumbo": lambda max_pages: with_jumbo_eans(crawl_jumbo(max_pages), fetch_text),
    "lider": crawl_lider,
    "acuenta": crawl_acuenta,
    "irurzun": crawl_irurzun,
}


def serialize_product(product: Product) -> dict[str, Any]:
    # Incluye `gtin` (Product lo deriva del ean); Supabase lo recalcula igual.
    return asdict(product)


def collect_catalog(store: str, max_pages: int | None = None) -> list[Product]:
    crawler = CRAWLERS[store]
    return list(unique_products(crawler(max_pages)))
