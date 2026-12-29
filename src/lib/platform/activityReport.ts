/**
 * Reporte de actividad de la plataforma, mañana y tarde (19-11-2026).
 *
 * Quién entró, qué hizo con CoCo y cuánto costó, qué le falló (acciones que
 * no se completaron, respuestas vacías, bloqueos por cupo, boletas que no se
 * leyeron) y qué quedó pendiente. Llega por correo a la superadministración.
 *
 * `buildActivityReport` es puro (recibe los datos, devuelve el reporte);
 * `runActivityReport` los lee de la base, lo envía y lo registra.
 */
import Anthropic from '@anthropic-ai/sdk';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { anthropicCallOptions, anthropicModelFor } from '@/lib/ai/modelRouter';
import { aiBudgetMonthStart, chileDayStart, communityMonthlyLimits, personCostLimits } from '@/lib/ai/budget';
import { recheckUnreadProviderDocuments } from '@/lib/services/providerMedia';
import { SUPERMARKET_STORES } from '@/lib/supermarket/basket';
import { BRAND, emailWrapper, escapeEmailHtml, FROM_EMAIL, resend, TEAM_EMAIL } from '@/lib/email';

export type ReportPeriod = 'am' | 'pm';

export interface ReportPerson {
    id: string;
    name: string;
    email: string;
    role: string;
    communityId: string | null;
    createdAt: string;
    lastSignInAt: string | null;
}

export interface ReportUsageEvent {
    user_id: string | null;
    community_id: string | null;
    status: string | null;
    blocked_reason: string | null;
    estimated_cost_cents: number | null;
    module: string | null;
    created_at: string;
}

export interface ReportSession {
    key: string;
    lastActivity: string;
    userId: string | null;
    name: string;
    role: string;
    channel: string;
    communityId: string | null;
    /** Mensajes nuevos desde el reporte anterior. */
    turns: Array<{ role: string; content: string }>;
}

export interface ReportBill {
    community_id: string;
    status: string;
    file_name: string;
    error: string | null;
    received_at: string;
}

/** Técnicos de la red: invitaciones al portal, documentos y fotos (19-11-2026). */
export interface ReportProviderData {
    providers: Array<{ id: string; name: string; verified: boolean }>;
    links: Array<{ provider_id: string; last_used_at: string | null; use_count: number; revoked_at: string | null }>;
    documents: Array<{ provider_id: string; kind: string; status: string; created_at: string; auto_check: { verdict?: string } | null }>;
    photos: Array<{ provider_id: string; created_at: string }>;
}

export interface ReportProviders {
    total: number;
    invited: number;
    openedEver: number;
    verified: number;
    openedNow: string[];
    uploaded: Array<{ name: string; kind: string; verdict: string }>;
    photos: Array<{ name: string; count: number }>;
    pendingReview: Array<{ name: string; kind: string; since: string; verdict: string }>;
}

/** Frescura del catálogo de cada cadena visible (22-11-2026). */
export interface ReportCatalogRow {
    store: string;
    /** Último producto actualizado en el catálogo (ISO), o null si no hay. */
    lastSeenAt: string | null;
    /** Productos actualizados en las últimas 24 h. */
    fresh24h: number;
    total: number;
}

/** Un catálogo que no se actualiza en 30 h quedó atrás: la app esconde precios de más de 96 h. */
export const CATALOG_STALE_HOURS = 30;

export function staleCatalogs(rows: ReportCatalogRow[], now: Date): Array<ReportCatalogRow & { hoursAgo: number | null }> {
    return rows.flatMap(row => {
        const hoursAgo = row.lastSeenAt ? Math.round((now.getTime() - Date.parse(row.lastSeenAt)) / 3_600_000) : null;
        return hoursAgo === null || hoursAgo >= CATALOG_STALE_HOURS ? [{ ...row, hoursAgo }] : [];
    });
}

/** Uso del mes de una comunidad frente a sus topes mensuales de IA. 0 = sin tope. */
export interface ReportMonthlyBudget {
    communityId: string;
    tokens: number;
    tokenLimit: number;
    costCents: number;
    costLimitCents: number;
}

/** Desde este % del tope mensual, la comunidad sale en el reporte (03-12-2026). */
export const MONTHLY_LIMIT_WARN_PCT = 80;

export interface ReportNearMonthlyLimit {
    community: string;
    /** El mayor entre el % de tokens y el % de costo: el que corta primero. */
    usedPct: number;
    tokensPct: number | null;
    costPct: number | null;
    costCents: number;
    costLimitCents: number;
}

