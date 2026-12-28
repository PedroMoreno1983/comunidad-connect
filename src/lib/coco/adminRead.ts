import 'server-only';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { getCommunityBalances, getUnitStatement } from '@/lib/finance/collectionService';
import { getMonthlyReport, getReserveFund } from '@/lib/finance/reportingService';
import { currentMonthInChile, todayInChile } from '@/lib/finance/chileDates';
import { periodCollectionStats } from '@/lib/finance/periodCollection';
import { isParkingPayoutCredit } from '@/lib/parkingPayouts/payouts';
import { pollTiming } from '@/lib/pollTiming';

const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const money = (n: number) => (n < 0 ? '-' : '') + Math.abs(n).toLocaleString('es-CL', { style: 'currency', currency: 'CLP' });
const safeLabel = (s: string) => s.replace(/[^\p{L}\p{N} ,.:¿?¡!%-]/gu, ' ').slice(0, 120);
const period = (key: string) => months[Number(key.slice(5)) - 1] + ' ' + key.slice(0, 4);
function delta(a: number, b: number) {
    return money(b - a) + (a > 0 ? ' (' + ((b - a) * 100 / a).toLocaleString('es-CL', { maximumFractionDigits: 1 }) + '%)' : '');
}

function periods(q: string) {
    const current = currentMonthInChile();
    const year = q.match(/\b20\d\d\b/)?.[0] || current.slice(0, 4);
    const pattern = new RegExp('\\b(20\\d\\d-(?:0[1-9]|1[0-2])|' + months.join('|') + ')\\b(?: (?:de |del )?(20\\d\\d))?', 'g');
    const found = Array.from(q.matchAll(pattern), m => m[1].includes('-') ? m[1] :
        (m[2] || year) + '-' + String(months.indexOf(m[1]) + 1).padStart(2, '0'));
    if (!found.length && /este mes|mes actual/.test(q)) found.push(current);
    return [...new Set(found)].sort();
}

// Never present a truncated PostgREST result as a community total.
function complete<T>(result: { data: T[] | null; count: number | null; error: unknown }) {
    if (result.error || !result.data || result.data.length !== result.count) throw new Error('Lectura incompleta');
    return result.data;
}

async function debt(c: string, reserve: boolean) {
    const balances = await getCommunityBalances(c);
    const lines = [
        '**Cobranza vigente al ' + todayInChile() + '**',
        'Deuda vencida de ' + money(balances.totalOverdue) + ' en ' + balances.unitsOverdue + ' unidades.',
        'Saldo deudor total de ' + money(balances.totalDebt) + ' en ' + balances.unitsWithDebt + ' unidades, incluyendo lo aún no vencido.',
        'Sumé los saldos pendientes de las cartolas después de aplicar abonos y créditos. Para la mora solo conté cargos vencidos según la fecha de corte de Cobranza. El resultado de caja se calcula aparte.',
    ];
    if (reserve) lines.push('Saldo del fondo de reserva según movimientos registrados, ' + money((await getReserveFund(c)).balance) + '.');
    return lines.join('\n\n');
}

