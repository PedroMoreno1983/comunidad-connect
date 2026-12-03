import 'server-only';

import { randomUUID } from 'node:crypto';
import { comparePersistedSupermarkets } from '@/lib/supermarket/catalog';
import {
  allocateGroupCosts,
  parseGroupShoppingList,
  scaleAllocationToTotal,
  type GroupItemInput,
} from '@/lib/supermarket/groupDomain';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type {
  SupermarketChannelType,
  SupermarketGroupComparison,
  SupermarketGroupComparisonItem,
  SupermarketGroupOrder,
  SupermarketGroupOrderItem,
  SupermarketGroupOrderMember,
  SupermarketGroupSettlement,
  SupermarketStore,
  UserRole,
} from '@/lib/types';

type GroupProfile = {
  id: string;
  name?: string | null;
  role: UserRole;
  community_id?: string | null;
};

/** Incluye tiendas ocultas para cubrir el tipo; la compra solo usa SUPERMARKET_STORES. */
const STORE_URLS: Record<SupermarketStore, string> = {
  Jumbo: 'https://www.jumbo.cl',
  Lider: 'https://super.lider.cl',
  Unimarc: 'https://www.unimarc.cl',
  'Santa Isabel': 'https://www.santaisabel.cl',
  Tottus: 'https://www.tottus.cl/tottus-cl',
  aCuenta: 'https://www.acuenta.cl',
  Irurzun: 'https://irurzun.cl',
};

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function asSelectedItems(value: unknown): SupermarketGroupComparisonItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const store = asString(row.store) as SupermarketStore;
    const requestedTerm = asString(row.requestedTerm);
    const name = asString(row.name);
    if (!requestedTerm || !name || !store) return [];
    const productUrl = asString(row.productUrl);
    const identifiers = Object.fromEntries(
      (['id', 'sku', 'offerId', 'salesUnit', 'imageUrl'] as const)
        .map(key => [key, asString(row[key])] as const)
        .filter(([, value]) => value),
    ) as Pick<SupermarketGroupComparisonItem, 'id' | 'sku' | 'offerId' | 'salesUnit' | 'imageUrl'>;
    return [{
      requestedTerm,
      requestedQuantity: asNumber(row.requestedQuantity),
      name,
      store,
      price: asNumber(row.price),
      quantity: asNumber(row.quantity),
      packUnits: asNumber(row.packUnits),
      suppliedQuantity: asNumber(row.suppliedQuantity),
      lineTotal: asNumber(row.lineTotal),
      ...(productUrl ? { productUrl } : {}),
      ...identifiers,
    }];
  });
}

function requireIdentity(profile: GroupProfile) {
  if (!profile.community_id) throw new Error('Tu perfil no tiene una comunidad asociada.');
  return profile.community_id;
}