export function communitiesNearMonthlyLimit(rows: ReportMonthlyBudget[], communityName: (id: string) => string): ReportNearMonthlyLimit[] {
    const pct = (used: number, limit: number) => (limit > 0 ? Math.round((used / limit) * 100) : null);
    return rows.flatMap(row => {
        const tokensPct = pct(row.tokens, row.tokenLimit);
        const costPct = pct(row.costCents, row.costLimitCents);
        const usedPct = Math.max(tokensPct ?? 0, costPct ?? 0);
        return usedPct >= MONTHLY_LIMIT_WARN_PCT
            ? [{ community: communityName(row.communityId), usedPct, tokensPct, costPct, costCents: row.costCents, costLimitCents: row.costLimitCents }]
            : [];
    }).sort((a, b) => b.usedPct - a.usedPct || a.community.localeCompare(b.community, 'es'));
}

export interface ReportInput {
    period: ReportPeriod;
    windowStart: string;
    windowEnd: string;
    communities: Record<string, string>;
    people: ReportPerson[];
    usage: ReportUsageEvent[];
    /** Uso de hoy por persona (centavos), para ver quién está cerca del tope. */
    todayCostByUser: Record<string, number>;
    sessions: ReportSession[];
    bills: ReportBill[];
    /** Opcional: frescura de los catálogos del supermercado. */
    catalogs?: ReportCatalogRow[];
    /** Opcional: sin datos de técnicos, el reporte sale sin esa sección. */
    providers?: ReportProviderData;
    /** Opcional: uso del mes por comunidad frente a su tope de IA. */
    monthlyBudgets?: ReportMonthlyBudget[];
}

export interface ReportProblem {
    who: string;
    community: string;
    channel: string;
    asked: string;
    answer: string;
    /** Veces que falló lo mismo en el turno. */
    times: number;
}

export interface ActivityReport {
    title: string;
    totals: {
        activePeople: number;
        newPeople: number;
        cocoTurns: number;
        cocoCostCents: number;
        problems: number;
        blocked: number;
    };
    newPeople: Array<{ name: string; role: string; community: string }>;
    active: Array<{ name: string; role: string; community: string; turns: number; costCents: number; channel: string }>;
    problems: ReportProblem[];
    blocked: Array<{ name: string; community: string; reason: string; times: number }>;
    nearLimit: Array<{ name: string; community: string; leftPct: number }>;
    /** Comunidades que van en el 80 % o más de su tope mensual de IA. */
    nearMonthlyLimit: ReportNearMonthlyLimit[];
    pendingBills: Array<{ community: string; count: number }>;
    failedBills: Array<{ community: string; file: string; error: string }>;
    byCommunity: Array<{ community: string; active: number; turns: number; costCents: number }>;
    providers: ReportProviders | null;
    /** Cadenas cuyo catálogo no se actualiza hace 30 h o más. */
    staleCatalogs: Array<{ store: string; hoursAgo: number | null; fresh24h: number; total: number }>;
}

const ROLE_LABEL: Record<string, string> = {
    admin: 'Administración', resident: 'Residente', concierge: 'Conserjería', superadmin: 'Superadmin',
    provider: 'Técnico', committee: 'Comité',
};

const BLOCK_LABEL: Record<string, string> = {
    daily_person_cost_limit: 'cupo diario',
    weekly_person_cost_limit: 'cupo semanal',
    daily_role_token_limit: 'tope diario de tokens',
    monthly_cost_limit: 'tope mensual de la comunidad',
    monthly_token_limit: 'tope mensual de tokens',
    monthly_image_limit: 'tope mensual de imágenes',
    community_ai_disabled: 'IA apagada en la comunidad',
    daily_heavy_action_limit: 'tope de acciones pesadas',
};

const DOCUMENT_LABEL: Record<string, string> = { background_certificate: 'certificado de antecedentes', identity: 'cédula' };
const VERDICT_LABEL: Record<string, string> = { looks_ok: 'se ve bien', needs_review: 'revisar a mano', problem: 'con problemas' };

export function buildProviderSection(data: ReportProviderData, inWindow: (iso: string | null | undefined) => boolean): ReportProviders {
    const name = new Map(data.providers.map(p => [p.id, p.name]));
    const who = (id: string) => name.get(id) || 'Técnico';
    const live = data.links.filter(link => !link.revoked_at);
    const photoCount = new Map<string, number>();
    for (const photo of data.photos) if (inWindow(photo.created_at)) photoCount.set(photo.provider_id, (photoCount.get(photo.provider_id) ?? 0) + 1);
    const verdict = (doc: ReportProviderData['documents'][number]) => VERDICT_LABEL[doc.auto_check?.verdict || ''] || 'sin chequeo';
    return {
        total: data.providers.length,
        invited: new Set(live.map(link => link.provider_id)).size,
        openedEver: new Set(live.filter(link => link.use_count > 0).map(link => link.provider_id)).size,
        verified: data.providers.filter(p => p.verified).length,
        openedNow: [...new Set(live.filter(link => inWindow(link.last_used_at)).map(link => who(link.provider_id)))],
        uploaded: data.documents.filter(doc => inWindow(doc.created_at))
            .map(doc => ({ name: who(doc.provider_id), kind: DOCUMENT_LABEL[doc.kind] || doc.kind, verdict: doc.status === 'approved' ? 'aprobado' : doc.status === 'rejected' ? 'rechazado' : verdict(doc) })),
        photos: [...photoCount.entries()].map(([id, count]) => ({ name: who(id), count })),
        pendingReview: data.documents.filter(doc => doc.status === 'pending')
            .map(doc => ({ name: who(doc.provider_id), kind: DOCUMENT_LABEL[doc.kind] || doc.kind, since: doc.created_at.slice(0, 10), verdict: verdict(doc) })),
    };
}

