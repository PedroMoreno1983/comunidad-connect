import 'server-only';

/**
 * Ejecutores de herramientas de CoCo: operations. Movidos tal cual desde el switch
 * de executeTool (21-11-2026). Devuelven NOT_HANDLED si la herramienta no es de este dominio.
 */
import { createVisitInvitation, listMyInvitations, listActiveVisitors, markPackagePickedUp, registerVisitorExit } from '../../accessTools';
import { partialListNote } from '../../listNotes';
import { waterConsumptionForUnit } from '../../waterConsumption';
import { listOpenCases, updateCaseStatusForStaff } from '../../adminReviewTools';
import { maybeCreateCoCoCase } from '../../caseService';
import { assignResidentUnitForAdmin, decidePendingResidentForAdmin, listPendingResidentsForAdmin } from '../../residentAdminTools';
import { listMyBoats, registerBoat } from '../../householdTools';
import { deleteMyShoppingList, registerMyVehicle, updateMyName } from '../../residentDailyTools';
import { applyResidentImport, previewResidentImport } from '../../residentImportTools';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { NOT_HANDLED, UserContext, forbidden, isAdmin, isStaff, isUuid, scopedCommunity, scopedUnit } from '../shared';

/** Casos propios de un residente: los que registró y los de su unidad. */
function ownCasesFilter(userId: string | undefined, unitId: string | null | undefined): string | null {
    return [isUuid(userId) ? `user_id.eq.${userId}` : '', isUuid(unitId ?? undefined) ? `unit_id.eq.${unitId}` : ''].filter(Boolean).join(',') || null;
}

