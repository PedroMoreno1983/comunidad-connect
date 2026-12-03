/**
 * cocoRisk.ts — El peso real de lo que CoCo propone.
 *
 * El Agent Center gradua el riesgo en tres niveles y cruza eso con la politica
 * de autonomia de cada agente. CoCo no: su unica distincion es `MUTATING_TOOLS`,
 * un set plano donde `create_social_post` e `issue_billing` caen en el mismo
 * cajon. Mientras el puente `coco_action` fuera una caja opaca, el Agent Center
 * no tenia mas remedio que tratarla entera como `write_high` y pedir
 * confirmacion siempre — util como default seguro, pero convertia el modelo de
 * autonomia graduada en codigo muerto para todo lo que pasara por CoCo, y
 * dejaba la bitacora sin saber si se emitio un cobro o se publico un post.
 *
 * Este mapa le da a cada herramienta de CoCo el mismo vocabulario de riesgo que
 * ya usan las herramientas propias, con el criterio que declara
 * `TOOL_RISK_LEVELS`: es `write_high` lo que toca dinero, se difunde a terceros
 * o corre en batch.
 *
 * REGLA IMPORTANTE: lo que no este aqui cae a `write_high`. Una herramienta
 * nueva de CoCo pide confirmacion hasta que alguien decida conscientemente que
 * no hace falta. `tests/unit/agent-center-coco-risk.test.ts` falla si aparece
 * una sin clasificar, para que la decision sea explicita y no un olvido.
 */

import { riskRequiresConfirmation, type AgentPolicy, type ToolRiskLevel } from '@/lib/agent-center/domain';

