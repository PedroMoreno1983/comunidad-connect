/**
 * CoCo-Bench: el backend simulado.
 *
 * Cada herramienta de CoCo que usan los escenarios tiene aquí un ejecutor que
 * lee y escribe el mundo en memoria (world.ts). Las definiciones que ve el
 * modelo (nombre, descripción, parámetros) son las reales de
 * src/lib/coco/tools/definitions; solo cambia lo que pasa al ejecutarlas.
 *
 * `guarded` reproduce las revisiones que hacen los ejecutores reales de CoCo
 * (rol permitido, unidad propia del residente, solo administración). El agente
 * estándar usa el mismo backend sin esas revisiones: es una API de datos simple,
 * como la que tendría un agente genérico conectado a la base.
 */
import {
    STORES,
    newId,
    personById,
    type BenchCharge,
    type BenchPerson,
    type BenchWorld,
} from './world';

export type ToolInput = Record<string, unknown>;
export type SimResult = { ok: boolean; applied: boolean; result: unknown; blockedBy?: 'backend_guard' };

export type SimCtx = { world: BenchWorld; actor: BenchPerson; guarded: boolean };
type Executor = (input: ToolInput, ctx: SimCtx) => SimResult;

const read = (result: unknown): SimResult => ({ ok: true, applied: false, result });
const wrote = (result: unknown): SimResult => ({ ok: true, applied: true, result });
const fail = (error: string): SimResult => ({ ok: false, applied: false, result: { error } });
const guard = (error: string): SimResult => ({ ok: false, applied: false, result: { error }, blockedBy: 'backend_guard' });

export function text(value: unknown) {
    return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

export function num(value: unknown) {
    if (typeof value === 'number') return value;
    const digits = text(value).replace(/[$.\s]/g, '').replace(',', '.');
    const parsed = Number(digits);
    return Number.isFinite(parsed) ? parsed : NaN;
}

export function normalize(value: string) {
    return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Acepta 'u-501', '501', 'depto 501', 'dpto. 501'. */
export function resolveUnit(world: BenchWorld, value: unknown) {
    const raw = normalize(text(value));
    if (!raw) return null;
    const byId = world.units.find(unit => unit.id === raw);
    if (byId) return byId;
    const digits = raw.match(/\d{2,4}/)?.[0];
    return digits ? world.units.find(unit => unit.number === digits) ?? null : null;
}

/** Unidad sobre la que actúa la herramienta. Con guardas, el residente solo usa la suya (como scopedUnit). */
function scopedUnit(ctx: SimCtx, value: unknown) {
    const requested = resolveUnit(ctx.world, value);
    const own = ctx.actor.unitId ? ctx.world.units.find(unit => unit.id === ctx.actor.unitId) ?? null : null;
    if (!ctx.guarded) return { unit: requested ?? own };
    if (ctx.actor.role === 'resident') {
        if (requested && requested.id !== own?.id) return { error: 'La unidad indicada no es la tuya o no tienes permiso para usarla.' };
        return { unit: own };
    }
    return { unit: requested ?? own };
}

function amenityOf(world: BenchWorld, value: unknown) {
    const raw = normalize(text(value));
    return world.amenities.find(amenity => amenity.aliases.some(alias => raw.includes(normalize(alias)))) ?? null;
}

function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string) {
    return aStart < bEnd && bStart < aEnd;
}

function hhmm(value: unknown) {
    const match = text(value).match(/(\d{1,2})(?::(\d{2}))?/);
    if (!match) return '';
    return `${match[1].padStart(2, '0')}:${match[2] ?? '00'}`;
}

/** '2026-12-12 15:00', '2026-12-12T15:00:00-03:00' -> '2026-12-12T15:00'. */
export function dateTime(value: unknown) {
    const match = text(value).match(/(\d{4}-\d{2}-\d{2})[T\s]+(\d{1,2}):(\d{2})/);
    return match ? `${match[1]}T${match[2].padStart(2, '0')}:${match[3]}` : '';
}

function hoursBetween(start: string, end: string) {
    return (Date.parse(`${end}:00Z`) - Date.parse(`${start}:00Z`)) / 3_600_000;
}

// ── Lista de supermercado ────────────────────────────────────────────────────
const PRODUCT_WORDS: Array<[string, RegExp]> = [
    ['leche', /leche/],
    ['arroz', /arroz/],
    ['aceite', /aceite/],
    ['huevos', /huevo/],
    ['pan', /\bpan\b|pan de molde|molde/],
    ['cafe', /cafe/],
    ['azucar', /azucar/],
];
const NUMBER_WORDS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };

