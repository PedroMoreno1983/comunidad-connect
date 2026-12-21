import 'server-only';

import {
    interestContact, interestText, mergeInterest, readInterest,
    type Activity, type Lead,
} from '@/lib/datawiseCRM';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';

/**
 * Entrada automática al CRM comercial de DataWise: interesados que escriben a
 * CoCo o llenan el formulario web. Solo escribe. Quien llama nunca recibe datos
 * de la ficha, para que una conversación no pueda averiguar quién está en la cartera.
 */

const ACTOR = 'CoCo';
const UNIQUE_VIOLATION = '23505';

export type LeadSaveResult = 'created' | 'updated' | 'excluded' | 'failed';

interface LeadInput {
    data: Record<string, unknown>;
    /** Con +, tal como lo acredita WhatsApp. El formulario no lo tiene. */
    phone?: string;
    channel: 'WhatsApp' | 'Formulario web';
}

const table = () => getSupabaseAdmin().from('datawise_crm');
const chileDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

/** Dentro del mismo día, CoCo completa su anotación en vez de repetirla. */
export function logInterest(activities: Activity[], entry: Activity): Activity[] {
    const [last, ...rest] = activities;
    const sameTalk = last?.actor === ACTOR && last.kind === entry.kind && chileDay(last.at) === chileDay(entry.at);
    if (sameTalk && entry.text.length >= last.text.length) return [{ ...entry, id: last.id }, ...rest];
    return [entry, ...activities];
}

async function findLead(phone: string, mail: string): Promise<Lead | null> {
    // El teléfono lo acredita WhatsApp; un correo dicho por chat no identifica a nadie.
    const [column, value] = phone ? ['contact->>phone', phone] : ['contact->>mail', mail];
    const { data, error } = await table().select('*').eq(column, value).limit(1).maybeSingle();
    if (error) throw error;
    return data as Lead | null;
}

export async function saveInterestedLead(input: LeadInput): Promise<LeadSaveResult> {
    const interest = readInterest(input.data);
    const phone = input.phone || '';
    if (!phone && !interest.mail) return 'failed';
    const kind = input.channel === 'WhatsApp' ? 'WhatsApp' : 'Nota';
    const text = (input.channel === 'WhatsApp' ? '' : 'Formulario web · ')
        + (interestText(interest) || 'Escribió para conocer Convive.');

    try {
        // Dos mensajes seguidos pueden chocar: al segundo intento se lee la ficha ya creada.
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const now = new Date().toISOString();
            const entry: Activity = { id: crypto.randomUUID(), kind, at: now, text: text.slice(0, 1000), actor: ACTOR, created: now };
            const task = { next_step: 'Contactar al interesado', due: chileDay(now) };
            const old = await findLead(phone, interest.mail);

            if (!old) {
                const contact = interestContact(interest, phone, input.channel);
                // Si ese correo ya es de otra ficha, se guarda por teléfono y el correo queda en el historial.
                const withoutMail = attempt > 0 && phone ? { ...contact, mail: '' } : contact;
                const { error } = await table().insert({ contact: withoutMail, activities: [entry], ...task });
                if (!error) return 'created';
                if (error.code !== UNIQUE_VIOLATION) throw error;
                continue;
            }
            if (old.blocked) return 'excluded';

            const contact = mergeInterest(old.contact, interest);
            const { data, error } = await table()
                .update({
                    contact: attempt > 0 ? { ...contact, mail: old.contact.mail } : contact,
                    activities: logInterest(old.activities, entry),
                    ...(old.next_step || old.due ? {} : task),
                    version: old.version + 1,
                    updated_at: now,
                })
                .eq('id', old.id)
                .eq('version', old.version)
                .select('id')
                .maybeSingle();
            if (error && error.code !== UNIQUE_VIOLATION) throw error;
            if (data) return 'updated';
        }
    } catch (error) {
        console.error('[CRM] No se pudo guardar al interesado', (error as { code?: string })?.code ?? 'sin código');
        return 'failed';
    }
    console.error('[CRM] No se pudo guardar al interesado: la ficha cambió en cada intento');
    return 'failed';
}
