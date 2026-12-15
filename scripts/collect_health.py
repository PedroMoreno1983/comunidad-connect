"""Public plan sheets for review only. No database credentials."""
import argparse
import concurrent.futures
import datetime as dt
import hashlib
import io
import json
import re
import shutil
import subprocess
import time
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

SOURCES = {
    99: ('banmedica.cl', 'https://orientacion.banmedica.cl/visor-de-planes/'),
    67: ('colmena.cl', '/nuestros-planes-de-salud/'),
    107: ('consalud.cl', '/nuestros-planes'),
    78: ('cruzblanca.cl', '/planes-cruzblanca'),
    108: ('somosesencial.cl', '/planes-de-salud'),
    81: ('nuevamasvida.cl', '/planes-preferentes-multiprestador/planes-everest-plus/'),
    80: ('vidatres.cl', 'https://orientacion.vidatres.cl/visor-de-planes/'),
    63: ('isapredecodelco.cl', '/contrato-de-salud/'),
    76: ('isaprefundacion.cl', '/un-plan-ideal/planes-de-salud/'),
    94: ('isaprecruzdelnorte.cl', '/'),
}


def allowed(url, domain):
    return len(url) <= 450 and bool(re.fullmatch(
        r'https://(?:[a-zA-Z0-9-]+\.)*' + re.escape(domain) + r'/[a-zA-Z0-9_.%/~-]*', url))


class Links(HTMLParser):
    def __init__(self, url, domain):
        super().__init__()
        self.url, self.domain, self.links = url, domain, set()

    def handle_starttag(self, tag, attrs):
        if tag not in ('a', 'iframe', 'embed'):
            return
        try:
            target = urljoin(self.url, dict(attrs).get('href') or dict(attrs).get('src') or '').split('#')[0]
            if allowed(target, self.domain) and re.search(r'plan|ficha|cartilla|\.pdf$', target, re.I):
                self.links.add(target)
        except ValueError:
            pass


class Limited(Exception):
    pass


def fetch(url, domain, maximum=12_000_000):
    for _ in range(4):
        if not allowed(url, domain):
            break
        time.sleep(0.6)
        result = subprocess.run(['curl', '-q', '-s', '--max-time', '12', '--max-filesize', str(maximum),
                                 '-A', 'ConviveConnect-Fichas/1.0', '-w', '\n%{http_code}\n%{redirect_url}',
                                 url], capture_output=True)
        if result.returncode:
            break
        data, status, redirect = result.stdout.rsplit(b'\n', 2)
        if status == b'429':
            raise Limited()
        if status == b'200' and len(data) <= maximum:
            return url, data
        if not redirect:
            break
        url = redirect.decode('ascii', 'ignore')
    raise ValueError('unavailable')


def catalog(data, period):
    plans = {code: {} for code in SOURCES}
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entry = archive.getinfo('Planes_de_Salud_' + period + '.txt')
        if entry.file_size > 160_000_000:
            raise ValueError('oversized catalog')
        with archive.open(entry) as rows:
            for line in rows:
                c = line.decode('latin1').split('|')
                if len(c) < 33 or c[0].strip() != period or c[10] != 'Individual' or c[8] != 'Si Comer.':
                    continue
                insurer = int(c[1])
                if insurer not in plans:
                    raise RuntimeError('Revisar nueva isapre ' + str(insurer))
                mode = c[11].lower()
                plans[insurer][c[2].strip()] = ('preferente' if 'preferente' in mode else
                                              'cerrado' if 'cerrado' in mode else 'libre_eleccion')
    if not any(plans.values()):
        raise ValueError('empty catalog')
    return plans


def latest():
    month = dt.date.today().replace(day=1)
    for _ in range(6):
        month = (month - dt.timedelta(days=1)).replace(day=1)
        period = month.strftime('%Y%m')
        url = f'https://datos.superdesalud.gob.cl/archivos/Planes%20de%20Salud/{month.year}/Planes_de_Salud_{period}.zip'
        try:
            _, data = fetch(url, 'datos.superdesalud.gob.cl', 50_000_000)
            return period, catalog(data, period)
        except (ValueError, zipfile.BadZipFile, KeyError):
            continue
    raise RuntimeError('Sin catálogo oficial legible')