async function account(c: string, key: string, dates: string[]) {
    const result = await getSupabaseAdmin().from('units').select('id,number,tower', { count: 'exact' }).eq('community_id', c);
    const matches = complete(result).filter(u => [u.number, String(u.tower) + '-' + u.number].some(v => normalize(String(v)) === key));
    if (matches.length !== 1) return 'No pude identificar una única unidad en esta comunidad. Indica torre y número exactos.';
    const statement = await getUnitStatement(c, matches[0].id);
    const payments = statement.entries.filter(e => e.kind === 'payment' && (!dates.length || dates.includes(e.date.slice(0, 7))));
    const charges = statement.chargeBalances.filter(e => e.kind === 'gasto_comun').sort((a, b) => a.month.localeCompare(b.month)).slice(-2);
    const lines = ['**Cartola de ' + key.toUpperCase() + '**'];
    if (!payments.length) lines.push('Sin abonos registrados en el período consultado.');
    for (const p of payments.slice(-10)) lines.push('Abono del ' + p.date.slice(0, 10) + ' por ' + money(-p.amount) +
        (p.month ? ' aplicado a ' + period(p.month) : ' sin mes de destino explícito') + '.');
    if (payments.length > 10) lines.push('Se muestran los últimos diez abonos.');
    for (const e of charges) lines.push(period(e.month) + ' · cuota ' + money(e.amount) + ' · pendiente ' + money(e.outstandingAmount));
    if (charges.length === 2) lines.push('Variación de las últimas dos cuotas de ' + delta(charges[0].amount, charges[1].amount) + '.');
    lines.push('Saldo neto ' + money(statement.balance) + ' · vencido ' + money(statement.overdueAmount));
    return lines.join('\n\n');
}

async function monthly(c: string, key: string) {
    const db = getSupabaseAdmin();
    const [report, bills, documents] = await Promise.all([
        getMonthlyReport(c, key),
        db.from('expenses').select('unit_id,month,status,amount', { count: 'exact' }).eq('community_id', c).eq('month', key),
        db.from('community_expenses').select('document_url,amount', { count: 'exact' }).eq('community_id', c).eq('month', key),
    ]);
    const rows = complete(bills);
    const docs = complete(documents);
    const stats = periodCollectionStats(rows, key);
    if (stats.totalBilled !== report.charged.gastoComun || docs.reduce((n, d) => n + Number(d.amount), 0) !== report.expenses.total)
        throw new Error('Datos inconsistentes');
    const units = new Map<string, number>();
    for (const row of rows) if (row.unit_id) units.set(row.unit_id, (units.get(row.unit_id) || 0) + Number(row.amount));
    const linked = docs.filter(d => d.document_url);
    let verified = 0;
    for (const item of linked.slice(0, 10)) {
        const path = String(item.document_url);
        if (!path.startsWith(c + '/') || path.includes('..') || !/^[\w./-]+$/.test(path)) continue;
        const check = await db.storage.from('finance-documents').exists(path);
        if (check.data && !check.error) verified++;
    }
    const evidence = period(key) + ' · ' + docs.length + ' egresos, ' + linked.length + ' con respaldo vinculado, ' +
        verified + ' archivos localizados. ' + (linked.length ? 'Sin validar contenido ni autenticidad.' : 'No hay facturas adjuntas en Egresos.');
    return { report, stats, units, evidence };
}

async function paymentOrigins(c: string, key: string) {
    const [y, m] = key.split('-').map(Number);
    const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    const db = getSupabaseAdmin();
    const payments = complete(await db.from('unit_payments').select('amount,expense_id,reference', { count: 'exact' })
        .eq('community_id', c).gte('paid_at', key + '-01').lt('paid_at', end))
        .filter(p => p.expense_id && !isParkingPayoutCredit(p.reference));
    const ids = [...new Set(payments.map(p => p.expense_id))];
    const totals = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 100) {
        const charges = complete(await db.from('expenses').select('id,month', { count: 'exact' })
            .eq('community_id', c).in('id', ids.slice(i, i + 100)));
        for (const item of charges) {
            const amount = payments.filter(p => p.expense_id === item.id).reduce((n, p) => n + Number(p.amount), 0);
            totals.set(item.month, (totals.get(item.month) || 0) + amount);
        }
    }
    return Array.from(totals, ([month, n]) => 'Abonos vinculados a cuotas de ' + period(month) + ' · ' + money(n) + '.');
}

