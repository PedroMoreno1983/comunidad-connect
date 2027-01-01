import type { ToolRiskLevel } from '@/lib/agent-center/domain';

/**
 * Política de cada herramienta de CoCo, en un solo lugar.
 *
 * Hasta el 03-12-2026 esto vivía repartido en seis listas que había que
 * mantener de acuerdo a mano: MUTATING_TOOLS y los sets de rol en tools.ts, el
 * riesgo en agent-center/cocoRisk.ts, NEIGHBOR_MODE_BLOCKED_TOOLS en
 * neighborMode.ts y las herramientas de cada módulo en community/modules.ts.
 * Ahora esas listas se calculan desde esta tabla (mismos nombres exportados).
 *
 * Herramienta nueva: su definición y ejecutor en src/lib/coco/tools/, y una
 * línea aquí. tests/unit/coco-tool-policy.test.ts falla si falta o sobra.
 *
 * Campos:
 *   roles            Desde qué rol se ofrece. 'resident' la hereda conserjería
 *                    y administración; 'concierge' la hereda administración.
 *   residentOnly     Solo el residente, aunque el personal herede el conjunto:
 *                    votar, comprar y vender entre vecinos, su súper, su auto,
 *                    su deuda y avisar una transferencia (la administración
 *                    registra el pago en cobranza).
 *   notForConcierge  Conserjería no abre /services (roleAccess.ts): pedir un
 *                    servicio la dejaría sin forma de gestionar lo que creó.
 *   system           También la usa el rol 'system' (flujos automáticos).
 *   writes           Modifica datos reales: pasa por confirmación explícita del
 *                    usuario antes de ejecutarse (askCoCo en agent.ts) y por el
 *                    freno de autonomía. Sin esto, se ejecuta de inmediato.
 *   risk             El peso real para el Agent Center (ver cocoRisk.ts):
 *                    'write_high' es lo que toca dinero, se difunde a terceros
 *                    o corre en batch.
 *   neighborBlocked  Depende de la administración: no se ofrece en una
 *                    comunidad sin administrar (modo vecino).
 *   module           Se apaga junto con ese módulo de la comunidad.
 */

export type CoCoToolRole = 'resident' | 'concierge' | 'admin';
export type CoCoToolModule = 'parking' | 'water';

export interface CoCoToolPolicy {
    roles: CoCoToolRole;
    residentOnly?: true;
    notForConcierge?: true;
    system?: true;
    writes?: true;
    risk: ToolRiskLevel;
    neighborBlocked?: true;
    module?: CoCoToolModule;
}