def pages(data):
    if not data.startswith(b'%PDF-'):
        raise ValueError('not pdf')
    if shutil.which('pdftotext'):
        result = subprocess.run(['pdftotext', '-f', '1', '-l', '35', '-layout', '-', '-'],
                                input=data, capture_output=True, check=True, timeout=15)
        return result.stdout.decode('utf8', 'replace').split('\f')
    import fitz
    with fitz.open(stream=data, filetype='pdf') as pdf:
        return [pdf[i].get_text() for i in range(min(35, len(pdf)))]


def identify(texts, plans):
    text = '\n'.join(texts).upper()
    matches = [code for code in plans if re.search(r'(?<![\w-])' + re.escape(code.upper()) + r'(?![\w-])', text)]
    if len(matches) != 1:
        return None
    return matches[0]


def collect(insurer, plans, args):
    domain, seed = SOURCES[insurer]
    home = 'https://www.' + domain + '/'
    queue, seen, urls = [urljoin(home, seed), home], set(), set()
    docs = []
    report = dict(isapreCode=insurer, domain=domain, plans=len(plans), pages=0, failures=0,
                  links=0, attempts=0, unmatched=0, documents=docs, limited=False)
    try:
        while queue and len(seen) < 8:
            url = queue.pop(0)
            if url in seen:
                continue
            seen.add(url)
            try:
                final, data = fetch(url, domain, 3_000_000)
                parser = Links(final, domain)
                parser.feed(data.decode('utf8', 'ignore'))
                report['pages'] += 1
                for link in sorted(parser.links):
                    if link.lower().endswith('.pdf'):
                        urls.add(link)
                    elif link not in seen:
                        queue.append(link)
            except ValueError:
                report['failures'] += 1
        if insurer == 107:
            urls.update('https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/' + code + '-FULL.pdf'
                        for code in plans if re.fullmatch('[A-Za-z0-9-]+', code))
        report['links'] = len(urls)
        if not plans or not urls:
            return report
        ordered = sorted(urls, key=lambda url: (not bool(re.search('plan|ficha|full', url, re.I)), url))
        start = (args.batch * args.limit) % len(ordered)
        for url in (ordered[start:] + ordered[:start])[:args.limit]:
            report['attempts'] += 1
            try:
                final, data = fetch(url, domain)
                texts = pages(data)
            except (ValueError, RuntimeError, subprocess.SubprocessError):
                report['failures'] += 1
                continue
            code = identify(texts, plans)
            if not code or (insurer == 107 and url.endswith('-FULL.pdf') and
                            not url.endswith('/' + code + '-FULL.pdf')):
                report['unmatched'] += 1
                continue
            digest = hashlib.sha256(data).hexdigest()
            filename = digest + '.pdf'
            if args.local:
                (args.out / filename).write_bytes(data)
            docs.append(dict(isapreCode=insurer, planCode=code, careMode=plans[code], sourceUrl=final,
                             file=filename, sha256=digest, exactSiteReviewed=False, sites=[],
                             candidatePages=[n for n, text in enumerate(texts, 1)
                                             if '%' in text and re.search(r'cl[ií]nica|hospital|redsalud', text, re.I)]))
    except Limited:
        report['limited'] = True
    return report


def reviewed_hashes():
    path = Path(__file__).resolve().parents[1] / 'src/lib/health/clinicEvidence/commercial.ts'
    text = path.read_text(encoding='utf8')
    records = re.findall(r"\.\.\.sheet\((\d+), '([A-Z0-9]+)', '[^']+', '([a-f0-9]{64})'", text)
    if not records or len(records) != text.count('...sheet('):
        raise ValueError('Revisar el formato del índice de fichas comerciales')
    return {(int(company), code): digest for company, code, digest in records}