async function finance(c: string, dates: string[], q: string) {
    const compare = /compar|subio|bajo|variacion|aumento|diferencia entre (?:las )?cuotas/.test(q);
    if (!dates.length || dates.length > 2) return 'Indica el mes y año de la rendición o los dos períodos que quieres comparar.';
    if (compare && dates.length === 1) {
        const [y, m] = dates[0].split('-').map(Number);
        dates.unshift(new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7));
    }
    const reports = await Promise.all(dates.map(k => monthly(c, k)));
    const [a, b] = reports;
    const lines = ['**Rendición y cuotas emitidas**'];
    for (const { report: r, stats } of reports) {
        lines.push('**' + period(r.month) + '** · egresos ' + money(r.expenses.total) + ', emisión ' + money(r.charged.total) +
            ', abonos recibidos ' + money(r.collected.total) + ', resultado de caja ' + money(r.result) + '.');
        if (!b) {
            lines.push(...await paymentOrigins(c, r.month));
            lines.push('Panel de cuotas pagadas · ' + stats.paidCount + ' de ' + stats.billedCount + ' cuotas, ' + money(stats.totalCollected) +
                ' de ' + money(stats.totalBilled) + (stats.totalBilled ? ' (' + stats.collectionRate + '%)' : '') + '. Cuenta las cuotas del período marcadas como pagadas.');
            lines.push('Rendición · ' + (r.charged.total > 0 ? r.collectionRate + '% de lo emitido' : 'sin base porcentual') +
                '. Suma pagos por fecha de ingreso, incluso de otros períodos. La caja es lo ingresado menos los egresos.');
        }
    }
    if (b) lines.push('Variación de egresos de ' + delta(a.report.expenses.total, b.report.expenses.total) + '.');
    const categories = new Set(reports.flatMap(x => x.report.expenses.byCategory.map(v => v.category)));
    for (const cat of categories) {
        const [x, y] = reports.map(m => m.report.expenses.byCategory.find(v => v.category === cat)?.total ?? 0);
        lines.push('- ' + safeLabel(cat) + ' · ' + money(x) + (b ? ' → ' + money(y) + ' · cambio ' + money(y - x) : ''));
    }
    if (b) {
        const pairs = new Map<string, number>();
        for (const [id, x] of a.units) {
            const y = b.units.get(id);
            if (y === undefined) continue;
            const pair = money(x) + ' → ' + money(y) + ' · variación ' + delta(x, y);
            pairs.set(pair, (pairs.get(pair) || 0) + 1);
        }
        lines.push('**Cuotas reales por unidad** (solo unidades con emisión en ambos meses)');
        if (!pairs.size) lines.push('No hay cuotas comparables.');
        for (const [pair, count] of Array.from(pairs).slice(0, 15)) lines.push(count + (count === 1 ? ' unidad · ' : ' unidades · ') + pair);
        if (pairs.size > 15) lines.push('Se muestran 15 de ' + pairs.size + ' grupos.');
    }
    lines.push('**Respaldos en Egresos**', ...reports.map(x => x.evidence));
    if (/deuda|mora|vencid/.test(q)) lines.push(await debt(c, /reserva/.test(q)));
    return lines.join('\n\n');
}