export const COCO_TOOL_RISK: Record<string, ToolRiskLevel> = {
    // ── Lecturas ────────────────────────────────────────────────────────────
    get_resident_info: 'read',
    get_payment_status: 'read',
    get_water_consumption: 'read',
    list_services: 'read',
    search_marketplace: 'read',
    get_claim_status: 'read',
    list_my_claims: 'read',
    check_availability: 'read',
    get_my_parking: 'read',
    search_parking: 'read',
    get_my_storage: 'read',
    compare_shopping_list: 'read',
    // Publicar y pedir un servicio quedan a nombre de la persona y otros los ven
    // (vecinos, el proveedor): se confirman siempre, también en el Agent Center.
    publish_marketplace_item: 'write_high',
    request_service: 'write_high',
    list_community_deals: 'read',
    suggest_community_deals: 'read',
    search_storage: 'read',
    list_active_polls: 'read',
    get_pending_packages: 'read',
    get_defaulters_list: 'read',
    get_monthly_finance_report: 'read',
    // preview_billing calcula y muestra; issue_billing es la que emite.
    preview_billing: 'read',
    list_supermarket_group_orders: 'read',
    compare_supermarket_group_order: 'read',
    // Solo devuelve el mapa estático de pantallas; no toca datos.
    get_platform_guide: 'read',
    consult_official_legal_source: 'read',
    research_chilean_law: 'read',
    // Asesor de salud: compara con datos públicos de la Superintendencia; no contrata nada.
    health_compare_plans: 'read',
    health_search_plans: 'read',
    health_find_plan: 'read',
    health_explain: 'read',
    search_public_web: 'read',
    read_official_page: 'read',
    list_community_agenda: 'read',
    draft_outbound_email: 'write_high',
    // Arma la base de un borrador en el chat; no guarda ni envia nada.
    prepare_legal_draft: 'read',

    // ── Escritura acotada: una fila, sin dinero ni difusion ──────────────────
    // Equivalen a las `write_low` propias (create_service_request,
    // create_booking, register_visitor): afectan un registro y su autor puede
    // deshacerlas.
    create_claim: 'write_low',
    create_reservation: 'write_low',
    create_social_post: 'write_low',
    vote_in_poll: 'write_low',
    register_visitor: 'write_low',
    register_package: 'write_low',
    create_supermarket_group_order: 'write_low',
    join_supermarket_group_order: 'write_low',
    save_shopping_list: 'write_low', // lista personal, sin compra ni cargo
    // No esta en MUTATING_TOOLS de CoCo, pero escribe memoria del usuario.
    remember_preference: 'write_low',
    // Retomar puede continuar un flujo que escribe. La confirmación del chat sigue.
    resume_agent_task: 'write_high',
    delegate_background_task: 'write_high',
    draft_committee_report: 'write_high',
    create_routine: 'write_high',
    list_routines: 'read',
    pause_routine: 'write_high',
    delete_routine: 'write_high',
    coordinate_specialists: 'write_high',
    list_my_gmail: 'read',
    list_my_calendar: 'read',
    send_gmail: 'write_high',
    create_calendar_event: 'write_high',
    // Un hecho del edificio. Lo confirma el admin en el chat; no mueve plata.
    remember_community_fact: 'write_low',
    // Puede avisar a una sola persona o a todas las unidades con cobros
    // pendientes. El caso mas pesado manda: confirmacion en el chat.
    create_reminder: 'write_high',
    list_reminders: 'read',
    cancel_reminder: 'write_low',

    // ── Dinero, difusion a terceros o batch ─────────────────────────────────
    book_parking: 'write_high',                 // cobra
    rent_storage: 'write_high',                 // cargos mensuales a gastos comunes
    // Deshacer tampoco se revierte: el cupo liberado lo puede tomar otro, y
    // fuera de plazo el estacionamiento se cobra igual. Confirma siempre.
    cancel_reservation: 'write_high',
    cancel_parking_booking: 'write_high',       // puede mantener el cobro
    cancel_storage_rental: 'write_high',        // anula cargos futuros
    update_marketplace_item: 'write_high',      // contenido público, como publicar
    report_transfer: 'write_high',              // avisa a la administración en nombre del residente
    list_pending_residents: 'read',
    list_open_cases: 'read',
    list_service_requests: 'read',
    list_community_initiatives: 'read',
    get_unit_account: 'read',
    list_payment_agreements: 'read',
    list_provider_photos: 'read',
    // Borrar no se deshace; editar perfiles, convenios, espacios y dueños cambia
    // lo que ven otros o quién responde por una unidad.
    delete_marketplace_item: 'write_high',
    update_community_deal: 'write_high',
    delete_deal_quote: 'write_high',
    update_provider_profile: 'write_high',
    delete_provider_photo: 'write_high',
    create_amenity: 'write_high',
    save_community_document: 'write_high',   // publica un documento para toda la comunidad
    preview_resident_import: 'write_high',   // sube la nómina (datos personales) y la deja en revisión
    apply_resident_import: 'write_high',     // crea perfiles y accesos de residentes
    search_community_documents: 'read',      // busca en reglamento y actas
    set_unit_owner: 'write_high',
    list_my_mediations: 'read',
    // Convenios: dinero y compromisos de la unidad. Mediación: avisa a la administración al escalar.
    create_payment_agreement: 'write_high',
    cancel_payment_agreement: 'write_high',
    pay_agreement_installment: 'write_high',
    update_mediation_status: 'write_high',
    list_community_expenses: 'read',
    // Dinero: cambian la deuda de una unidad o el gasto del mes.
    add_unit_charge: 'write_high',
    cancel_unit_charge: 'write_high',
    delete_unit_payment: 'write_high',
    delete_community_expense: 'write_high',
    // Convivencia: avisa a la administración, a un coordinador o a un vecino.
    propose_initiative: 'write_high',
    join_initiative: 'write_high',
    resolve_participation: 'write_high',
    review_initiative: 'write_high',
    request_mediation: 'write_high',
    // Afecta a un proveedor o vecino, avisa a la administración, o deja un
    // dato que entra al cobro del agua: confirma.
    update_service_request_status: 'write_high',
    register_incident: 'write_high',
    record_water_reading: 'write_high',
    list_pending_listings: 'read',
    // El vecino recibe el resultado (aviso o publicación visible): confirma.
    update_case_status: 'write_high',
    review_listing: 'write_high',
    review_group_order: 'write_high',
    // Cambian el acceso de otra persona a la comunidad, como update_unit_data.
    decide_pending_resident: 'write_high',
    assign_resident_unit: 'write_high',
    // Contenido público con precio, como publish_marketplace_item; queda
    // pendiente de aprobación de la administración.
    publish_my_parking_spot: 'write_high',
    publish_my_storage_unit: 'write_high',
    list_my_listings: 'read',
    list_parking_access_requests: 'read',
    extend_parking_booking: 'write_high',       // cambia el cobro
    rate_parking_booking: 'write_high',         // visible para el dueño del estacionamiento
    set_my_spot_availability: 'write_high',     // decide cuándo otros reservan
    review_parking_access: 'write_high',        // rechazar cancela reservas futuras
    // Precio y disponibilidad visibles para los vecinos; retirar no se deshace.
    update_my_listing: 'write_high',
    set_my_listing_status: 'write_high',
    remove_my_listing: 'write_high',
    list_my_marketplace_conversations: 'read',
    // Mensajes a otro vecino en nombre del residente: salen de su cuenta.
    message_marketplace_seller: 'write_high',
    reply_marketplace_conversation: 'write_high',
    update_my_name: 'write_high',              // visible para toda la comunidad
    delete_shopping_list: 'write_high',        // no se recupera
    register_my_vehicle: 'write_high',         // datos personales (patente, teléfono)
    request_payment_agreement: 'write_high',   // avisa a la administración
    // Convenios: sumarse o proponer es reversible y no compromete pago (como
    // sumarse a una compra comunitaria). Cotizar es solo de la administración y
    // no activa nada: elegir y activar se hace en la app.
    propose_community_deal: 'write_low',
    join_community_deal: 'write_low',
    add_community_deal_quote: 'write_low',
    create_circular: 'write_high',              // difusion a toda la comunidad
    create_poll: 'write_high',                  // difusion a toda la comunidad
    send_whatsapp_notification: 'write_high',   // sale del edificio
    request_urgent_access_approval: 'write_high', // interrumpe a terceros
    dispatch_provider: 'write_high',            // compromete a un proveedor
    register_external_provider: 'write_high',   // suma a un tercero a la red de la comunidad
    send_provider_portal_link: 'write_high',    // entrega acceso a solicitudes y revoca el anterior
    review_provider_document: 'write_high',     // marca antecedentes revisados ante todos los vecinos
    save_provider_attachment: 'write_high',     // cambia el perfil público o sube documentos sensibles
    set_community_cover_photo: 'write_high',    // la portada la ve toda la comunidad
    list_provider_documents: 'read',
    // Solo devuelve el enlace personal (lo crea la primera vez, sin efecto para terceros).
    get_neighbor_invite_link: 'read',
    // Reseña: contenido público propio, reversible (se puede reescribir).
    rate_provider: 'write_low',
    lock_supermarket_group_order: 'write_high', // cierra la compra de varios vecinos
    record_supermarket_group_purchase: 'write_high', // fija cuánto debe cada vecino
    create_unit: 'write_high',                  // estructura del condominio
    // Cambia el dato de contacto de OTRA familia, que no se entera y por lo
    // tanto no puede deshacerlo: no cumple la condicion de write_low. Ademas
    // toca la misma tabla que create_unit y set_unit_alicuota, ya write_high.
    update_unit_data: 'write_high',
    set_unit_alicuota: 'write_high',            // define cuanto paga una unidad
    distribute_alicuotas_equally: 'write_high', // batch sobre todas las unidades
    add_community_expense: 'write_high',        // dinero
    record_payment: 'write_high',                // modifica saldos y notifica al residente
    issue_billing: 'write_high',                // emite cobros a todo el edificio
    cancel_issued_billing: 'write_high',        // deshace esa emisión
    schedule_community_notice: 'write_high',    // aviso a toda la comunidad
    list_pending_bookings: 'read',
    decide_booking: 'write_high',               // aprueba o anula una reserva
};