def next_batch(codes, insurer, known, batch, limit):
    pending = [code for code in codes if (insurer, code) not in known]
    reviewed = [code for code in codes if (insurer, code) in known]
    size = min(8, limit)
    start = batch * size % max(1, len(pending))
    result = (pending[start:] + pending[:start])[:size]
    if reviewed and limit > len(result):
        result.append(reviewed[batch % len(reviewed)])
    return result


def external_candidates(plans, args):
    """Secondary source, never merged into the primary queue."""
    domain = 'cotizadorsalud.cl'
    known = reviewed_hashes()
    result = dict(documents=[], attempts=0, failures=0, limited=False, indexed={}, unchanged=0, changed=0)
    try:
        _, sitemap = fetch('https://' + domain + '/sitemap.xml', domain, 3_000_000)
        listed = {code.upper() for code in re.findall(
            r'<loc>https://cotizadorsalud\.cl/planes/([a-zA-Z0-9]{4,30})/</loc>',
            sitemap.decode('utf8', 'replace'))}
        for insurer in (67, 78, 80, 81, 99, 108):
            codes = sorted(code for code, mode in plans[insurer].items() if mode == 'preferente' and code in listed)
            result['indexed'][insurer] = len(codes)
            if not codes:
                continue
            for code in next_batch(codes, insurer, known, args.batch, args.limit):
                result['attempts'] += 1
                url = 'https://' + domain + '/pdf/' + code + '.pdf'
                try:
                    final, data = fetch(url, domain)
                    texts = pages(data)
                    if final != url or not texts or identify(texts[:1], plans[insurer]) != code:
                        raise ValueError('unmatched')
                except (ValueError, RuntimeError, subprocess.SubprocessError):
                    result['failures'] += 1
                    continue
                digest = hashlib.sha256(data).hexdigest()
                previous = known.get((insurer, code))
                if previous == digest:
                    result['unchanged'] += 1
                    continue
                if previous:
                    result['changed'] += 1
                    print('::warning::Cambio de documento para revisión', insurer, code)
                if args.local:
                    (args.out / (digest + '.pdf')).write_bytes(data)
                result['documents'].append(dict(isapreCode=insurer, planCode=code, sourceUrl=url,
                                                externalCopy=True, exactSiteReviewed=False, sha256=digest,
                                                status='changed' if previous else 'new', previousSha256=previous))
    except Limited:
        result['limited'] = True
    except ValueError:
        result['failures'] += 1
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--local', action='store_true', help='Guardar copias fuera del repositorio')
    parser.add_argument('--limit', type=int, default=40)
    parser.add_argument('--batch', type=int, default=int(time.time() // 604800))
    parser.add_argument('--zip', type=Path)
    parser.add_argument('--period')
    args = parser.parse_args()
    if not 1 <= args.limit <= 100 or (args.zip and not re.fullmatch(r'\d{6}', args.period or '')):
        parser.error('Verifica límite o período')
    period, plans = (args.period, catalog(args.zip.read_bytes(), args.period)) if args.zip else latest()
    args.out.mkdir(parents=True, exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        reports = list(pool.map(lambda code: collect(code, plans[code], args), SOURCES))
    for row in reports:
        if not row['documents'] and row['plans']:
            print('::warning::Sin fichas identificadas en ' + row['domain'])
        print(row['domain'], 'planes', row['plans'], 'páginas', row['pages'], 'enlaces', row['links'],
              'intentos', row['attempts'], 'candidatas', len(row['documents']), 'fallos', row['failures'],
              'limitado', row['limited'])
    copies = external_candidates(plans, args)
    print('Copias externas para revisión', len(copies['documents']), 'intentos', copies['attempts'])
    print('Sin cambios', copies['unchanged'], 'modificadas', copies['changed'])
    if copies['limited'] or not (copies['documents'] or copies['unchanged']):
        print('::warning::Revisar disponibilidad de copias externas')
    (args.out / 'report.json').write_text(json.dumps(dict(catalogPeriod=period, batch=args.batch,
                                                          insurers=reports, externalCopies=copies), indent=2), encoding='utf8')
    if not any(row['documents'] for row in reports):
        raise SystemExit('Sin fichas identificadas. Revisar fuentes y extracción.')


if __name__ == '__main__':
    main()