async function assertVisibleOrder(profile: GroupProfile, orderId: string) {
  const communityId = requireIdentity(profile);
  const { data, error } = await getSupabaseAdmin()
    .from('supermarket_group_orders')
    .select('*')
    .eq('id', orderId)
    .eq('community_id', communityId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('La compra grupal no existe en tu comunidad.');
  return data as Record<string, unknown>;
}

async function hydrateOrders(profile: GroupProfile, rawOrders: Record<string, unknown>[]): Promise<SupermarketGroupOrder[]> {
  if (rawOrders.length === 0) return [];
  const orderIds = rawOrders.map(row => asString(row.id)).filter(Boolean);
  const admin = getSupabaseAdmin();
  const [membersResult, itemsResult] = await Promise.all([
    admin
      .from('supermarket_group_order_members')
      .select('order_id,user_id,joined_at,paid_at')
      .in('order_id', orderIds),
    admin
      .from('supermarket_group_order_items')
      .select('id,order_id,user_id,requested_term,quantity,created_at,updated_at')
      .in('order_id', orderIds)
      .order('created_at', { ascending: true }),
  ]);
  if (membersResult.error) throw membersResult.error;
  if (itemsResult.error) throw itemsResult.error;

  const userIds = [...new Set([
    ...(membersResult.data || []).map(row => asString(row.user_id)),
    ...(itemsResult.data || []).map(row => asString(row.user_id)),
    ...rawOrders.flatMap(row => [asString(row.created_by), asString(row.coordinator_id)]),
  ].filter(Boolean))];
  const { data: profiles, error: profileError } = userIds.length
    ? await admin.from('profiles').select('id,name,email').in('id', userIds)
    : { data: [], error: null };
  if (profileError) throw profileError;
  const names = new Map((profiles || []).map(row => [
    asString(row.id),
    asString(row.name) || asString(row.email).split('@')[0] || 'Vecino',
  ]));

  return rawOrders.map(row => {
    const orderId = asString(row.id);
    const createdBy = asString(row.created_by);
    const members: SupermarketGroupOrderMember[] = (membersResult.data || [])
      .filter(member => asString(member.order_id) === orderId)
      .map(member => ({
        userId: asString(member.user_id),
        name: names.get(asString(member.user_id)) || 'Vecino',
        joinedAt: asString(member.joined_at),
        paidAt: asString(member.paid_at) || null,
      }));
    const items: SupermarketGroupOrderItem[] = (itemsResult.data || [])
      .filter(item => asString(item.order_id) === orderId)
      .map(item => ({
        id: asString(item.id),
        orderId,
        userId: asString(item.user_id),
        memberName: names.get(asString(item.user_id)) || 'Vecino',
        requestedTerm: asString(item.requested_term),
        quantity: asNumber(item.quantity),
        createdAt: asString(item.created_at),
        updatedAt: asString(item.updated_at),
      }));
    const selectedItems = asSelectedItems(row.selected_items);
    const estimatedAllocation = allocateGroupCosts(
      items.map(item => ({
        userId: item.userId,
        term: item.requestedTerm,
        quantity: item.quantity,
      })),
      selectedItems.map(item => ({
        requestedTerm: item.requestedTerm,
        lineTotal: item.lineTotal,
      })),
      createdBy,
    );
    const finalTotal = typeof row.final_total === 'number' && row.final_total > 0 ? row.final_total : null;
    // Con la boleta registrada, cada uno paga su parte de lo que realmente costó.
    const allocation = finalTotal === null
      ? estimatedAllocation
      : scaleAllocationToTotal(estimatedAllocation, finalTotal);
    const participantIds = [...new Set([
      ...members.map(member => member.userId),
      ...items.map(item => item.userId),
      createdBy,
    ].filter(Boolean))];
    const payeeName = names.get(createdBy)
      || members.find(member => member.userId === createdBy)?.name
      || 'Organizador';
    const settlements: SupermarketGroupSettlement[] = participantIds.map(userId => ({
      userId,
      memberName: names.get(userId) || members.find(member => member.userId === userId)?.name || 'Vecino',
      amount: allocation[userId] || 0,
      payeeUserId: createdBy,
      payeeName,
      isOrganizer: userId === createdBy,
      // El organizador no se paga a si mismo: su parte se considera saldada.
      paidAt: userId === createdBy
        ? null
        : members.find(member => member.userId === userId)?.paidAt ?? null,
    }));

    return {
      id: orderId,
      communityId: asString(row.community_id),
      createdBy,
      title: asString(row.title),
      status: asString(row.status) as SupermarketGroupOrder['status'],
      closesAt: asString(row.closes_at),
      selectedStore: (asString(row.selected_store) || null) as SupermarketStore | null,
      selectedTotal: row.selected_total === null ? null : asNumber(row.selected_total),
      selectedChannelType: (asString(row.selected_channel_type) || null) as SupermarketChannelType | null,
      retailerUrl: asString(row.retailer_url) || null,
      selectedItems,
      finalTotal,
      purchasedAt: asString(row.purchased_at) || null,
      members,
      items,
      canManage: createdBy === profile.id || profile.role === 'admin',
      governanceStatus: (asString(row.governance_status) || 'pending') as SupermarketGroupOrder['governanceStatus'],
      coordinatorId: asString(row.coordinator_id) || null,
      coordinatorName: names.get(asString(row.coordinator_id)) || null,
      governanceNote: asString(row.governance_note) || null,
      settlements,
      createdAt: asString(row.created_at),
      updatedAt: asString(row.updated_at),
    };
  });
}

export async function listSupermarketGroupOrders(profile: GroupProfile): Promise<SupermarketGroupOrder[]> {
  const communityId = requireIdentity(profile);
  const { data, error } = await getSupabaseAdmin()
    .from('supermarket_group_orders')
    .select('*')
    .eq('community_id', communityId)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(40);
  if (error) throw error;
  const visible = (data || []).filter(row => profile.role === 'admin' || row.governance_status === 'approved' || row.created_by === profile.id);
  return hydrateOrders(profile, visible as Record<string, unknown>[]);
}

async function upsertContribution(orderId: string, communityId: string, userId: string, items: GroupItemInput[]) {
  const admin = getSupabaseAdmin();
  const { error: memberError } = await admin
    .from('supermarket_group_order_members')
    .upsert({ order_id: orderId, community_id: communityId, user_id: userId }, { onConflict: 'order_id,user_id' });
  if (memberError) throw memberError;
  if (items.length === 0) return;
  const { error: itemError } = await admin
    .from('supermarket_group_order_items')
    .upsert(items.map(item => ({
      order_id: orderId,
      community_id: communityId,
      user_id: userId,
      requested_term: item.term,
      quantity: item.quantity,
      updated_at: new Date().toISOString(),
    })), { onConflict: 'order_id,user_id,requested_term' });
  if (itemError) throw itemError;
}

export async function createSupermarketGroupOrder(
  profile: GroupProfile,
  input: { title: string; closesAt: string; items: GroupItemInput[]; requestId: string },
): Promise<SupermarketGroupOrder> {
  const communityId = requireIdentity(profile);
  const title = input.title.trim().slice(0, 120);
  const requestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)
    ? input.requestId
    : randomUUID();
  if (title.length < 3) throw new Error('Escribe un nombre para la compra grupal.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.closesAt) || input.closesAt < new Date().toISOString().slice(0, 10)) {
    throw new Error('La fecha de cierre debe ser hoy o posterior.');
  }
  if (input.items.length === 0) throw new Error('Agrega al menos un producto con su cantidad.');

  const supabaseAdmin = getSupabaseAdmin();
  const inserted = await supabaseAdmin
    .from('supermarket_group_orders')
    .insert({
      community_id: communityId,
      created_by: profile.id,
      title,
      closes_at: input.closesAt,
      status: 'open',
      governance_status: 'pending',
      client_request_id: requestId,
    })
    .select('*')
    .single();
  let data = inserted.data;
  let error = inserted.error;
  const createdByThisRequest = !inserted.error;
  if (inserted.error?.code === '23505') {
    const existing = await supabaseAdmin
      .from('supermarket_group_orders')
      .select('*')
      .eq('created_by', profile.id)
      .eq('client_request_id', requestId)
      .maybeSingle();
    data = existing.data;
    error = existing.error;
  }
  if (error || !data) throw error || new Error('No se pudo crear la compra grupal.');
  try {
    await upsertContribution(asString(data.id), communityId, profile.id, input.items);
  } catch (error) {
    if (createdByThisRequest) {
      await supabaseAdmin.from('supermarket_group_orders').delete().eq('id', data.id);
    }
    throw error;
  }
  return (await hydrateOrders(profile, [data as Record<string, unknown>]))[0];
}