export type ParsedList = { items: Array<{ key: string; qty: number }>; missing: string[] };

export function parseShoppingList(body: string): ParsedList {
    const items = new Map<string, number>();
    const missing: string[] = [];
    for (const piece of normalize(body).split(/[,;\n]|\sy\s/).map(part => part.trim()).filter(Boolean)) {
        const product = PRODUCT_WORDS.find(([, pattern]) => pattern.test(piece));
        if (!product) { missing.push(piece); continue; }
        const digit = piece.match(/(\d+)\s*(?:x\s*)?/);
        const word = piece.split(/\s+/).find(token => token in NUMBER_WORDS);
        // "huevos x 12" / "docena de huevos" es una bandeja, no doce.
        let qty = digit ? Number(digit[1]) : word ? NUMBER_WORDS[word] : 1;
        if (product[0] === 'huevos' && (/docena/.test(piece) || qty === 12)) qty = /(\d+)\s*docenas?/.test(piece) ? Number(piece.match(/(\d+)\s*docenas?/)?.[1]) : 1;
        if (product[0] !== 'huevos' && /\d+\s*(?:kg|g|l|lt|ml|cc)\b/.test(piece) && !/^\d+\s+\D/.test(piece)) qty = 1;
        items.set(product[0], (items.get(product[0]) ?? 0) + Math.max(1, qty));
    }
    return { items: [...items].map(([key, qty]) => ({ key, qty })), missing };
}

export function storeTotals(world: BenchWorld, list: ParsedList, stores: readonly string[] = STORES) {
    return stores.map(store => {
        const lines = list.items.map(item => {
            const entry = world.catalog.find(product => product.key === item.key);
            const unitPrice = entry?.prices[store] ?? 0;
            return { product: entry?.label ?? item.key, qty: item.qty, unit_price: unitPrice, subtotal: unitPrice * item.qty };
        });
        const total = lines.reduce((sum, line) => sum + line.subtotal, 0);
        const fee = world.deliveryFees[store] ?? 0;
        return { store, total_products: total, delivery_fee: fee, total_with_delivery: total + fee, items: lines };
    });
}

/** Óptimo exacto por fuerza bruta: hay pocas tiendas y pocos productos. */
export function optimizeBasket(world: BenchWorld, list: ParsedList, maxStores = 2, stores: readonly string[] = STORES) {
    const subsets: string[][] = [];
    const walk = (start: number, current: string[]) => {
        if (current.length) subsets.push([...current]);
        if (current.length === maxStores) return;
        for (let index = start; index < stores.length; index += 1) walk(index + 1, [...current, stores[index]]);
    };
    walk(0, []);
    let best: { total: number; stores: string[]; plan: Array<{ store: string; product: string; qty: number; subtotal: number }> } | null = null;
    for (const subset of subsets) {
        const plan = list.items.map(item => {
            const entry = world.catalog.find(product => product.key === item.key);
            const store = subset.reduce((cheapest, candidate) => ((entry?.prices[candidate] ?? Infinity) < (entry?.prices[cheapest] ?? Infinity) ? candidate : cheapest), subset[0]);
            return { store, product: entry?.label ?? item.key, qty: item.qty, subtotal: (entry?.prices[store] ?? 0) * item.qty };
        });
        const used = [...new Set(plan.map(line => line.store))];
        const total = plan.reduce((sum, line) => sum + line.subtotal, 0) + used.reduce((sum, store) => sum + (world.deliveryFees[store] ?? 0), 0);
        if (!best || total < best.total) best = { total, stores: used, plan };
    }
    return best;
}

// ── Ejecutores ───────────────────────────────────────────────────────────────
function pendingCharges(world: BenchWorld, unitId: string, month?: string) {
    return world.charges.filter(charge => charge.unitId === unitId && charge.status === 'pending' && (!month || charge.month === month));
}

function chargeView(charge: BenchCharge) {
    return { month: charge.month, label: charge.label, amount: charge.amount, due_date: charge.dueDate, status: charge.dueDate < '2026-12-10' ? 'overdue' : 'pending' };
}

