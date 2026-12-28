import 'server-only';
import { createHash } from 'node:crypto';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { todayInChile } from '@/lib/finance/chileDates';
import { extractPdfText } from './pdfText';

type Bill = { month: string; label: string; amount: number | string; provider: string | null;
    notes: string | null; document_url: string; document_sha256: string | null };
type Minute = { day: string; content: string; signed: boolean };
const money = (n: number) => '$' + n.toLocaleString('es-CL');
const clean = (s: string) => s.replace(/[^\p{L}\p{N} ,.:¿?¡!%$()-]/gu, ' ').trim().slice(0, 420);
const folioPattern = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/i;
const tokens = (s: string) => new Set(s.toUpperCase().match(/[A-Z0-9]+(?:-[A-Z0-9]+)*/g) || []);

function billNumber(notes: string | null) {
    const value = (notes || '').split('·').at(-1)?.trim().replace(/^(?:factura|folio)\s*(?:n[º°])?\s*/i, '') || '';
    return value.length <= 48 && folioPattern.test(value) && /\d/.test(value) && !/^\d{4}-\d\d-\d\d$/.test(value)
        ? value.toUpperCase() : '';
}

export async function inspect(c: string, bill: Bill) {
    const path = bill.document_url;
    if (!path.startsWith(c + '/') || !/^[\w-]+\/[\w-]+\.pdf$/i.test(path)) return null;
    try {
        const { data, error } = await getSupabaseAdmin().storage.from('finance-documents').download(path);
        if (error || !data || data.size > 10 * 1024 * 1024) return null;
        const bytes = new Uint8Array(await data.arrayBuffer());
        if (bill.document_sha256 && createHash('sha256').update(bytes).digest('hex') !== bill.document_sha256) return null;
        const { text } = await extractPdfText(bytes);
        const folio = billNumber(bill.notes) || text.match(/\b(?:folio|factura)\s*(?:n[º°o.]*)?\s*[:#]?\s*([a-z0-9-]*\d[a-z0-9-]*)\b/i)?.[1]?.toUpperCase();
        if (!folio || !folioPattern.test(folio) || !tokens(text).has(folio)) return null;
        const total = text.match(/\btotal(?: en pesos chilenos| a pagar| factura)?\s*:?\s*\$?\s*(\d[\d.]*)(?![\d,])/i)?.[1];
        return { folio, amount: total ? Number(total.replaceAll('.', '')) : null };
    } catch {
        return null;
    }
}

function complete<T>(r: {data: T[] | null; count: number | null; error: unknown}) {
    if (r.error || !r.data || r.data.length !== r.count) throw new Error('Lectura documental incompleta');
    return r.data;
}

// Keep the two calendars independent, including when the minutes come first.
export function documentScope(q: string, periods: (s: string) => string[]) {
    const pieces = q.split(/(?=\b(?:actas?|asambleas?|facturas?|boletas?|respaldos?)\b)/);
    const invoices: string[] = [], meetings: string[] = [];
    const year = q.match(/\b20\d\d\b/)?.[0];
    for (const piece of pieces) {
        const target = /^(actas?|asambleas?)\b/.test(piece) ? meetings :
            /^(facturas?|boletas?|respaldos?)\b/.test(piece) ? invoices : null;
        if (target) target.push(...periods(piece + (year && !/\b20\d\d\b/.test(piece) ? ' ' + year : '')));
    }
    return { invoices: [...new Set(invoices)], meetings: [...new Set(meetings)] };
}

async function readMinutes(c: string, months: string[], q: string): Promise<Minute[]> {
    const db = getSupabaseAdmin();
    const meetings = complete(await db.from('assemblies').select('id,scheduled_at', { count: 'exact' })
        .eq('community_id', c).order('scheduled_at', { ascending: false }).limit(1000));
    const dates = q.match(/\b(?:actas?|asambleas?)\s+(?:del? |del dia |de los dias )?(\d{1,2}(?:(?: y |, )\d{1,2})*) de [a-z]/)?.[1];
    const days = dates?.split(/ y |, /).map(s => s.padStart(2, '0')) || [];
    const exact = q.match(/\b(?:actas?|asambleas?) (?:del? )?(20\d\d-\d\d-\d\d)\b/)?.[1];
    const selected = meetings.map(m => ({ id: m.id, day: todayInChile(new Date(m.scheduled_at)) }))
        .filter(m => (!months.length || months.includes(m.day.slice(0, 7))) && (!exact || m.day === exact)
            && (!days.length || days.includes(m.day.slice(8))));
    if (!selected.length) return [];
    if (selected.length > 50) throw new Error('Demasiadas asambleas');
    const rows = complete(await db.from('assembly_minutes').select('assembly_id,content,status,signed_at', { count: 'exact' })
        .eq('community_id', c).in('assembly_id', selected.map(m => m.id)));
    return selected.flatMap(m => rows.filter(r => r.assembly_id === m.id).map(r =>
        ({ day: m.day, content: String(r.content || ''), signed: r.status === 'signed' && Boolean(r.signed_at) })));
}

export async function documentAnswer(c: string, q: string, periods: (s: string) => string[]) {
    const acts = /\b(?:actas?|asambleas?)\b/.test(q);
    const bills = /\b(?:facturas?|boletas?|respaldos?|folios?)\b/.test(q);
    const cross = acts && bills;
    if (!c || /\b(?:redacta|prepara|genera|redactar|crear|publicar|envia|firmar)\b/.test(q.replace(/sin (?:enviar|publicar|crear)/g, '')) || /(?:documentos privados|pdf adjunto|expediente.*pdf|este archivo|borrador de acta para)/.test(q)) return null;
    if (!cross && !(acts && /acord|acuerdo|contenido|que dice|resume|detalle/.test(q)) &&
        !(bills && /folio|proveedor|por documento|cuanto suman|lista las facturas/.test(q))) return null;
    const { invoices, meetings } = documentScope(q, periods);
    const aggregate = /agregad|solo totales|sin (?:nombres|datos personales|identificar)/.test(q);
    const minutes = acts ? await readMinutes(c, meetings, q) : [];
    const lines: string[] = [];
    if (bills) {
        let query = getSupabaseAdmin().from('community_expenses')
            .select('month,label,amount,provider,notes,document_url,document_sha256', { count: 'exact' })
            .eq('community_id', c).not('document_url', 'is', null).order('month').order('notes').limit(21);
        if (invoices.length) query = query.in('month', invoices);
        const result = await query;
        if ((result.count ?? 0) > 20) return 'Hay más de 20 respaldos. Indica un período de facturación más acotado para revisarlos.';
        const rows: Bill[] = complete(result);
        const requested = [...q.matchAll(/\b(?!ot-)([a-z]{1,10}-\d{2,})\b/gi)].map(m => m[1].toUpperCase());
        const reviewed = [];
        for (let i = 0; i < rows.length; i += 3) {
            reviewed.push(...await Promise.all(rows.slice(i, i + 3).map(async row => ({ row, pdf: await inspect(c, row) }))));
        }
        const verified = reviewed.filter(x => x.pdf && (!requested.length || requested.includes(x.pdf.folio)));
        const unresolved = reviewed.filter(x => !x.pdf).length;
        const sources = minutes.map(m => ({ ...m, refs: tokens(m.content) }));
        let cited = 0, sum = 0, matched = 0;
        const detail = [];
        for (const { row, pdf } of verified) {
            if (!pdf) continue;
            const amount = Number(row.amount);
            const hits = sources.filter(m => m.refs.has(pdf.folio) && (/[a-z]/i.test(pdf.folio) ||
                new RegExp('(?:factura|folio|boleta)\\s*(?:n[º°.]*)?\\s*[:#]?\\s*' + pdf.folio + '\\b', 'i').test(m.content)));
            const duplicate = reviewed.filter(x => x.pdf?.folio === pdf.folio).length > 1;
            if (hits.length && !duplicate) cited++;
            const amountMatches = pdf.amount === amount;
            if (amountMatches) { sum += amount; matched++; }
            const check = amountMatches ? 'total coincidente' : pdf.amount === null ? 'total del PDF sin verificar' : 'diferencia con PDF de ' + money(pdf.amount);
            const citation = !cross ? '' : duplicate ? ' · folio repetido, revisar proveedor' :
                !sources.length ? ' · sin actas para comparar' : hits.length ? ' · citado en ' + hits.map(m => m.day).join(', ') : ' · sin cita explícita';
            detail.push('- **' + pdf.folio + '** · ' + row.month + ' · ' + clean(row.label) + ' · ' +
                clean(row.provider || 'Proveedor sin registrar') + ' · ' + money(amount) + ' (' + check + ')' + citation);
        }
        lines.push('**Egresos y PDF privados** · ' + (invoices.join(', ') || 'todos los períodos disponibles'));
        lines.push('Folios comprobados en PDF: ' + verified.length + '. Totales coincidentes: ' + matched + ' por **' + money(sum) + '**.');
        if (cross && sources.length) lines.push('Folios no duplicados con cita explícita: ' + cited + '.');
        if (unresolved) lines.push('Respaldos sin folio verificable o inaccesibles: ' + unresolved + '. Excluidos de la suma.');
        if (!aggregate) lines.push(...detail);
    }
    if (acts) {
        lines.push('**Actas de asamblea** · ' + minutes.length + ' registros, ' + minutes.filter(m => m.signed).length + ' firmados.');
        if (!aggregate) for (const m of minutes.slice(0, 8)) {
            lines.push('**' + m.day + '** · ' + (m.signed ? 'firmada' : 'borrador sin firma'));
            const parts = m.content.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const relevant = parts.filter(s => /acord|acuerdo|cotiz|autoriza|contrata|orden |^\d+[.)]|presupuesto/i.test(s));
            for (const s of (relevant.length ? relevant : parts).slice(0, 6)) lines.push('> ' + clean(s));
        }
        if (minutes.length > 8 && !aggregate) lines.push('Se muestran extractos de las ocho actas más recientes.');
    }
    if (cross) lines.push('Una cita de folio no acredita aprobación ni pago. Los importes y proveedores corresponden a Egresos.');
    return lines.join('\n\n');
}