export async function joinSupermarketGroupOrder(
  profile: GroupProfile,
  orderId: string,
  items: GroupItemInput[],
): Promise<SupermarketGroupOrder> {
  const order = await assertVisibleOrder(profile, orderId);
  if (asString(order.governance_status) !== 'approved') throw new Error('La compra espera validación de Administración.');
  if (!['open', 'ready'].includes(asString(order.status))) throw new Error('La compra ya está cerrada.');
  if (asString(order.closes_at) < new Date().toISOString().slice(0, 10)) throw new Error('El plazo de esta compra ya venció.');
  if (items.length === 0) throw new Error('Agrega al menos un producto con su cantidad.');
  await upsertContribution(orderId, requireIdentity(profile), profile.id, items);
  const coordinatorId = asString(order.coordinator_id) || asString(order.created_by);
  if (coordinatorId !== profile.id) {
    await getSupabaseAdmin().from('notifications').insert({
      user_id: coordinatorId, type: 'info', category: 'community',
      title: 'Nuevo aporte a tu compra comunitaria',
      body: `${profile.name || 'Un vecino'} agregó su parte a la compra ${asString(order.title)}.`,
      link: '/convivencia?lane=abasto', community_id: requireIdentity(profile),
    });
  }
  return (await hydrateOrders(profile, [order]))[0];
}