export async function executeOperationsTool(name: string, input: Record<string, string>, userCtx: UserContext): Promise<unknown> {
        switch (name) {
            // ── RESIDENTE / FINANZAS ─────────────────────────────────────────
            case 'get_resident_info': {
                const unitId = await scopedUnit(userCtx, input.unit_id);
                if (!unitId) return forbidden('No pude determinar tu unidad.');
                const { data: unit, error: unitError } = await supabaseAdmin
                    .from('units')
                    .select('id,number,unit_number,tower,owner_id,community_id')
                    .eq('id', unitId)
                    .maybeSingle();
                if (unitError) return { error: 'No se pudo consultar la unidad.' };
                if (!unit) return { error: 'Unidad no encontrada' };
                const residentId = !isStaff(userCtx) ? userCtx.user_id : unit.owner_id;
                const { data: resident } = residentId
                    ? await supabaseAdmin.from('profiles').select('name,email,phone_number').eq('id', residentId).eq('community_id', unit.community_id).maybeSingle()
                    : { data: null };
                return { ...unit, resident };
            }

            case 'get_water_consumption': {
                const unitId = await scopedUnit(userCtx, input.unit_id);
                if (!unitId) return forbidden('No pude determinar tu unidad.');
                return waterConsumptionForUnit(supabaseAdmin, unitId, userCtx.community_id, input.month);
            }

            // ── RECLAMOS ────────────────────────────────────────────────────
            case 'create_claim': {
                const unitId = await scopedUnit(userCtx, input.unit_id);
                if (!unitId) return forbidden('No pude determinar la unidad asociada al reclamo.');
                const communityId = scopedCommunity(userCtx);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const result = await maybeCreateCoCoCase(
                    input.description,
                    {
                        // Sin el autor, el caso no aparecía en sus casos ni le llegaban los avisos.
                        userId: userCtx.user_id,
                        unitId,
                        communityId,
                        role: userCtx.role || 'resident',
                        channel: 'coco_tool',
                    },
                    'Reclamo registrado desde herramienta CoCo.',
                    { forceCreate: true },
                );

                if (!result.created) {
                    return {
                        error: 'No se pudo registrar el reclamo',
                        detail: result.error || result.reason || 'El router de casos no generó un registro.',
                    };
                }

                return { success: true, claim_id: result.id, message: 'Reclamo registrado correctamente.' };
            }

            case 'get_claim_status': {
                const communityId = scopedCommunity(userCtx);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const query = supabaseAdmin
                    .from('coco_cases')
                    .select('id, category, description, status, urgency, created_at, updated_at')
                    .eq('id', input.claim_id)
                    .eq('community_id', communityId);
                if (!isStaff(userCtx)) {
                    const mine = ownCasesFilter(userCtx.user_id, await scopedUnit(userCtx));
                    if (!mine) return forbidden('No pude determinar tu unidad.');
                    query.or(mine);
                }
                const { data, error } = await query.maybeSingle();
                if (error) return { error: 'No se pudo consultar el reclamo.' };
                return data ?? { error: 'Reclamo no encontrado' };
            }

            case 'list_my_claims': {
                const communityId = scopedCommunity(userCtx);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const unitId = await scopedUnit(userCtx, input.unit_id);
                // El personal pregunta por una unidad; el residente, por lo suyo: lo que
                // registró él y lo de su unidad, igual que en la pantalla de casos.
                const scope = isStaff(userCtx) ? (unitId ? `unit_id.eq.${unitId}` : null) : ownCasesFilter(userCtx.user_id, unitId);
                if (!scope) return forbidden('No pude determinar la unidad. Los casos de toda la comunidad se ven con list_open_cases.');
                const { data, count, error } = await supabaseAdmin
                    .from('coco_cases')
                    .select('id, category, description, status, urgency, created_at', { count: 'exact' })
                    .eq('community_id', communityId)
                    .or(scope)
                    .order('created_at', { ascending: false })
                    .limit(20);
                if (error) return { error: 'No se pudieron consultar los reclamos.' };
                const claims = data ?? [];
                return {
                    total: count ?? claims.length,
                    claims,
                    note: partialListNote(claims.length, count) ?? (claims.length ? 'Incluye los resueltos y cerrados; dilo según su status.' : 'No hay reclamos registrados.'),
                };
            }

            case 'update_my_name':
            case 'delete_shopping_list':
            case 'register_my_vehicle': {
                if (!userCtx.user_id) return forbidden('No pude identificarte.');
                const run = { update_my_name: updateMyName, delete_shopping_list: deleteMyShoppingList, register_my_vehicle: registerMyVehicle }[name];
                return run(supabaseAdmin, userCtx.user_id, input as Record<string, unknown>);
            }

            // ── CONSERJERÍA ──────────────────────────────────────────────────
            case 'register_visitor': {
                // La bitácora es de quien entra ahora: un residente que avisa una visita usa el pase QR.
                if (!isStaff(userCtx)) return forbidden('Conserjería registra el ingreso cuando la visita llega. Para dejarla autorizada, crea un pase con create_visit_invitation.');
                const communityId = scopedCommunity(userCtx, input.community_id);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const unitId = await scopedUnit(userCtx, input.host_unit_id);
                if (!unitId) return forbidden('La unidad de destino no existe en tu comunidad o no tienes permiso para usarla.');
                if (!userCtx.user_id) return forbidden('No pude identificar a quien registra la visita.');
                const { data, error } = await supabaseAdmin
                    .from('visitor_logs')
                    .insert({
                        community_id: communityId,
                        visitor_name: input.visitor_name,
                        unit_id: unitId,
                        purpose: 'Visita registrada desde CoCo',
                        registered_by: userCtx.user_id,
                    })
                    .select('id')
                    .single();
                if (error) return { error: 'No se pudo registrar la visita.' };
                return { success: true, visitor_id: data.id, message: `Ingreso de ${input.visitor_name} registrado con la hora actual.` };
            }

            case 'register_package': {
                if (!isStaff(userCtx)) return forbidden('Solo conserjería o administración pueden registrar encomiendas.');
                const communityId = scopedCommunity(userCtx, input.community_id);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const unitId = await scopedUnit(userCtx, input.unit_id);
                if (!unitId) return forbidden('La unidad destinataria no existe en tu comunidad.');
                const packageDescription = [input.courier, input.description].filter(Boolean).join(' - ') || 'Encomienda sin descripcion';
                const { data, error } = await supabaseAdmin
                    .from('packages')
                    .insert({
                        community_id: communityId,
                        recipient_unit_id: unitId,
                        description: packageDescription,
                        status: 'pending',
                    })
                    .select('id')
                    .single();
                if (error) return { error: 'No se pudo registrar el paquete.' };
                return { success: true, package_id: data.id, message: 'Encomienda registrada. Se notificará al residente.' };
            }

            case 'get_pending_packages': {
                const unitId = await scopedUnit(userCtx, input.unit_id);
                if (!unitId) return forbidden('No pude determinar la unidad.');
                const communityId = scopedCommunity(userCtx);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const { data, error } = await supabaseAdmin
                    .from('packages')
                    .select('id,description,received_at')
                    .eq('community_id', communityId)
                    .eq('recipient_unit_id', unitId)
                    .eq('status', 'pending')
                    .order('received_at', { ascending: false });
                if (error) return { error: 'No se pudieron consultar las encomiendas.' };
                return data ?? [];
            }

            case 'list_active_visitors':
            case 'register_visitor_exit':
            case 'mark_package_picked_up': {
                if (!isStaff(userCtx)) return forbidden('Solo conserjería o administración gestionan visitas y encomiendas.');
                const communityId = scopedCommunity(userCtx);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                if (name === 'list_active_visitors') return listActiveVisitors(supabaseAdmin, communityId);
                const run = name === 'register_visitor_exit' ? registerVisitorExit : markPackagePickedUp;
                return run(supabaseAdmin, communityId, input as Record<string, unknown>);
            }

            case 'create_visit_invitation': {
                const communityId = scopedCommunity(userCtx);
                const unitId = await scopedUnit(userCtx);
                if (!communityId || !userCtx.user_id || !unitId) return forbidden('No pude determinar tu unidad.');
                return createVisitInvitation(supabaseAdmin, { id: userCtx.user_id, communityId, unitId }, input as Record<string, unknown>);
            }

            case 'list_my_invitations': {
                const communityId = scopedCommunity(userCtx);
                if (!communityId || !userCtx.user_id) return forbidden('No pude identificarte en una comunidad.');
                return listMyInvitations(supabaseAdmin, { id: userCtx.user_id, communityId });
            }

            case 'list_my_boats':
            case 'register_boat': {
                const communityId = scopedCommunity(userCtx);
                if (!communityId || !userCtx.user_id) return forbidden('No pude identificarte en una comunidad.');
                if (name === 'list_my_boats') return listMyBoats({ id: userCtx.user_id, role: userCtx.role || 'resident', communityId });
                return registerBoat({ id: userCtx.user_id, communityId, unitId: isUuid(userCtx.unit_id) ? userCtx.unit_id! : null }, input as Record<string, unknown>);
            }

            case 'preview_resident_import':
            case 'apply_resident_import': {
                const communityId = scopedCommunity(userCtx);
                if (!communityId || !userCtx.user_id) return forbidden('No pude determinar tu comunidad.');
                if (!isAdmin(userCtx)) return { error: 'Solo la administración puede cargar residentes.' };
                const actor = { id: userCtx.user_id, role: 'admin', communityId, name: userCtx.name ?? null };
                return name === 'preview_resident_import'
                    ? previewResidentImport(actor, input as Record<string, unknown>)
                    : applyResidentImport(actor, input as Record<string, unknown>);
            }

            case 'list_open_cases':
            case 'update_case_status': {
                if (!isStaff(userCtx)) return { error: 'Solo la administración o conserjería gestiona casos.' };
                const communityId = scopedCommunity(userCtx);
                if (!communityId || !userCtx.user_id) return forbidden('No pude determinar tu comunidad.');
                if (name === 'list_open_cases') return listOpenCases(supabaseAdmin, communityId);
                return updateCaseStatusForStaff(supabaseAdmin, { id: userCtx.user_id, role: userCtx.role || '', communityId, name: userCtx.name || null }, input as Record<string, unknown>);
            }

            case 'list_pending_residents':
            case 'decide_pending_resident':
            case 'assign_resident_unit': {
                if (!isAdmin(userCtx)) return { error: 'Solo la administración valida vecinos y asigna departamentos.' };
                const communityId = scopedCommunity(userCtx);
                if (!communityId || !userCtx.user_id) return forbidden('No pude determinar tu comunidad.');
                if (name === 'list_pending_residents') return listPendingResidentsForAdmin(communityId);
                if (name === 'decide_pending_resident') return decidePendingResidentForAdmin(communityId, userCtx.user_id, input as Record<string, unknown>);
                return assignResidentUnitForAdmin(supabaseAdmin, communityId, input as Record<string, unknown>);
            }

            case 'update_unit_data': {
                if (!isAdmin(userCtx)) return { error: 'Solo los administradores pueden modificar información de departamentos.' };
                
                const communityId = scopedCommunity(userCtx);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const unitId = await scopedUnit(userCtx, input.unit_id);
                if (!unitId) return forbidden('La unidad no existe en tu comunidad.');
                const updates: Record<string, string | number> = {};
                if (input.number !== undefined) updates.number = input.number.trim().slice(0, 80);
                if (input.floor !== undefined) {
                    const floor = Number(input.floor);
                    if (!Number.isInteger(floor) || floor < -10 || floor > 300) return { error: 'El piso indicado no es valido.' };
                    updates.floor = floor;
                }

                if (Object.keys(updates).length === 0) return { error: 'No se enviaron datos para actualizar' };

                const update = supabaseAdmin
                    .from('units')
                    .update(updates)
                    .eq('id', unitId)
                    .eq('community_id', communityId)
                    .select('id')
                    .maybeSingle();
                const { data: updatedUnit, error } = await update;
                
                if (error || !updatedUnit) return { error: 'No se pudo actualizar el departamento', detail: error?.message };
                return { success: true, message: `Información de la unidad actualizada correctamente.` };
            }

            // ── IOT & PREDICTIVE MAINTENANCE ─────────────────────────────────
            case 'request_urgent_access_approval': {
                if (!isStaff(userCtx)) return forbidden('Solo conserjeria o administracion pueden solicitar acceso urgente.');
                const communityId = scopedCommunity(userCtx);
                if (!communityId) return forbidden('No pude determinar la comunidad.');
                const unitId = await scopedUnit(userCtx, input.unit_id);
                if (!unitId) return forbidden('La unidad no existe en tu comunidad.');
                const { data: unit, error: unitError } = await supabaseAdmin
                    .from('units')
                    .select('owner_id')
                    .eq('id', unitId)
                    .eq('community_id', communityId)
                    .maybeSingle();
                if (unitError || !unit) return { error: 'No se pudo validar la unidad para solicitar acceso.' };
                const residentFilter = unit?.owner_id
                    ? `unit_id.eq.${unitId},id.eq.${unit.owner_id}`
                    : `unit_id.eq.${unitId}`;
                const { data: residents, error: residentsError } = await supabaseAdmin
                    .from('profiles')
                    .select('id')
                    .eq('community_id', communityId)
                    .or(residentFilter);
                if (residentsError) return { error: 'No se pudieron consultar los residentes de la unidad.' };

                const notifications = (residents || []).map(resident => ({
                    user_id: resident.id,
                    type: 'alert',
                    category: 'iot_access_approval',
                    title: 'Solicitud urgente de acceso',
                    body: input.reason,
                    link: '/resident/cases',
                    community_id: communityId,
                }));

                let notificationError: string | null = null;
                if (notifications.length > 0) {
                    const { error } = await supabaseAdmin.from('notifications').insert(notifications);
                    notificationError = error?.message || null;
                }

                return {
                    success: notifications.length > 0 && !notificationError,
                    status: 'APPROVAL_PENDING',
                    notified_residents: notifications.length,
                    ...(notificationError ? { error: 'No se pudo entregar la solicitud de acceso.' } : {}),
                    message: notifications.length > 0
                        ? `Se notificó a ${notifications.length} residente(s) de la unidad ${input.unit_id} para autorizar acceso urgente.`
                        : `No encontré residentes asociados a la unidad ${input.unit_id}; escalar a conserjería.`
                };
            }

            default:
                return NOT_HANDLED;
        }
}