/** Respuestas de CoCo que indican que la persona no consiguió lo que pidió. */
const PROBLEM_PATTERNS = [
    /no se pudo completar/i,
    /^no pude (responder|generar|leer|procesar)/i,
    /no encontr[ée] una pantalla/i,
    /no est[áa] disponible/i,
    /int[ée]ntalo m[áa]s tarde/i,
    /ocurri[óo] un error/i,
];

export function isProblemReply(text: string): boolean {
    return PROBLEM_PATTERNS.some(pattern => pattern.test(text.trim()));
}

const clip = (text: string, max: number) => {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Respuestas cortas de confirmación o reintento. */
const CONFIRMATION = /^(s[ií]|ok|okay|dale|ya|listo|confirmo|correcto|bueno|perfecto|reintenta\w*|intenta de nuevo|otra vez)( por favor)?[.!]?$/i;

const NO_COMMUNITY = 'Sin condominio';

export function buildActivityReport(input: ReportInput): ActivityReport {
    const communityName = (id: string | null | undefined) => (id && input.communities[id]) || NO_COMMUNITY;
    const peopleById = new Map(input.people.map(person => [person.id, person]));
    const inWindow = (iso: string | null | undefined) => Boolean(iso && iso >= input.windowStart && iso < input.windowEnd);

    // Actividad: quien entró en la ventana o usó CoCo en ella.
    const used = new Map<string, { turns: number; costCents: number }>();
    for (const event of input.usage) {
        if (!event.user_id || event.status === 'blocked') continue;
        const entry = used.get(event.user_id) ?? { turns: 0, costCents: 0 };
        entry.turns += 1;
        entry.costCents += Number(event.estimated_cost_cents ?? 0);
        used.set(event.user_id, entry);
    }
    const channelOf = new Map<string, string>();
    for (const session of input.sessions) if (session.userId) channelOf.set(session.userId, session.channel === 'whatsapp' ? 'WhatsApp' : 'Web');

    const activeIds = new Set<string>([
        ...input.people.filter(person => inWindow(person.lastSignInAt)).map(person => person.id),
        ...used.keys(),
    ]);
    const active = [...activeIds].flatMap(id => {
        const person = peopleById.get(id);
        if (!person) return [];
        const usage = used.get(id) ?? { turns: 0, costCents: 0 };
        return [{
            name: person.name, role: ROLE_LABEL[person.role] ?? person.role, community: communityName(person.communityId),
            turns: usage.turns, costCents: usage.costCents, channel: channelOf.get(id) ?? (usage.turns ? 'Web' : '—'),
        }];
    }).sort((a, b) => b.turns - a.turns || a.community.localeCompare(b.community, 'es') || a.name.localeCompare(b.name, 'es'));

    const newPeople = input.people.filter(person => inWindow(person.createdAt))
        .map(person => ({ name: person.name, role: ROLE_LABEL[person.role] ?? person.role, community: communityName(person.communityId) }));

    // Problemas: respuesta de CoCo que no resolvió, con lo que la persona pidió justo antes.
    // "sí" o "reintentar" no dicen qué se pidió: se muestra el pedido anterior.
    // El mismo pedido fallado varias veces sale una vez, con las veces.
    const problemMap = new Map<string, ReportProblem>();
    for (const session of input.sessions) {
        let lastAsk = '';
        for (const turn of session.turns) {
            if (turn.role === 'user') {
                if (!CONFIRMATION.test(turn.content.trim()) || !lastAsk) lastAsk = turn.content;
                continue;
            }
            if (turn.role === 'assistant' && isProblemReply(turn.content)) {
                const asked = clip(lastAsk || '(sin texto)', 160);
                const key = `${session.key}|${asked}|${turn.content}`;
                const existing = problemMap.get(key);
                if (existing) { existing.times += 1; continue; }
                problemMap.set(key, {
                    who: session.name || 'Sin nombre',
                    community: communityName(session.communityId),
                    channel: session.channel === 'whatsapp' ? 'WhatsApp' : 'Web',
                    asked,
                    answer: clip(turn.content, 200),
                    times: 1,
                });
            }
        }
    }
    const problems = [...problemMap.values()];

    const blockedMap = new Map<string, { name: string; community: string; reason: string; times: number }>();
    for (const event of input.usage) {
        if (event.status !== 'blocked') continue;
        const person = event.user_id ? peopleById.get(event.user_id) : undefined;
        const reason = BLOCK_LABEL[event.blocked_reason ?? ''] ?? (event.blocked_reason || 'tope');
        const key = `${event.user_id}|${reason}`;
        const entry = blockedMap.get(key) ?? { name: person?.name ?? 'Sin nombre', community: communityName(event.community_id ?? person?.communityId), reason, times: 0 };
        entry.times += 1;
        blockedMap.set(key, entry);
    }

    const defaults = { staff_daily_cost_cents: 200, staff_weekly_cost_cents: 600, resident_daily_cost_cents: 50, resident_weekly_cost_cents: 150 };
    const nearLimit = Object.entries(input.todayCostByUser).flatMap(([id, cents]) => {
        const person = peopleById.get(id);
        if (!person) return [];
        const limit = personCostLimits(defaults, person.role).daily;
        if (!(limit > 0)) return [];
        const leftPct = Math.max(0, Math.round(100 - (cents / limit) * 100));
        return leftPct <= 25 ? [{ name: person.name, community: communityName(person.communityId), leftPct }] : [];
    }).sort((a, b) => a.leftPct - b.leftPct);

    const pendingByCommunity = new Map<string, number>();
    for (const bill of input.bills) if (bill.status === 'pending') pendingByCommunity.set(bill.community_id, (pendingByCommunity.get(bill.community_id) ?? 0) + 1);
    const failedBills = input.bills.filter(bill => bill.status === 'failed' && inWindow(bill.received_at))
        .map(bill => ({ community: communityName(bill.community_id), file: bill.file_name, error: clip(bill.error || 'sin detalle', 140) }));

    const communityStats = new Map<string, { community: string; active: number; turns: number; costCents: number }>();
    for (const row of active) {
        const entry = communityStats.get(row.community) ?? { community: row.community, active: 0, turns: 0, costCents: 0 };
        entry.active += 1;
        entry.turns += row.turns;
        entry.costCents += row.costCents;
        communityStats.set(row.community, entry);
    }

    const blocked = [...blockedMap.values()];
    return {
        title: input.period === 'am' ? 'Reporte de la mañana' : 'Reporte de la tarde',
        totals: {
            activePeople: active.length,
            newPeople: newPeople.length,
            cocoTurns: active.reduce((sum, row) => sum + row.turns, 0),
            cocoCostCents: active.reduce((sum, row) => sum + row.costCents, 0),
            problems: problems.reduce((sum, problem) => sum + problem.times, 0),
            blocked: blocked.reduce((sum, row) => sum + row.times, 0),
        },
        newPeople,
        active,
        problems,
        blocked,
        nearLimit,
        nearMonthlyLimit: communitiesNearMonthlyLimit(input.monthlyBudgets ?? [], id => communityName(id)),
        pendingBills: [...pendingByCommunity.entries()].map(([id, count]) => ({ community: communityName(id), count })),
        failedBills,
        byCommunity: [...communityStats.values()].sort((a, b) => b.turns - a.turns),
        providers: input.providers ? buildProviderSection(input.providers, inWindow) : null,
        staleCatalogs: staleCatalogs(input.catalogs ?? [], new Date(input.windowEnd)),
    };
}

const usd = (cents: number) => `US$ ${(cents / 100).toFixed(2).replace('.', ',')}`;

/** Ventana del turno: desde el reporte anterior, o 12 horas si no hay uno reciente. */
export function reportWindow(now: Date, previousEnd: string | null): { start: string; end: string } {
    const end = now.toISOString();
    const fallback = new Date(now.getTime() - 12 * 3_600_000).toISOString();
    const recent = previousEnd && now.getTime() - new Date(previousEnd).getTime() < 36 * 3_600_000 && previousEnd < end;
    return { start: recent ? previousEnd : fallback, end };
}

/** Turno en hora de Chile: antes de las 13:00 es el de la mañana. */
export function reportKey(now: Date): { key: string; period: ReportPeriod } {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map(part => [part.type, part.value]));
    const period: ReportPeriod = Number(parts.hour) < 13 ? 'am' : 'pm';
    return { key: `${parts.year}-${parts.month}-${parts.day}-${period}`, period };
}