export const COCO_TOOL_POLICY: Record<string, CoCoToolPolicy> = {
    // ── Lecturas ────────────────────────────────────────────────────────────
    get_resident_info: { roles: 'resident', risk: 'read' },
    get_payment_status: { roles: 'resident', risk: 'read', neighborBlocked: true },
    get_water_consumption: { roles: 'resident', risk: 'read', neighborBlocked: true, module: 'water' },
    list_services: { roles: 'resident', system: true, risk: 'read' },
    search_marketplace: { roles: 'resident', risk: 'read' },
    get_claim_status: { roles: 'resident', risk: 'read', neighborBlocked: true },
    list_my_claims: { roles: 'resident', risk: 'read', neighborBlocked: true },
    list_amenities: { roles: 'resident', risk: 'read', neighborBlocked: true },
    check_availability: { roles: 'resident', risk: 'read', neighborBlocked: true },
    get_my_parking: { roles: 'resident', risk: 'read', neighborBlocked: true, module: 'parking' },
    search_parking: { roles: 'resident', risk: 'read', neighborBlocked: true, module: 'parking' },
    get_my_storage: { roles: 'resident', risk: 'read', neighborBlocked: true, module: 'parking' },
    compare_shopping_list: { roles: 'resident', residentOnly: true, risk: 'read' },
    optimize_shopping_list: { roles: 'resident', residentOnly: true, risk: 'read' },
    // Publicar y pedir un servicio quedan a nombre de la persona y otros los ven
    // (vecinos, el proveedor): se confirman siempre, también en el Agent Center.
    publish_marketplace_item: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high' },
    request_service: { roles: 'resident', notForConcierge: true, writes: true, risk: 'write_high' },
    list_community_deals: { roles: 'resident', risk: 'read' },
    suggest_community_deals: { roles: 'resident', risk: 'read' },
    search_storage: { roles: 'resident', risk: 'read', neighborBlocked: true, module: 'parking' },
    list_my_invitations: { roles: 'resident', residentOnly: true, risk: 'read', neighborBlocked: true },
    list_active_polls: { roles: 'resident', risk: 'read', neighborBlocked: true },
    get_pending_packages: { roles: 'resident', risk: 'read', neighborBlocked: true },
    get_defaulters_list: { roles: 'admin', risk: 'read' },
    get_monthly_finance_report: { roles: 'admin', risk: 'read' },
    // preview_billing calcula y muestra; issue_billing es la que emite.
    preview_billing: { roles: 'admin', risk: 'read' },
    list_supermarket_group_orders: { roles: 'resident', risk: 'read' },
    compare_supermarket_group_order: { roles: 'resident', risk: 'read' },
    // Solo devuelve el mapa estático de pantallas; no toca datos.
    get_clinic_coverage: { roles: 'resident', residentOnly: true, risk: 'read' },
    get_platform_guide: { roles: 'resident', risk: 'read' },
    consult_official_legal_source: { roles: 'resident', risk: 'read' },
    research_chilean_law: { roles: 'resident', risk: 'read' },
    search_public_web: { roles: 'resident', risk: 'read' },
    read_official_page: { roles: 'resident', risk: 'read' },
    list_community_agenda: { roles: 'resident', risk: 'read' },
    draft_outbound_email: { roles: 'admin', writes: true, risk: 'write_high' },
    // Arma la base de un borrador en el chat; no guarda ni envia nada.
    prepare_legal_draft: { roles: 'admin', risk: 'read' },

    // ── Escritura acotada: una fila, sin dinero ni difusion ──────────────────
    // Equivalen a las `write_low` propias (create_service_request,
    // create_booking, register_visitor): afectan un registro y su autor puede
    // deshacerlas.
    create_claim: { roles: 'resident', system: true, writes: true, risk: 'write_low', neighborBlocked: true },
    create_reservation: { roles: 'resident', writes: true, risk: 'write_low', neighborBlocked: true },
    create_social_post: { roles: 'resident', writes: true, risk: 'write_low' },
    vote_in_poll: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_low', neighborBlocked: true },
    register_visitor: { roles: 'concierge', writes: true, risk: 'write_low', neighborBlocked: true },
    register_package: { roles: 'concierge', writes: true, risk: 'write_low' },
    create_supermarket_group_order: { roles: 'resident', writes: true, risk: 'write_low' },
    join_supermarket_group_order: { roles: 'resident', writes: true, risk: 'write_low' },
    save_shopping_list: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_low' }, // lista personal, sin compra ni cargo
    // No esta en MUTATING_TOOLS de CoCo, pero escribe memoria del usuario.
    remember_preference: { roles: 'resident', risk: 'write_low' },
    // Retomar puede continuar un flujo que escribe. La confirmación del chat sigue.
    resume_agent_task: { roles: 'admin', writes: true, risk: 'write_high' },
    delegate_background_task: { roles: 'admin', writes: true, risk: 'write_high' },
    draft_committee_report: { roles: 'admin', writes: true, risk: 'write_high' },
    create_routine: { roles: 'admin', writes: true, risk: 'write_high' },
    list_routines: { roles: 'admin', risk: 'read' },
    pause_routine: { roles: 'admin', writes: true, risk: 'write_high' },
    delete_routine: { roles: 'admin', writes: true, risk: 'write_high' },
    coordinate_specialists: { roles: 'admin', writes: true, risk: 'write_high' },
    list_my_gmail: { roles: 'admin', risk: 'read' },
    list_my_calendar: { roles: 'admin', risk: 'read' },
    send_gmail: { roles: 'admin', writes: true, risk: 'write_high' },
    create_calendar_event: { roles: 'admin', writes: true, risk: 'write_high' },
    // Un hecho del edificio. Lo confirma el admin en el chat; no mueve plata.
    remember_community_fact: { roles: 'admin', writes: true, risk: 'write_low' },
    // Puede avisar a una sola persona o a todas las unidades con cobros
    // pendientes. El caso mas pesado manda: confirmacion en el chat.
    create_reminder: { roles: 'resident', writes: true, risk: 'write_high' },
    list_reminders: { roles: 'resident', risk: 'read' },
    cancel_reminder: { roles: 'resident', writes: true, risk: 'write_low' },

    // ── Dinero, difusion a terceros o batch ─────────────────────────────────
    book_parking: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // cobra
    rent_storage: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // cargos mensuales a gastos comunes
    // Deshacer tampoco se revierte: el cupo liberado lo puede tomar otro, y
    // fuera de plazo el estacionamiento se cobra igual. Confirma siempre.
    cancel_reservation: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true },
    cancel_parking_booking: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // puede mantener el cobro
    cancel_storage_rental: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // anula cargos futuros
    update_marketplace_item: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high' }, // contenido público, como publicar
    report_transfer: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high', neighborBlocked: true }, // avisa a la administración en nombre del residente
    list_pending_residents: { roles: 'admin', risk: 'read' },
    list_open_cases: { roles: 'concierge', risk: 'read' },
    list_service_requests: { roles: 'resident', risk: 'read' },
    list_community_initiatives: { roles: 'resident', risk: 'read', neighborBlocked: true },
    get_unit_account: { roles: 'admin', risk: 'read' },
    list_payment_agreements: { roles: 'admin', risk: 'read' },
    list_provider_photos: { roles: 'resident', risk: 'read' },
    // Borrar no se deshace; editar perfiles, convenios, espacios y dueños cambia
    // lo que ven otros o quién responde por una unidad.
    delete_marketplace_item: { roles: 'resident', writes: true, risk: 'write_high' },
    update_community_deal: { roles: 'admin', writes: true, risk: 'write_high' },
    delete_deal_quote: { roles: 'admin', writes: true, risk: 'write_high' },
    update_provider_profile: { roles: 'resident', writes: true, risk: 'write_high' },
    delete_provider_photo: { roles: 'resident', writes: true, risk: 'write_high' },
    create_amenity: { roles: 'admin', writes: true, risk: 'write_high' },
    save_community_document: { roles: 'admin', writes: true, risk: 'write_high' }, // publica un documento para toda la comunidad
    preview_resident_import: { roles: 'admin', writes: true, risk: 'write_high' }, // sube la nómina (datos personales) y la deja en revisión
    apply_resident_import: { roles: 'admin', writes: true, risk: 'write_high' }, // crea perfiles y accesos de residentes
    search_community_documents: { roles: 'resident', risk: 'read' }, // busca en reglamento y actas
    set_unit_owner: { roles: 'admin', writes: true, risk: 'write_high' },
    list_my_mediations: { roles: 'resident', risk: 'read', neighborBlocked: true },
    // Convenios: dinero y compromisos de la unidad. Mediación: avisa a la administración al escalar.
    create_payment_agreement: { roles: 'admin', writes: true, risk: 'write_high' },
    cancel_payment_agreement: { roles: 'admin', writes: true, risk: 'write_high' },
    pay_agreement_installment: { roles: 'admin', writes: true, risk: 'write_high' },
    update_mediation_status: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true },
    list_community_expenses: { roles: 'admin', risk: 'read' },
    // Dinero: cambian la deuda de una unidad o el gasto del mes.
    add_unit_charge: { roles: 'admin', writes: true, risk: 'write_high' },
    cancel_unit_charge: { roles: 'admin', writes: true, risk: 'write_high' },
    delete_unit_payment: { roles: 'admin', writes: true, risk: 'write_high' },
    delete_community_expense: { roles: 'admin', writes: true, risk: 'write_high' },
    // Convivencia: avisa a la administración, a un coordinador o a un vecino.
    propose_initiative: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true },
    join_initiative: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true },
    resolve_participation: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true },
    review_initiative: { roles: 'admin', writes: true, risk: 'write_high' },
    request_mediation: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true },
    // Afecta a un proveedor o vecino, avisa a la administración, o deja un
    // dato que entra al cobro del agua: confirma.
    update_service_request_status: { roles: 'resident', writes: true, risk: 'write_high' },
    register_incident: { roles: 'concierge', writes: true, risk: 'write_high' },
    record_water_reading: { roles: 'admin', writes: true, risk: 'write_high', module: 'water' },
    list_pending_listings: { roles: 'admin', risk: 'read', module: 'parking' },
    // El vecino recibe el resultado (aviso o publicación visible): confirma.
    update_case_status: { roles: 'concierge', writes: true, risk: 'write_high' },
    review_listing: { roles: 'admin', writes: true, risk: 'write_high', module: 'parking' },
    review_group_order: { roles: 'admin', writes: true, risk: 'write_high' },
    // Cambian el acceso de otra persona a la comunidad, como update_unit_data.
    decide_pending_resident: { roles: 'admin', writes: true, risk: 'write_high' },
    assign_resident_unit: { roles: 'admin', writes: true, risk: 'write_high' },
    // Contenido público con precio, como publish_marketplace_item; queda
    // pendiente de aprobación de la administración.
    publish_my_parking_spot: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' },
    publish_my_storage_unit: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' },
    list_my_listings: { roles: 'resident', risk: 'read', neighborBlocked: true, module: 'parking' },
    list_parking_access_requests: { roles: 'admin', risk: 'read', module: 'parking' },
    extend_parking_booking: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // cambia el cobro
    rate_parking_booking: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // visible para el dueño del estacionamiento
    set_my_spot_availability: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // decide cuándo otros reservan
    review_parking_access: { roles: 'admin', writes: true, risk: 'write_high', module: 'parking' }, // rechazar cancela reservas futuras
    // Precio y disponibilidad visibles para los vecinos; retirar no se deshace.
    update_my_listing: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' },
    set_my_listing_status: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' },
    remove_my_listing: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' },
    list_my_marketplace_conversations: { roles: 'resident', residentOnly: true, risk: 'read' },
    // Mensajes a otro vecino en nombre del residente: salen de su cuenta.
    message_marketplace_seller: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high' },
    reply_marketplace_conversation: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high' },
    update_my_name: { roles: 'resident', writes: true, risk: 'write_high' }, // visible para toda la comunidad
    delete_shopping_list: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high' }, // no se recupera
    register_my_vehicle: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // datos personales (patente, teléfono)
    request_payment_agreement: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high', neighborBlocked: true }, // avisa a la administración
    // Convenios: sumarse o proponer es reversible y no compromete pago (como
    // sumarse a una compra comunitaria). Cotizar es solo de la administración y
    // no activa nada: elegir y activar se hace en la app.
    propose_community_deal: { roles: 'resident', writes: true, risk: 'write_low' },
    join_community_deal: { roles: 'resident', writes: true, risk: 'write_low' },
    add_community_deal_quote: { roles: 'admin', writes: true, risk: 'write_low' },
    create_circular: { roles: 'admin', writes: true, risk: 'write_high' }, // difusion a toda la comunidad
    create_poll: { roles: 'admin', writes: true, risk: 'write_high' }, // difusion a toda la comunidad
    send_whatsapp_notification: { roles: 'concierge', writes: true, risk: 'write_high' }, // sale del edificio
    request_urgent_access_approval: { roles: 'concierge', system: true, writes: true, risk: 'write_high' }, // interrumpe a terceros
    dispatch_provider: { roles: 'concierge', system: true, writes: true, risk: 'write_high' }, // compromete a un proveedor
    register_external_provider: { roles: 'admin', writes: true, risk: 'write_high' }, // suma a un tercero a la red de la comunidad
    send_provider_portal_link: { roles: 'admin', writes: true, risk: 'write_high' }, // entrega acceso a solicitudes y revoca el anterior
    review_provider_document: { roles: 'admin', writes: true, risk: 'write_high' }, // marca antecedentes revisados ante todos los vecinos
    save_provider_attachment: { roles: 'resident', writes: true, risk: 'write_high' }, // cambia el perfil público o sube documentos sensibles
    set_community_cover_photo: { roles: 'admin', writes: true, risk: 'write_high' }, // la portada la ve toda la comunidad
    list_provider_documents: { roles: 'admin', risk: 'read' },
    // Solo devuelve el enlace personal (lo crea la primera vez, sin efecto para terceros).
    get_neighbor_invite_link: { roles: 'resident', risk: 'read' },
    // Reseña: contenido público propio, reversible (se puede reescribir).
    rate_provider: { roles: 'resident', writes: true, risk: 'write_low' },
    lock_supermarket_group_order: { roles: 'resident', writes: true, risk: 'write_high' }, // cierra la compra de varios vecinos
    record_supermarket_group_purchase: { roles: 'resident', writes: true, risk: 'write_high' }, // fija cuánto debe cada vecino
    create_unit: { roles: 'admin', writes: true, risk: 'write_high' }, // estructura del condominio
    // Cambia el dato de contacto de OTRA familia, que no se entera y por lo
    // tanto no puede deshacerlo: no cumple la condicion de write_low. Ademas
    // toca la misma tabla que create_unit y set_unit_alicuota, ya write_high.
    update_unit_data: { roles: 'admin', writes: true, risk: 'write_high' },
    set_unit_alicuota: { roles: 'admin', writes: true, risk: 'write_high' }, // define cuanto paga una unidad
    distribute_alicuotas_equally: { roles: 'admin', writes: true, risk: 'write_high' }, // batch sobre todas las unidades
    add_community_expense: { roles: 'admin', writes: true, risk: 'write_high' }, // dinero
    record_payment: { roles: 'admin', writes: true, risk: 'write_high' }, // modifica saldos y notifica al residente
    issue_billing: { roles: 'admin', writes: true, risk: 'write_high' }, // emite cobros a todo el edificio
    cancel_issued_billing: { roles: 'admin', writes: true, risk: 'write_high' }, // deshace esa emisión
    schedule_community_notice: { roles: 'admin', writes: true, risk: 'write_high' }, // aviso a toda la comunidad
    list_pending_bookings: { roles: 'admin', risk: 'read' },
    // ── Últimas acciones de la interfaz (29-12-2026) ────────────────────────
    create_visit_invitation: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high', neighborBlocked: true }, // autoriza el ingreso de un tercero
    list_active_visitors: { roles: 'concierge', risk: 'read' },
    // No hay pantalla para deshacer una salida ni un retiro: confirman siempre.
    register_visitor_exit: { roles: 'concierge', writes: true, risk: 'write_high' },
    mark_package_picked_up: { roles: 'concierge', writes: true, risk: 'write_high' },
    list_social_posts: { roles: 'resident', risk: 'read' },
    comment_social_post: { roles: 'resident', writes: true, risk: 'write_low' }, // como create_social_post
    list_my_boats: { roles: 'resident', risk: 'read' },
    register_boat: { roles: 'resident', writes: true, risk: 'write_low' }, // la quita su dueño en /embarcaciones
    // Cuentas personales: privadas del titular, sea cual sea su rol.
    list_my_utility_accounts: { roles: 'resident', risk: 'read' },
    register_utility_account: { roles: 'resident', writes: true, risk: 'write_low' },
    update_utility_account: { roles: 'resident', writes: true, risk: 'write_high' }, // no mueve plata, pero marcarla pagada calla el aviso de vencimiento
    list_inbound_bills: { roles: 'admin', risk: 'read' },
    register_inbound_bill: { roles: 'admin', writes: true, risk: 'write_high' }, // dinero: entra al gasto del mes
    list_external_parking: { roles: 'resident', risk: 'read', neighborBlocked: true, module: 'parking' },
    request_parking_access: { roles: 'resident', writes: true, risk: 'write_high', neighborBlocked: true, module: 'parking' }, // entrega nombre, teléfono y patente a otro condominio
    // Solo para cuentas sin comunidad (PERSONAL_ONLY_TOOLS en agent.ts).
    list_personal_technicians: { roles: 'resident', residentOnly: true, risk: 'read' },
    list_my_technician_jobs: { roles: 'resident', residentOnly: true, risk: 'read' },
    request_personal_technician: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high' },
    decide_technician_quote: { roles: 'resident', residentOnly: true, writes: true, risk: 'write_high' }, // contratar compromete un pago y comparte el teléfono
    decide_booking: { roles: 'admin', writes: true, risk: 'write_high' }, // aprueba o anula una reserva
};

/** Nombres de las herramientas que cumplen una condición de su política. */
export function cocoToolsWhere(test: (policy: CoCoToolPolicy) => boolean | undefined): Set<string> {
    return new Set(Object.entries(COCO_TOOL_POLICY).filter(([, policy]) => test(policy)).map(([name]) => name));
}