async function polls(c: string, q: string) {
    const rows = complete(await getSupabaseAdmin().from('polls')
        .select('title,status,end_date,poll_options(text,option_count:poll_votes(count)),vote_count:poll_votes(count)', { count: 'exact' })
        .eq('community_id', c).order('end_date', { ascending: false }));
    const now = Date.now();
    const active = rows.filter(r => pollTiming({ status: r.status, endDate: r.end_date }, now).active).length;
    const votes = rows.reduce((n, r) => n + Number(r.vote_count[0].count), 0);
    const lines = ['**Votaciones operativas**', active + ' abiertas, ' + (rows.length - active) + ' cerradas y ' + votes + ' votos en total.'];
    const title = q.match(/[«“"]([^»”"]+)[»”"]/)?.[1];
    const matches = rows.filter(r => title ? normalize(r.title) === title : q.includes(normalize(r.title)));
    if (title && !matches.length) lines.push('No encontré esa votación en la comunidad.');
    if (matches.length || (!title && /alternativa|opcion|resultado/.test(q))) {
        const selected = matches.length ? matches : rows.slice(0, 5);
        if (!matches.length && rows.length > 5) lines.push('Detalle de las cinco más recientes por fecha de cierre.');
        for (const r of selected) {
            lines.push('**' + safeLabel(r.title) + '**');
            for (const o of r.poll_options) lines.push('- ' + safeLabel(o.text) + ' · ' + o.option_count[0].count);
        }
    }
    return lines.join('\n\n');
}

// Keep the original turn in history, but answer a separate status question
// directly from the register. The remaining text retains all user constraints.
export function splitMaintenanceQuestion(message: string) {
    const pattern = /¿(?:hay|existen|quedan|tenemos|cu[aá]ntas? hay)\s+(?:(?:alg[uú]n|alguna|alg[uú]nos|algunas|tareas?|formal(?:es)?|pendientes?|de|abiertas?)\s+)+(?:mantenci[oó]n|mantenimiento)(?: (?:abiertas?|pendientes?|formales?))?\?/i;
    const match = message.match(pattern);
    if (!match) return null;
    const rest = message.replace(match[0], ' ').trim();
    return rest.includes('?') ? rest : null;
}

// Mixed questions can also need conversation history. Only pass verified counts.
export async function maintenanceContext(c: string, message: string) {
    const q = normalize(message);
    if (!c || !/mantencion|mantenimiento/.test(q) || !/pendiente|tarea|formal/.test(q)) return '';
    try {
        return await operations(c, 'mantencion', []);
    } catch {
        return 'No se pudo verificar el registro de mantención. Las solicitudes de servicio se registran por separado.';
    }
}

async function operations(c: string, q: string, dates: string[]) {
    const db = getSupabaseAdmin();
    const lines = ['**Registros operativos de la comunidad**'];
    if (/mantencion|mantenimiento/.test(q)) {
        const tasks = complete(await db.from('maintenance_tasks').select('status', { count: 'exact' })
            .eq('community_id', c).in('status', ['pending', 'in_progress', 'overdue']));
        if (!tasks.length) lines.push('No hay tareas formales de mantención abiertas, en curso ni vencidas.');
        else lines.push('Mantención · ' + tasks.length + ' tareas abiertas (' + tasks.filter(t => t.status === 'pending').length +
            ' pendientes, ' + tasks.filter(t => t.status === 'in_progress').length + ' en curso y ' + tasks.filter(t => t.status === 'overdue').length + ' vencidas).');
    }
    if (/convenio/.test(q)) {
        const agreements = complete(await db.from('payment_agreements').select('status', { count: 'exact' })
            .eq('community_id', c).eq('status', 'active'));
        lines.push('Convenios de pago vigentes · ' + agreements.length + '.');
    }
    if (/\bactas?\b/.test(q)) {
        const [meetings, minutes] = await Promise.all([
            db.from('assemblies').select('id,scheduled_at', { count: 'exact' }).eq('community_id', c),
            db.from('assembly_minutes').select('assembly_id,status,signed_at', { count: 'exact' }).eq('community_id', c),
        ]);
        const day = q.match(/\b(\d{1,2}) de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/)?.[1]
            ?? q.match(/\b20\d\d-\d\d-(\d\d)\b/)?.[1];
        const prefix = (dates[0] || '') + (day ? '-' + day.padStart(2, '0') : '');
        const ids = new Set(complete(meetings).filter(m => todayInChile(new Date(m.scheduled_at)).startsWith(prefix)).map(m => m.id));
        const records = complete(minutes).filter(m => ids.has(m.assembly_id));
        lines.push('Asambleas según fecha local de Chile' + (prefix ? ' (' + prefix + ')' : '') + ' · ' + ids.size +
            '. Actas vinculadas · ' + records.length + ', de ellas ' + records.filter(m => m.signed_at).length + ' con fecha de firma. Solo se revisó el registro de asambleas, sin buscar documentos externos.');
    }
    return lines.join('\n\n');
}

/** Only for the authenticated administrator's own community, never a model-supplied scope. */
export async function answerAdminQuery(c: string, message: string): Promise<string | null> {
    const q = normalize(message).replace(/\bsin (?:enviar|publicar|crear|modificar|registrar)\b/g, 'sin cambios');
    if (!c || /\b(crea|crear|registra|registrar|envia|publica|redacta|elimina|anula|programa|convoca|modifica|agenda|hipotetico|ejemplo anterior|en este hilo|como puedo|como hago|donde|ley|normativa|borrador|propuesta|publicar|enviar|corrige|edita|eliminar|anular|genera una votacion)\b/.test(q)) return null;
    const dates = periods(q);
    const aggregate = /agregad|solo totales|sin (?:identifica|detall|mostrar unidades)|sin unidades/.test(q);
    const unit = q.match(/\b([a-z]{1,3}-\d{1,5}[a-z]?)\b/)?.[1] ?? q.match(/\b(?:depto|departamento|unidad) +(\d{1,5}[a-z]?)\b/)?.[1];
    try {
        if (/centro de control|memoria institucional|auditoria continua|seguimiento de acuerdos|historial de proveedores|seguimiento de cotizaciones|auditoria de contratos|proyeccion (?:financiera|de (?:deficit|morosidad|gastos comunes))/.test(q)) {
            const { summarize } = await import('./control');
            const summary = await summarize(c, aggregate);
            if (summary) return summary;
        }
        if (/\b(?:facturas?|folios?|respaldos?|actas?|asambleas?|boletas?)\b/.test(q)) {
            const { documentAnswer } = await import('./documentCrossCheck');
            const answer = await documentAnswer(c, q, periods);
            if (answer) return answer;
        }
        if (/\bvotacion(?:es)?\b/.test(q) && /cuant|total|resultad|alternativa|opciones|cerrad|abiert/.test(q)) return await polls(c, q);
        if ((/\bactas?\b/.test(q) && /hay|existe|verifica|registrad|firmad/.test(q)) ||
            /(?:tareas?|pendientes?).*(?:mantencion|mantenimiento)|convenios? de pago.*vigent/.test(q)) return await operations(c, q, dates);
        if (aggregate && /deuda|morosidad|saldo[s]? vencid/.test(q) && !dates.length) return await debt(c, /reserva/.test(q));
        if (!aggregate && unit && /cartola|abon|pag[oau]|deuda|saldo|cuota/.test(q)) return await account(c, unit, dates);
        if (/rendicion|informe financiero|reporte financiero/.test(q) && /pdf|descarg/.test(q)) {
            if (dates.length !== 1) return '¿De qué mes y año necesitas el PDF de rendición?';
            const key = dates[0];
            return '[Descargar rendición de ' + period(key) + ' en PDF](/api/admin/finance-report/pdf?month=' + key +
                ')\n\nSe genera al descargar con los datos de tu comunidad. Requiere sesión de administrador y no se comparte.';
        }
        if (dates.length && /gasto[s]? comun|egresos?|cuotas?|rendicion|facturas?|respaldos?|flujo de caja/.test(q)
            && /compar|aumento|variacion|subio|bajo|respald|factura|egreso|resultado de caja|recaudacion|cuotas pagadas|por unidad/.test(q))
            return await finance(c, dates, q);
        if (/deuda|morosidad|saldo[s]? vencid|cartera vencida/.test(q) && !unit &&
            (aggregate || /total|cuanto|vigente|actual|del condominio/.test(q)) && !dates.length)
            return await debt(c, /reserva/.test(q));
    } catch {
        return 'No pude comprobar todos los registros de esta comunidad. Para evitar cifras incompletas, vuelve a consultar en unos minutos.';
    }
    return null;
}