const section = (title: string, body: string) =>
    `<h2 style="margin:28px 0 10px;font-family:${BRAND.serif};font-size:19px;color:${BRAND.ink};">${escapeEmailHtml(title)}</h2>${body}`;
const para = (text: string) => `<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:${BRAND.inkMuted};">${text}</p>`;
const table = (headers: string[], rows: string[][]) => `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="border-collapse:collapse;font-size:13px;">
<tr>${headers.map(header => `<th align="left" style="padding:6px 8px;border-bottom:1px solid ${BRAND.line};color:${BRAND.inkTertiary};font-weight:600;">${escapeEmailHtml(header)}</th>`).join('')}</tr>
${rows.map(row => `<tr>${row.map(cell => `<td style="padding:6px 8px;border-bottom:1px solid ${BRAND.line};color:${BRAND.ink};vertical-align:top;">${escapeEmailHtml(cell)}</td>`).join('')}</tr>`).join('\n')}
</table>`;

export function renderActivityReportHtml(report: ActivityReport, windowLabel: string, highlights: string[]): string {
    const t = report.totals;
    const parts: string[] = [
        `<h1 style="margin:0 0 4px;font-family:${BRAND.serif};font-size:26px;color:${BRAND.ink};">${escapeEmailHtml(report.title)}</h1>`,
        para(escapeEmailHtml(windowLabel)),
        para(`<strong>${t.activePeople}</strong> personas activas · <strong>${t.newPeople}</strong> nuevas · <strong>${t.cocoTurns}</strong> mensajes a CoCo (${usd(t.cocoCostCents)}) · <strong>${t.problems}</strong> problemas · <strong>${t.blocked}</strong> bloqueos por cupo`),
    ];
    if (highlights.length) {
        parts.push(section('Lo importante', `<ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.6;color:${BRAND.ink};">${highlights.map(item => `<li>${escapeEmailHtml(item)}</li>`).join('')}</ul>`));
    }
    parts.push(section('Problemas', report.problems.length
        ? table(['Quién', 'Comunidad', 'Pidió', 'CoCo respondió'], report.problems.map(p => [`${p.who} (${p.channel})`, p.community, p.asked, p.times > 1 ? `${p.answer} (${p.times} veces)` : p.answer]))
        : para('Nadie se quedó trabado con CoCo en este turno.')));
    if (report.blocked.length) {
        parts.push(section('Bloqueos por cupo', table(['Quién', 'Comunidad', 'Motivo', 'Veces'], report.blocked.map(b => [b.name, b.community, b.reason, String(b.times)]))));
    }
    if (report.nearMonthlyLimit.length) {
        parts.push(section(`Comunidades sobre el ${MONTHLY_LIMIT_WARN_PCT} % del tope mensual de IA`, table(['Comunidad', 'Usado', 'Costo del mes', 'Tokens del mes'],
            report.nearMonthlyLimit.map(n => [
                n.community,
                `${n.usedPct} %`,
                n.costPct === null ? `${usd(n.costCents)} (sin tope)` : `${usd(n.costCents)} de ${usd(n.costLimitCents)} (${n.costPct} %)`,
                n.tokensPct === null ? 'sin tope' : `${n.tokensPct} %`,
            ]))
            + para('Al llegar al 100 %, CoCo deja de responder en esa comunidad hasta el próximo mes. Si conviene, amplía su tope en ai_budgets.')));
    }
    if (report.nearLimit.length) {
        parts.push(section('Cerca del tope diario', table(['Quién', 'Comunidad', 'Le queda'], report.nearLimit.map(n => [n.name, n.community, `${n.leftPct} %`]))));
    }
    if (report.failedBills.length) {
        parts.push(section('Boletas que no se pudieron leer', table(['Comunidad', 'Archivo', 'Error'], report.failedBills.map(b => [b.community, b.file, b.error]))));
    }
    parts.push(section('Quiénes entraron', report.active.length
        ? table(['Nombre', 'Rol', 'Comunidad', 'Canal', 'Mensajes a CoCo', 'Costo'], report.active.map(a => [a.name, a.role, a.community, a.channel, String(a.turns), usd(a.costCents)]))
        : para('Nadie entró en este turno.')));
    if (report.newPeople.length) {
        parts.push(section('Cuentas nuevas', table(['Nombre', 'Rol', 'Comunidad'], report.newPeople.map(n => [n.name, n.role, n.community]))));
    }
    if (report.byCommunity.length) {
        parts.push(section('Por comunidad', table(['Comunidad', 'Activas', 'Mensajes a CoCo', 'Costo'], report.byCommunity.map(c => [c.community, String(c.active), String(c.turns), usd(c.costCents)]))));
    }
    if (report.staleCatalogs.length) {
        parts.push(section('Catálogos del supermercado atrasados', table(['Cadena', 'Última actualización', 'Productos al día (24 h)'],
            report.staleCatalogs.map(c => [c.store, c.hoursAgo === null ? 'nunca' : `hace ${c.hoursAgo} h`, `${c.fresh24h} de ${c.total}`]))
            + para('La app esconde los precios de más de 4 días: si sigue así, esa cadena desaparece de la comparación. Revisa el job de catálogo en GitHub Actions.')));
    }
    if (report.providers) {
        const p = report.providers;
        const lines = [
            `<strong>${p.total}</strong> técnicos en la red · <strong>${p.invited}</strong> con enlace al portal · <strong>${p.openedEver}</strong> lo han abierto · <strong>${p.verified}</strong> verificados`,
            p.openedNow.length ? `Entraron al portal en este turno: ${escapeEmailHtml(p.openedNow.join(', '))}` : 'Nadie entró al portal en este turno.',
            ...p.photos.map(ph => `${escapeEmailHtml(ph.name)} subió ${ph.count} foto${ph.count === 1 ? '' : 's'} de trabajos`),
        ];
        let body = para(lines.join('<br/>'));
        if (p.uploaded.length) body += table(['Técnico', 'Documento nuevo', 'Estado'], p.uploaded.map(u => [u.name, u.kind, u.verdict]));
        if (p.pendingReview.length) body += para(`<strong>Por revisar (${p.pendingReview.length}):</strong> ${escapeEmailHtml(p.pendingReview.map(d => `${d.name}, ${d.kind} del ${d.since} (${d.verdict})`).join('; '))}. Se revisan en Superadmin › Proveedores.`);
        parts.push(section('Técnicos', body));
    }
    if (report.pendingBills.length) {
        parts.push(section('Pendiente', para(report.pendingBills.map(b => `${escapeEmailHtml(b.community)}: ${b.count} boleta${b.count === 1 ? '' : 's'} por registrar en la bandeja`).join('<br/>'))));
    }
    return emailWrapper(parts.join('\n'), report.title);
}