/** Riesgo de una herramienta de CoCo. Lo desconocido pesa lo maximo. */
export function cocoToolRisk(name: string): ToolRiskLevel {
    return COCO_TOOL_RISK[name] ?? 'write_high';
}

export interface CoCoActionStep {
    name?: string;
    title?: string;
}

/** El riesgo de una `coco_action` es el del paso mas pesado que contiene. */
export function cocoActionRisk(pending: CoCoActionStep[]): ToolRiskLevel {
    let peor: ToolRiskLevel = 'read';
    for (const step of pending) {
        const risk = cocoToolRisk(String(step?.name ?? ''));
        if (risk === 'write_high') return 'write_high';
        if (risk === 'write_low') peor = 'write_low';
    }
    return peor;
}

/**
 * Confirmacion para una accion propuesta por CoCo, mirando lo que realmente va
 * a ejecutar. Mismo patron que `missionRequiresConfirmation`: basta con que un
 * paso la requiera. Sin pasos legibles no hay nada que evaluar, y entonces se
 * confirma.
 */
export function cocoActionRequiresConfirmation(
    pending: CoCoActionStep[],
    policy: Pick<AgentPolicy, 'autonomyLevel'>,
): boolean {
    if (!pending.length) return true;
    return pending.some(step => riskRequiresConfirmation(cocoToolRisk(String(step?.name ?? '')), policy));
}

/**
 * Etiqueta para la bitacora. CoCo ya redacta un titulo legible por paso
 * (`describePendingAction`), asi que se reutiliza en vez de mantener 38
 * traducciones en paralelo. Sin eso, cada accion ejecutada por CoCo quedaba
 * registrada como "Ejecutar accion preparada por CoCo", y un post social era
 * indistinguible de una emision de gastos comunes.
 */
export function cocoActionAuditLabel(pending: CoCoActionStep[]): string | null {
    const titles = pending
        .map(step => String(step?.title ?? '').trim())
        .filter(Boolean);
    if (!titles.length) return null;
    const shown = titles.slice(0, 3).join(' · ');
    return titles.length > 3 ? `CoCo: ${shown} (+${titles.length - 3})` : `CoCo: ${shown}`;
}