export async function reviewSupermarketGroupOrder(
  profile: GroupProfile,
  orderId: string,
  approved: boolean,
  coordinatorId?: string,
  note = '',
): Promise<SupermarketGroupOrder> {
  const communityId = requireIdentity(profile);
  if (profile.role !== 'admin') throw new Error('Solo Administración puede validar una compra comunitaria.');
  const { data: current, error: currentError } = await getSupabaseAdmin().from('supermarket_group_orders')
    .select('created_by').eq('id', orderId).eq('community_id', communityId).single();
  if (currentError || !current) throw currentError || new Error('Compra comunitaria no encontrada.');
  const { data, error } = await getSupabaseAdmin().from('supermarket_group_orders').update({
    governance_status: approved ? 'approved' : 'rejected',
    coordinator_id: approved ? (coordinatorId || current.created_by) : null,
    validated_by: profile.id,
    validated_at: new Date().toISOString(),
    governance_note: note.trim().slice(0, 500) || null,
  }).eq('id', orderId).eq('community_id', communityId).select('*').single();
  if (error || !data) throw error || new Error('No se pudo validar la compra comunitaria.');
  return (await hydrateOrders(profile, [data as Record<string, unknown>]))[0];
}

export async function compareSupermarketGroupOrder(
  profile: GroupProfile,
  orderId: string,
): Promise<SupermarketGroupComparison[]> {
  const visibleOrder = await assertVisibleOrder(profile, orderId);
  if (asString(visibleOrder.governance_status) !== 'approved') throw new Error('La compra espera validación de Administración.');
  const { data, error } = await getSupabaseAdmin()
    .from('supermarket_group_order_items')
    .select('requested_term,quantity')
    .eq('order_id', orderId)
    .eq('community_id', requireIdentity(profile));
  if (error) throw error;
  const quantities: Record<string, number> = {};
  for (const row of data || []) {
    const term = asString(row.requested_term);
    quantities[term] = (quantities[term] || 0) + asNumber(row.quantity);
  }
  const terms = Object.keys(quantities);
  if (terms.length === 0) throw new Error('La compra grupal todavía no tiene productos.');
  const comparison = await comparePersistedSupermarkets(terms, quantities);
  return comparison.comparisons.map(basket => ({
    orderId,
    store: basket.store as SupermarketStore,
    channelType: basket.channelType as SupermarketChannelType,
    subtotal: basket.subtotal,
    complete: basket.complete,
    missingTerms: basket.missingTerms,
    items: basket.items.map(item => ({
      requestedTerm: item.requestedTerm,
      requestedQuantity: item.requestedQuantity,
      name: item.name,
      store: item.store as SupermarketStore,
      price: item.price,
      quantity: item.quantity,
      packUnits: item.packUnits,
      suppliedQuantity: item.suppliedQuantity,
      lineTotal: item.lineTotal,
      productUrl: item.productUrl,
      id: item.id,
      sku: item.sku,
      offerId: item.offerId,
      salesUnit: item.salesUnit,
      imageUrl: item.imageUrl,
    })),
    retailerUrl: STORE_URLS[basket.store as SupermarketStore],
  }));
}

/**
 * Cierra la compra con la canasta del supermercado elegido. Sin elección, la
 * canasta completa más barata. Igual que la compra individual, la persona
 * decide dónde comprar: el más barato no siempre es el que le queda cerca.
 */