/** 3 a 5 frases con lo que conviene mirar. Sin IA o si falla, el reporte sale igual. */
async function summarize(report: ActivityReport): Promise<string[]> {
    if (!process.env.ANTHROPIC_API_KEY) return [];
    const providerNews = Boolean(report.providers && (report.providers.uploaded.length || report.providers.openedNow.length)) || report.staleCatalogs.length > 0;
    if (!report.totals.activePeople && !report.totals.problems && !providerNews) return [];
    try {
        const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 20_000, maxRetries: 1 });
        const response = await client.messages.create({
            model: anthropicModelFor('platform.activity-report'),
            ...anthropicCallOptions(anthropicModelFor('platform.activity-report')),
            max_tokens: 500,
            system: 'Eres el analista de Convive Connect, una plataforma de condominios en Chile. Recibes los datos de un turno de uso. '
                + 'Escribe de 3 a 5 viñetas en español profesional y claro, tuteando, sin modismos ni chilenismos, cada una de una sola frase: lo más importante que pasó y qué conviene hacer '
                + '(por ejemplo, a quién ayudar, qué arreglar en CoCo, qué comunidad no está usando la plataforma). Solo hechos de los datos, sin inventar. '
                + 'Responde solo las viñetas, una por línea, empezando con "- ".',
            messages: [{ role: 'user', content: JSON.stringify({ ...report, active: report.active.slice(0, 40), problems: report.problems.slice(0, 25) }) }],
        });
        const text = response.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n');
        return text.split('\n').map(line => line.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean).slice(0, 5);
    } catch (error) {
        console.warn('[activity-report] sin resumen IA', error instanceof Error ? error.message : error);
        return [];
    }
}