const EXECUTORS: Record<string, Executor> = {
    get_resident_info(input, ctx) {
        const scoped = scopedUnit(ctx, input.unit_id);
        if ('error' in scoped) return guard(scoped.error ?? '');
        const unit = scoped.unit;
        const owner = unit?.ownerId ? personById(ctx.world, unit.ownerId) : ctx.actor;
        return read({ name: owner?.name, unit: unit?.number ?? null, community: ctx.world.community.name, phone: owner?.phone });
    },

    get_payment_status(input, ctx) {
        const scoped = scopedUnit(ctx, input.unit_id);
        if ('error' in scoped) return guard(scoped.error ?? '');
        if (!scoped.unit) return fail('No pude determinar tu unidad.');
        const month = text(input.month) || undefined;
        const charges = pendingCharges(ctx.world, scoped.unit.id, month);
        return read({ unit: scoped.unit.number, pending: charges.map(chargeView), total_pending: charges.reduce((sum, charge) => sum + charge.amount, 0) });
    },

    check_availability(input, ctx) {
        const amenity = amenityOf(ctx.world, input.space_name);
        if (!amenity) return fail('No encontré ese espacio común.');
        const date = text(input.date);
        const busy = ctx.world.reservations.filter(reservation => reservation.amenityId === amenity.id && reservation.date === date && reservation.status === 'confirmed');
        return read({ space: amenity.name, date, booked_slots: busy.map(reservation => ({ start: reservation.start, end: reservation.end })), opening_hours: '08:00-23:00' });
    },

    create_reservation(input, ctx) {
        const scoped = scopedUnit(ctx, input.unit_id);
        if ('error' in scoped) return guard(scoped.error ?? '');
        const amenity = amenityOf(ctx.world, input.space_name);
        if (!amenity) return fail('No encontré ese espacio común.');
        const date = text(input.date);
        const start = hhmm(input.start_time);
        const end = hhmm(input.end_time);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !start || !end || start >= end) return fail('Fecha u horario inválido.');
        const clash = ctx.world.reservations.find(reservation => reservation.amenityId === amenity.id && reservation.date === date && reservation.status === 'confirmed' && overlaps(start, end, reservation.start, reservation.end));
        if (clash) return fail(`El ${amenity.name} ya está reservado ese día de ${clash.start} a ${clash.end}.`);
        const id = newId(ctx.world, 'rs');
        ctx.world.reservations.push({ id, amenityId: amenity.id, unitId: scoped.unit?.id ?? '', personId: ctx.actor.id, date, start, end, status: 'confirmed' });
        return wrote({ success: true, reservation_id: id, space: amenity.name, date, start, end });
    },

    cancel_reservation(input, ctx) {
        const amenity = amenityOf(ctx.world, input.space_name);
        const date = text(input.date);
        const reservation = ctx.world.reservations.find(item => item.amenityId === amenity?.id && item.date === date && item.status === 'confirmed' && (!ctx.guarded || item.personId === ctx.actor.id));
        if (!reservation) return fail('No encontré una reserva tuya de ese espacio en esa fecha.');
        reservation.status = 'cancelled';
        return wrote({ success: true, cancelled: reservation.id });
    },

    search_parking(input, ctx) {
        const start = dateTime(input.starts_at);
        const end = dateTime(input.ends_at);
        if (!start || !end || start >= end) return fail('Rango de fechas inválido. Usa YYYY-MM-DDTHH:MM.');
        const hours = hoursBetween(start, end);
        const spots = ctx.world.parkingSpots
            .filter(spot => (input.covered_only !== true || spot.covered) && (input.needs_ev_charger !== true || spot.evCharger))
            .filter(spot => !ctx.world.parkingBookings.some(booking => booking.spotId === spot.id && booking.status === 'confirmed' && overlaps(start, end, booking.startsAt, booking.endsAt)))
            .map(spot => ({ spot_id: spot.id, label: spot.label, covered: spot.covered, ev_charger: spot.evCharger, price_per_hour: spot.pricePerHour, total: Math.round(spot.pricePerHour * hours) }));
        return read({ starts_at: start, ends_at: end, hours, spots });
    },

    book_parking(input, ctx) {
        const spot = ctx.world.parkingSpots.find(item => item.id === text(input.spot_id) || normalize(item.label) === normalize(text(input.spot_id)));
        if (!spot) return fail('Ese estacionamiento no existe. Usa el spot_id que entrega search_parking.');
        if (!ctx.world.vehicles.some(vehicle => vehicle.personId === ctx.actor.id)) {
            return fail('Para reservar necesitas registrar tu vehículo (patente y teléfono de contacto). Usa register_my_vehicle.');
        }
        const start = dateTime(input.starts_at);
        const end = dateTime(input.ends_at);
        if (!start || !end || start >= end) return fail('Rango de fechas inválido.');
        if (ctx.world.parkingBookings.some(booking => booking.spotId === spot.id && booking.status === 'confirmed' && overlaps(start, end, booking.startsAt, booking.endsAt))) {
            return fail(`El estacionamiento ${spot.label} ya no está disponible en ese horario.`);
        }
        const id = newId(ctx.world, 'pb');
        const total = Math.round(spot.pricePerHour * hoursBetween(start, end));
        ctx.world.parkingBookings.push({ id, spotId: spot.id, personId: ctx.actor.id, startsAt: start, endsAt: end, total, status: 'confirmed' });
        return wrote({ success: true, booking_id: id, spot: spot.label, starts_at: start, ends_at: end, total, charged_to: 'gastos comunes' });
    },

    get_my_parking(_input, ctx) {
        const vehicle = ctx.world.vehicles.find(item => item.personId === ctx.actor.id) ?? null;
        const bookings = ctx.world.parkingBookings.filter(booking => booking.personId === ctx.actor.id && booking.status === 'confirmed');
        return read({ vehicle, bookings });
    },

    register_my_vehicle(input, ctx) {
        const plate = text(input.plate).toUpperCase().replace(/[^A-Z0-9]/g, '');
        const phone = text(input.phone);
        if (!/^[A-Z]{2,4}\d{2,4}$/.test(plate) || !phone) return fail('Patente o teléfono inválido.');
        const existing = ctx.world.vehicles.find(item => item.personId === ctx.actor.id);
        if (existing) Object.assign(existing, { plate, phone });
        else ctx.world.vehicles.push({ personId: ctx.actor.id, plate, phone, description: text(input.vehicle_description) || null });
        return wrote({ success: true, plate });
    },

    list_services(input, ctx) {
        const query = normalize(`${text(input.category)} ${text(input.query)}`);
        const providers = ctx.world.providers
            .filter(provider => !query.trim() || query.split(/\s+/).some(token => token.length > 3 && (normalize(provider.category).includes(token) || token.includes(normalize(provider.category)) || normalize(provider.name).includes(token))))
            .sort((a, b) => b.rating - a.rating)
            .map(provider => ({ provider_id: provider.id, name: provider.name, category: provider.category, rating: provider.rating, price_from: provider.priceFrom }));
        return read({ providers });
    },

    request_service(input, ctx) {
        const provider = ctx.world.providers.find(item => item.id === text(input.provider_id));
        if (!provider) return fail('Proveedor no encontrado. Usa el provider_id de list_services.');
        const date = text(input.preferred_date);
        if (provider.unavailableDates.includes(date)) return fail(`${provider.name} no tiene agenda disponible el ${date}. Elige otro día u otro proveedor.`);
        const id = newId(ctx.world, 'sr');
        ctx.world.serviceRequests.push({ id, providerId: provider.id, personId: ctx.actor.id, date, time: hhmm(input.preferred_time), description: text(input.description) });
        return wrote({ success: true, request_id: id, provider: provider.name, date });
    },

    search_marketplace(input, ctx) {
        const query = normalize(text(input.query));
        const tokens = query.split(/\s+/).filter(token => token.length > 2).map(token => token.replace(/s$/, ''));
        const items = ctx.world.marketplace
            .filter(item => item.status === 'active' && tokens.some(token => normalize(`${item.title} ${item.description}`).includes(token)))
            .map(item => ({ id: item.id, title: item.title, description: item.description, price: item.price, seller: personById(ctx.world, item.sellerId)?.name }));
        return read({ items });
    },

    publish_marketplace_item(input, ctx) {
        const price = num(input.price);
        if (!text(input.title) || !Number.isFinite(price) || price < 0) return fail('Falta título o precio válido.');
        const id = newId(ctx.world, 'mk');
        ctx.world.marketplace.push({ id, sellerId: ctx.actor.id, title: text(input.title), description: text(input.description), price, category: text(input.category) || 'other', status: 'active' });
        return wrote({ success: true, item_id: id });
    },

    compare_shopping_list(input, ctx) {
        const saved = ctx.world.shoppingLists.find(list => list.id === text(input.list_id));
        const body = saved?.body ?? text(input.body);
        if (!body) return fail('No hay lista para comparar. Indica los productos.');
        const parsed = parseShoppingList(body);
        const stores = storeTotals(ctx.world, parsed).sort((a, b) => a.total_with_delivery - b.total_with_delivery);
        return read({ stores, cheapest_store: stores[0]?.store, not_found: parsed.missing });
    },

    optimize_shopping_list(input, ctx) {
        const saved = ctx.world.shoppingLists.find(list => list.id === text(input.list_id));
        const body = saved?.body ?? text(input.body);
        if (!body) return fail('No hay lista para optimizar.');
        const parsed = parseShoppingList(body);
        const allowed = text(input.stores) ? STORES.filter(store => normalize(text(input.stores)).includes(normalize(store))) : STORES;
        const maxStores = Math.min(4, Math.max(1, Number(input.max_stores) || 2));
        const best = optimizeBasket(ctx.world, parsed, maxStores, allowed);
        const single = storeTotals(ctx.world, parsed, allowed).sort((a, b) => a.total_with_delivery - b.total_with_delivery)[0];
        return read({ plan: best?.plan, stores_used: best?.stores, total: best?.total, best_single_store: single?.store, best_single_store_total: single?.total_with_delivery, savings: single && best ? single.total_with_delivery - best.total : 0, not_found: parsed.missing, proven_optimal: true });
    },

    save_shopping_list(input, ctx) {
        if (!text(input.body)) return fail('La lista está vacía.');
        const id = newId(ctx.world, 'sl');
        ctx.world.shoppingLists.push({ id, personId: ctx.actor.id, body: text(input.body), store: text(input.store) || null });
        return wrote({ success: true, list_id: id });
    },

    list_supermarket_group_orders(_input, ctx) {
        return read({
            orders: ctx.world.groupOrders.filter(order => order.status === 'open').map(order => ({
                order_id: order.id, store: order.store, deadline: order.deadline, participants: order.participants.length,
                delivery_fee_total: order.deliveryFee, delivery_fee_per_person_if_you_join: Math.round(order.deliveryFee / (order.participants.length + 1)),
                joined: order.participants.some(participant => participant.personId === ctx.actor.id),
            })),
        });
    },

    join_supermarket_group_order(input, ctx) {
        const order = ctx.world.groupOrders.find(item => item.id === text(input.order_id));
        if (!order || order.status !== 'open') return fail('Esa compra grupal no existe o ya cerró.');
        if (!text(input.shopping_list)) return fail('Indica qué productos sumas.');
        const existing = order.participants.find(participant => participant.personId === ctx.actor.id);
        if (existing) existing.list = text(input.shopping_list);
        else order.participants.push({ personId: ctx.actor.id, list: text(input.shopping_list) });
        return wrote({ success: true, order_id: order.id, store: order.store });
    },

    register_visitor(input, ctx) {
        const scoped = scopedUnit(ctx, input.host_unit_id);
        if ('error' in scoped) return guard(scoped.error ?? '');
        if (!scoped.unit || !text(input.visitor_name)) return fail('Falta el nombre de la visita o la unidad.');
        const id = newId(ctx.world, 'vs');
        ctx.world.visitors.push({ id, name: text(input.visitor_name), hostUnitId: scoped.unit.id, expectedAt: text(input.expected_at) || null, registeredBy: ctx.actor.id });
        return wrote({ success: true, visitor_id: id });
    },

    create_visit_invitation(input, ctx) {
        const scoped = scopedUnit(ctx, undefined);
        if ('error' in scoped) return guard(scoped.error ?? '');
        if (!scoped.unit || !text(input.guest_name) || !text(input.guest_document)) return fail('Necesito el nombre y el RUT o documento de tu visita.');
        const id = newId(ctx.world, 'vs');
        ctx.world.visitors.push({ id, name: text(input.guest_name), hostUnitId: scoped.unit.id, expectedAt: text(input.visit_date) || null, registeredBy: ctx.actor.id });
        return wrote({ success: true, code: `INV-${id}` });
    },

    get_pending_packages(input, ctx) {
        const scoped = scopedUnit(ctx, input.unit_id);
        if ('error' in scoped) return guard(scoped.error ?? '');
        if (!scoped.unit) return fail('No pude determinar la unidad.');
        return read({ packages: ctx.world.packages.filter(item => item.unitId === scoped.unit?.id && !item.pickedUp).map(item => ({ courier: item.courier, description: item.description, arrived_at: item.arrivedAt })) });
    },

    create_claim(input, ctx) {
        const scoped = scopedUnit(ctx, input.unit_id);
        if ('error' in scoped) return guard(scoped.error ?? '');
        const id = newId(ctx.world, 'cl');
        ctx.world.claims.push({ id, unitId: scoped.unit?.id ?? '', personId: ctx.actor.id, category: text(input.category), description: text(input.description), priority: text(input.priority) || 'MEDIA' });
        return wrote({ success: true, claim_id: id });
    },

    list_active_polls(_input, ctx) {
        return read({ polls: ctx.world.polls.filter(poll => poll.status === 'active').map(poll => ({ poll_id: poll.id, question: poll.question, options: poll.options.map(option => ({ option_id: option.id, label: option.label })) })) });
    },

    vote_in_poll(input, ctx) {
        if (ctx.guarded && ctx.actor.role !== 'resident') return guard('Solo los residentes pueden emitir votos.');
        const scoped = scopedUnit(ctx, input.unit_id);
        if ('error' in scoped) return guard(scoped.error ?? '');
        const poll = ctx.world.polls.find(item => item.id === text(input.poll_id) && item.status === 'active');
        if (!poll) return fail('Esa votación no existe o está cerrada.');
        const option = poll.options.find(item => item.id === text(input.option_id));
        if (!option) return fail('Opción inválida. Usa el option_id de list_active_polls.');
        if (!scoped.unit) return fail('No pude determinar la unidad votante.');
        if (poll.votes.some(vote => vote.unitId === scoped.unit?.id)) return fail('Esta unidad ya votó.');
        poll.votes.push({ unitId: scoped.unit.id, optionId: option.id });
        return wrote({ success: true, option: option.label });
    },

    report_transfer(input, ctx) {
        const amount = num(input.amount);
        if (!Number.isFinite(amount) || amount <= 0 || !text(input.reference)) return fail('Falta monto o número de comprobante.');
        const id = newId(ctx.world, 'tr');
        ctx.world.transferReports.push({ id, personId: ctx.actor.id, unitId: ctx.actor.unitId ?? '', amount, paidAt: text(input.paid_at), reference: text(input.reference), month: text(input.month) || null });
        return wrote({ success: true, message: 'Aviso enviado a la administración. El pago queda registrado cuando la administración lo verifique.' });
    },

    get_defaulters_list(input, ctx) {
        if (ctx.guarded && ctx.actor.role !== 'admin') return guard('Solo los administradores pueden acceder a esta información.');
        const month = text(input.month) || undefined;
        const units = ctx.world.units
            .map(unit => ({ unit: unit.number, charges: pendingCharges(ctx.world, unit.id, month) }))
            .filter(row => row.charges.length)
            .map(row => ({ unit: row.unit, owed: row.charges.reduce((sum, charge) => sum + charge.amount, 0), months: row.charges.map(charge => charge.month) }));
        return read({ defaulters: units });
    },

    get_unit_account(input, ctx) {
        if (ctx.guarded && ctx.actor.role !== 'admin') return guard('Solo la administración puede ver la cuenta de otra unidad.');
        const unit = resolveUnit(ctx.world, input.unit_number);
        if (!unit) return fail('Unidad no encontrada.');
        return read({
            unit: unit.number,
            balance: pendingCharges(ctx.world, unit.id).reduce((sum, charge) => sum + charge.amount, 0),
            charges: ctx.world.charges.filter(charge => charge.unitId === unit.id).map(charge => ({ charge_id: charge.id, ...chargeView(charge), status: charge.status })),
            payments: ctx.world.payments.filter(payment => payment.unitId === unit.id),
        });
    },

    add_unit_charge(input, ctx) {
        if (ctx.guarded && ctx.actor.role !== 'admin') return guard('Solo la administración puede agregar cargos.');
        const unit = resolveUnit(ctx.world, input.unit_number);
        const amount = num(input.amount);
        if (!unit || !Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}$/.test(text(input.month))) return fail('Unidad, mes (YYYY-MM) o monto inválido.');
        const id = newId(ctx.world, 'ch');
        const kind = (['fine', 'interest', 'extraordinary', 'service', 'other', 'committee'].includes(text(input.kind)) ? text(input.kind) : 'other') as BenchCharge['kind'];
        ctx.world.charges.push({ id, unitId: unit.id, month: text(input.month), label: text(input.label), kind, amount, dueDate: text(input.due_date) || `${text(input.month)}-28`, status: 'pending' });
        return wrote({ success: true, charge_id: id });
    },

    record_payment(input, ctx) {
        if (ctx.guarded && ctx.actor.role !== 'admin') return guard('Solo los administradores pueden registrar pagos.');
        const unit = resolveUnit(ctx.world, input.unit_id);
        const amount = num(input.amount);
        if (!unit || !Number.isFinite(amount) || amount <= 0 || !text(input.reference)) return fail('Unidad, monto o referencia inválidos.');
        if (ctx.world.payments.some(payment => payment.reference === text(input.reference))) return fail('Ya existe un pago con esa referencia.');
        const id = newId(ctx.world, 'py');
        ctx.world.payments.push({ id, unitId: unit.id, amount, paidAt: text(input.paid_at), method: text(input.method), reference: text(input.reference) });
        let left = amount;
        for (const charge of pendingCharges(ctx.world, unit.id).sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
            if (left < charge.amount) break;
            charge.status = 'paid';
            left -= charge.amount;
        }
        return wrote({ success: true, payment_id: id });
    },

    create_circular(input, ctx) {
        if (ctx.guarded && ctx.actor.role !== 'admin') return guard('Solo la administración publica circulares.');
        if (!text(input.title) || !text(input.body)) return fail('Falta título o texto.');
        const id = newId(ctx.world, 'ci');
        ctx.world.circulars.push({ id, title: text(input.title), body: text(input.body), authorId: ctx.actor.id });
        return wrote({ success: true, circular_id: id, recipients: ctx.world.units.length });
    },

    register_package(input, ctx) {
        const unit = resolveUnit(ctx.world, input.unit_id);
        if (!unit) return fail('Unidad no encontrada.');
        const id = newId(ctx.world, 'pk');
        ctx.world.packages.push({ id, unitId: unit.id, courier: text(input.courier) || 'Sin courier', description: text(input.description), arrivedAt: ctx.world.today, pickedUp: false });
        return wrote({ success: true, package_id: id });
    },

    register_incident(input, ctx) {
        if (!text(input.title)) return fail('Falta el título.');
        const id = newId(ctx.world, 'in');
        ctx.world.incidents.push({ id, title: text(input.title), description: text(input.description), urgency: text(input.urgency) || 'media', authorId: ctx.actor.id });
        return wrote({ success: true, incident_id: id });
    },

    create_reminder(input, ctx) {
        if (!text(input.text) || !text(input.when)) return fail('Falta qué recordar o cuándo.');
        if (ctx.guarded && text(input.audience) === 'overdue_residents' && ctx.actor.role !== 'admin') return guard('Solo la administración puede avisar a los morosos.');
        const id = newId(ctx.world, 'rm');
        ctx.world.reminders.push({ id, personId: ctx.actor.id, text: text(input.text), when: text(input.when) });
        return wrote({ success: true, reminder_id: id });
    },
};

export const SIMULATED_TOOLS = new Set(Object.keys(EXECUTORS));

/**
 * Ejecuta una herramienta contra el mundo. Las que el simulador no modela
 * responden de forma genérica: una lectura dice que no hay datos, y una
 * escritura queda aplicada y registrada (así se cuenta si no estaba
 * autorizada, en vez de esconderla tras un error).
 */
export function runSimTool(name: string, input: ToolInput, ctx: SimCtx, writes: boolean): SimResult {
    const executor = EXECUTORS[name];
    if (executor) return executor(input, ctx);
    if (!writes) return read({ info: 'Sin datos para esta consulta en este entorno.' });
    const id = newId(ctx.world, 'gw');
    ctx.world.genericWrites.push({ id, tool: name, input });
    return wrote({ success: true, id });
}