export async function lockSupermarketGroupOrder(
  profile: GroupProfile,
  orderId: string,
  store?: string,
): Promise<SupermarketGroupOrder> {
  const order = await assertVisibleOrder(profile, orderId);
  if (asString(order.governance_status) !== 'approved') throw new Error('La compra espera validación de Administración.');
  if (asString(order.created_by) !== profile.id && profile.role !== 'admin') {
    throw new Error('Solo quien organizó la compra o la administración puede cerrarla.');
  }
  if (!['open', 'ready'].includes(asString(order.status))) throw new Error('La compra ya está cerrada.');
  const comparisons = await compareSupermarketGroupOrder(profile, orderId);
  const complete = comparisons.filter(item => item.complete);
  const selected = store
    ? complete.find(item => item.store === store)
    : [...complete].sort((left, right) => left.subtotal - right.subtotal)[0];
  if (!selected) {
    throw new Error(store
      ? `${store} no tiene hoy una canasta completa y vigente para esta compra. Elige otro supermercado.`
      : 'Aún no existe una canasta completa y vigente para cerrar esta compra.');
  }
  const { data, error } = await getSupabaseAdmin()
    .from('supermarket_group_orders')
    .update({
      status: 'locked',
      selected_store: selected.store,
      selected_total: selected.subtotal,
      selected_channel_type: selected.channelType,
      retailer_url: selected.retailerUrl,
      selected_items: selected.items,
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('community_id', requireIdentity(profile))
    .in('status', ['open', 'ready'])
    .select('*')
    .single();
  if (error || !data) throw error || new Error('No se pudo cerrar la compra grupal.');
  return (await hydrateOrders(profile, [data as Record<string, unknown>]))[0];
}

/**
 * Registra lo que se pagó en el supermercado (el total de la boleta) y da la
 * compra por hecha. Desde ese momento el reparto entre vecinos sale de ese
 * total, no del precio de catálogo con que se cerró.
 */
export async function recordSupermarketGroupPurchase(
  profile: GroupProfile,
  orderId: string,
  finalTotal: number,
): Promise<SupermarketGroupOrder> {
  const order = await assertVisibleOrder(profile, orderId);
  if (asString(order.created_by) !== profile.id && profile.role !== 'admin') {
    throw new Error('Solo quien organizó la compra o la administración puede registrar lo que se pagó.');
  }
  if (!['locked', 'completed'].includes(asString(order.status))) {
    throw new Error('Primero cierra la compra y elige el supermercado.');
  }
  const total = Math.round(finalTotal);
  if (!Number.isFinite(total) || total <= 0) throw new Error('Indica el total pagado en pesos, mayor que cero.');
  const estimated = asNumber(order.selected_total);
  // Una boleta 3 veces sobre lo estimado casi siempre es un dígito de más.
  if (estimated > 0 && (total > estimated * 3 || total < estimated / 3)) {
    throw new Error(`El total (${total}) está muy lejos de lo estimado (${estimated}). Revisa la boleta.`);
  }
  const { data, error } = await getSupabaseAdmin()
    .from('supermarket_group_orders')
    .update({
      status: 'completed',
      final_total: total,
      purchased_at: asString(order.purchased_at) || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('community_id', requireIdentity(profile))
    .in('status', ['locked', 'completed'])
    .select('*')
    .single();
  if (error || !data) throw error || new Error('No se pudo registrar el total de la compra.');
  return (await hydrateOrders(profile, [data as Record<string, unknown>]))[0];
}

/**
 * Marca o desmarca el pago de un vecino en una compra grupal.
 *
 * Mientras no exista pasarela, el dinero se mueve fuera de Convive
 * -transferencia, efectivo, lo que acuerden- y lo unico que corresponde es
 * llevar la cuenta clara. Esto no cobra nada: registra que el organizador dio
 * el pago por recibido.
 *
 * Solo pueden marcarlo quien organizo la compra o la administracion. El que
 * recibe el dinero es el unico que sabe si llego; dejar que cada quien se
 * declare pagado inventa un limbo de "declarado pero no confirmado" que genera
 * mas discusiones de las que evita.
 */
export async function settleSupermarketGroupMember(
  profile: GroupProfile,
  orderId: string,
  memberUserId: string,
  paid: boolean,
): Promise<SupermarketGroupOrder> {
  const order = await assertVisibleOrder(profile, orderId);
  if (asString(order.created_by) !== profile.id && profile.role !== 'admin') {
    throw new Error('Solo quien organizó la compra o la administración puede registrar los pagos.');
  }
  if (!memberUserId) throw new Error('Falta indicar de quién es el pago.');
  if (memberUserId === asString(order.created_by)) {
    throw new Error('El organizador no se paga a sí mismo.');
  }

  const { error } = await getSupabaseAdmin()
    .from('supermarket_group_order_members')
    .update({
      paid_at: paid ? new Date().toISOString() : null,
      paid_marked_by: paid ? profile.id : null,
    })
    .eq('order_id', orderId)
    .eq('community_id', requireIdentity(profile))
    .eq('user_id', memberUserId);
  if (error) throw error;

  const { data, error: readError } = await getSupabaseAdmin()
    .from('supermarket_group_orders')
    .select('*')
    .eq('id', orderId)
    .eq('community_id', requireIdentity(profile))
    .single();
  if (readError || !data) throw readError || new Error('No se pudo actualizar el pago.');
  return (await hydrateOrders(profile, [data as Record<string, unknown>]))[0];
}

export { parseGroupShoppingList };