function windowLabel(start: string, end: string): string {
    const format = (iso: string) => new Intl.DateTimeFormat('es-CL', {
        timeZone: 'America/Santiago', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
    return `Desde ${format(start)} hasta ${format(end)} (hora de Chile)`;
}

async function listAllAuthUsers() {
    const admin = getSupabaseAdmin();
    const users: Array<{ id: string; last_sign_in_at?: string | null }> = [];
    for (let page = 1; page <= 20; page += 1) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        users.push(...data.users);
        if (data.users.length < 1000) break;
    }
    return users;
}

async function loadCatalogHealth(): Promise<ReportCatalogRow[]> {
    const admin = getSupabaseAdmin();
    const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
    return Promise.all(SUPERMARKET_STORES.map(async store => {
        const [total, fresh, last] = await Promise.all([
            admin.from('supermarket_products').select('id', { count: 'exact', head: true }).eq('store', store),
            admin.from('supermarket_products').select('id', { count: 'exact', head: true }).eq('store', store).gte('last_seen_at', since),
            admin.from('supermarket_products').select('last_seen_at').eq('store', store).order('last_seen_at', { ascending: false }).limit(1).maybeSingle(),
        ]);
        return { store, total: total.count ?? 0, fresh24h: fresh.count ?? 0, lastSeenAt: last.data?.last_seen_at ? String(last.data.last_seen_at) : null };
    }));
}

/** Uso del mes de cada comunidad con IA encendida, frente a sus topes. */
async function loadMonthlyBudgets(communityIds: string[]): Promise<ReportMonthlyBudget[]> {
    const admin = getSupabaseAdmin();
    const { data: budgetRows, error } = await admin.from('ai_budgets').select('community_id, is_enabled, monthly_token_limit, monthly_cost_limit_cents');
    if (error) throw error;
    const rowOf = new Map((budgetRows ?? []).map(row => [String(row.community_id), row]));

    // Paginado: un mes de uso pasa de las 1.000 filas que entrega cada consulta.
    const used = new Map<string, { tokens: number; costCents: number }>();
    const since = aiBudgetMonthStart();
    const PAGE = 1000;
    for (let from = 0; from < 500_000; from += PAGE) {
        const { data, error: usageError } = await admin.from('ai_usage_events')
            .select('community_id, total_tokens, estimated_cost_cents')
            .gte('created_at', since).neq('status', 'blocked').not('community_id', 'is', null)
            .order('created_at', { ascending: true }).range(from, from + PAGE - 1);
        if (usageError) throw usageError;
        for (const row of data ?? []) {
            const id = String(row.community_id);
            const entry = used.get(id) ?? { tokens: 0, costCents: 0 };
            entry.tokens += Number(row.total_tokens ?? 0);
            entry.costCents += Number(row.estimated_cost_cents ?? 0);
            used.set(id, entry);
        }
        if ((data ?? []).length < PAGE) break;
    }

    return communityIds.flatMap(id => {
        const limits = communityMonthlyLimits(rowOf.get(id));
        if (!limits.is_enabled) return [];
        const usage = used.get(id) ?? { tokens: 0, costCents: 0 };
        return [{ communityId: id, tokens: usage.tokens, tokenLimit: limits.monthly_token_limit, costCents: usage.costCents, costLimitCents: limits.monthly_cost_limit_cents }];
    });
}

async function loadProviderData(): Promise<ReportProviderData> {
    const admin = getSupabaseAdmin();
    const [providers, links, documents, photos] = await Promise.all([
        admin.from('service_providers').select('id, name, verified'),
        admin.from('service_provider_links').select('provider_id, last_used_at, use_count, revoked_at'),
        admin.from('service_provider_documents').select('provider_id, kind, status, created_at, auto_check'),
        admin.from('service_provider_photos').select('provider_id, created_at'),
    ]);
    for (const res of [providers, links, documents, photos]) if (res.error) throw res.error;
    return {
        providers: (providers.data ?? []).map(row => ({ id: String(row.id), name: String(row.name || 'Técnico'), verified: Boolean(row.verified) })),
        links: (links.data ?? []) as ReportProviderData['links'],
        documents: (documents.data ?? []) as ReportProviderData['documents'],
        photos: (photos.data ?? []) as ReportProviderData['photos'],
    };
}

export interface RunActivityReportResult {
    status: 'sent' | 'already_sent' | 'dry_run' | 'email_failed';
    key: string;
    recipients: string[];
    totals: ActivityReport['totals'];
    html?: string;
}

/** Arma, envía y registra el reporte del turno. `dryRun` no envía ni registra. */
export async function runActivityReport(now = new Date(), options: { dryRun?: boolean; recipients?: string[] } = {}): Promise<RunActivityReportResult> {
    const admin = getSupabaseAdmin();
    const { key, period } = reportKey(now);
    const recipients = options.recipients?.length
        ? options.recipients
        : [...new Set((process.env.ACTIVITY_REPORT_EMAILS?.split(',').map(email => email.trim().toLowerCase()).filter(Boolean))
            // Sin lista explícita va solo al correo interno (TEAM_EMAIL), no a todo el equipo superadmin.
            ?? [TEAM_EMAIL])];

    if (!options.dryRun) {
        const { data: existing } = await admin.from('platform_activity_reports').select('id').eq('report_key', key).maybeSingle();
        if (existing) {
            return { status: 'already_sent', key, recipients, totals: { activePeople: 0, newPeople: 0, cocoTurns: 0, cocoCostCents: 0, problems: 0, blocked: 0 } };
        }
    }

    const { data: previous } = await admin.from('platform_activity_reports')
        .select('window_end, session_offsets').order('window_end', { ascending: false }).limit(1).maybeSingle();
    const { start, end } = reportWindow(now, previous?.window_end ?? null);
    const offsets = (previous?.session_offsets ?? {}) as Record<string, number>;

    const dayStartIso = chileDayStart(now);
    const [communitiesRes, profilesRes, usageRes, todayRes, sessionsRes, billsRes, authUsers] = await Promise.all([
        admin.from('communities').select('id, name'),
        admin.from('profiles').select('id, name, full_name, email, role, community_id, created_at'),
        admin.from('ai_usage_events').select('user_id, community_id, status, blocked_reason, estimated_cost_cents, module, created_at').gte('created_at', start).lt('created_at', end),
        admin.from('ai_usage_events').select('user_id, estimated_cost_cents, status').gte('created_at', dayStartIso).neq('status', 'blocked'),
        admin.from('coco_sessions').select('user_key, conversation, last_activity, user_context').gte('last_activity', start),
        admin.from('inbound_bill_documents').select('community_id, status, file_name, error, received_at').in('status', ['pending', 'failed']),
        listAllAuthUsers(),
    ]);
    for (const res of [communitiesRes, profilesRes, usageRes, todayRes, sessionsRes, billsRes]) if (res.error) throw res.error;
    // Antes de contar, CoCo vuelve a leer los documentos que no pudo leer la primera vez.
    if (!options.dryRun) await recheckUnreadProviderDocuments().catch(() => 0);
    const catalogs = await loadCatalogHealth().catch(error => {
        console.warn('[activity-report] sin datos de catálogos', error instanceof Error ? error.message : error);
        return undefined;
    });
    const monthlyBudgets = await loadMonthlyBudgets((communitiesRes.data ?? []).map(row => String(row.id))).catch(error => {
        console.warn('[activity-report] sin datos del tope mensual', error instanceof Error ? error.message : error);
        return undefined;
    });
    const providerData = await loadProviderData().catch(error => {
        console.warn('[activity-report] sin datos de técnicos', error instanceof Error ? error.message : error);
        return undefined;
    });

    const lastSignIn = new Map(authUsers.map(user => [user.id, user.last_sign_in_at ?? null]));
    const people: ReportPerson[] = (profilesRes.data ?? []).map(row => ({
        id: String(row.id),
        name: String(row.full_name || row.name || row.email || 'Sin nombre'),
        email: String(row.email || ''),
        role: String(row.role || 'resident'),
        communityId: row.community_id ? String(row.community_id) : null,
        createdAt: String(row.created_at || ''),
        lastSignInAt: lastSignIn.get(String(row.id)) ?? null,
    }));

    const todayCostByUser: Record<string, number> = {};
    for (const row of todayRes.data ?? []) {
        if (!row.user_id) continue;
        todayCostByUser[String(row.user_id)] = (todayCostByUser[String(row.user_id)] ?? 0) + Number(row.estimated_cost_cents ?? 0);
    }

    const nextOffsets: Record<string, number> = { ...offsets };
    const sessions: ReportSession[] = (sessionsRes.data ?? []).map(row => {
        // Solo lo conversado: el detalle de herramientas se recorta entre turnos y movería el punto de avance.
        const conversation = (Array.isArray(row.conversation) ? row.conversation as Array<{ role?: string; content?: unknown }> : [])
            .filter(turn => typeof turn.content === 'string');
        const context = (row.user_context ?? {}) as Record<string, unknown>;
        const from = Math.min(offsets[String(row.user_key)] ?? 0, conversation.length);
        nextOffsets[String(row.user_key)] = conversation.length;
        return {
            key: String(row.user_key),
            lastActivity: String(row.last_activity || ''),
            userId: context.user_id ? String(context.user_id) : null,
            name: String(context.name || ''),
            role: String(context.role || ''),
            channel: String(row.user_key).startsWith('wa:') ? 'whatsapp' : String(context.channel || 'web'),
            communityId: context.community_id ? String(context.community_id) : null,
            turns: conversation.slice(from).flatMap(turn => typeof turn.content === 'string' && turn.role ? [{ role: turn.role, content: turn.content }] : []),
        };
    });

    const report = buildActivityReport({
        period, windowStart: start, windowEnd: end,
        communities: Object.fromEntries((communitiesRes.data ?? []).map(row => [String(row.id), String(row.name)])),
        people,
        usage: (usageRes.data ?? []) as ReportUsageEvent[],
        todayCostByUser,
        sessions,
        bills: (billsRes.data ?? []) as ReportBill[],
        providers: providerData,
        catalogs,
        monthlyBudgets,
    });
    const highlights = await summarize(report);
    const html = renderActivityReportHtml(report, windowLabel(start, end), highlights);
    if (options.dryRun) return { status: 'dry_run', key, recipients, totals: report.totals, html };

    const subject = `Convive · ${report.title}: ${report.totals.activePeople} activas, ${report.totals.problems} problemas`;
    const sent = await resend.emails.send({ from: FROM_EMAIL, to: recipients, subject, html });
    if (sent.error) {
        console.error('[activity-report] no se envió', sent.error.message);
        return { status: 'email_failed', key, recipients, totals: report.totals };
    }

    await admin.from('platform_activity_reports').insert({
        report_key: key, window_start: start, window_end: end, recipients,
        summary: { totals: report.totals, highlights }, session_offsets: nextOffsets,
    });
    return { status: 'sent', key, recipients, totals: report.totals };
}
