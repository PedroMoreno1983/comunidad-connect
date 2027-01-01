import type { SupabaseClient } from '@supabase/supabase-js';
import { chileMonthISO } from '@/lib/agent-center/chileDate';

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
type Reading = { reading_value: number | string; reading_date: string; month: string; year: number };

/**
 * Consumo de agua de una unidad (01-01-2027). La base guarda lo que marca el
 * medidor, que es acumulado: el consumo es la diferencia con la lectura
 * anterior, igual que en la pantalla. Antes CoCo recibía la lectura sola y podía
 * decir que alguien gastó los 1.250 m³ que marca su medidor desde que se instaló.
 */
export async function waterConsumptionForUnit(
    admin: SupabaseClient, unitId: string, communityId: string | undefined, requestedMonth?: string, now = new Date(),
) {
    const period = requestedMonth || chileMonthISO(now);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return { error: 'El periodo debe usar el formato YYYY-MM.' };
    const { data, error } = await admin
        .from('water_readings')
        .select('reading_value,reading_date,month,year')
        .eq('unit_id', unitId)
        .eq('community_id', communityId)
        .order('reading_date', { ascending: false })
        .limit(120);
    if (error) return { error: 'No se pudo consultar el consumo de agua.' };
    const readings = (data ?? []) as Reading[];
    if (!readings.length) return { consumo_m3: null, nota: 'Esta unidad todavía no tiene lecturas de agua registradas.' };

    const periodOf = (row: Reading) => `${row.year}-${String(MONTHS.indexOf(row.month) + 1).padStart(2, '0')}`;
    const asked = readings.findIndex(row => periodOf(row) === period);
    if (asked < 0 && requestedMonth) {
        return { periodo: period, consumo_m3: null, nota: `No hay lectura de ${period}. La última registrada es de ${periodOf(readings[0])}.` };
    }
    const index = Math.max(asked, 0);
    const current = readings[index];
    const previous = readings.slice(index + 1).find(row => periodOf(row) !== periodOf(current));
    const difference = previous ? Number((Number(current.reading_value) - Number(previous.reading_value)).toFixed(2)) : null;
    const notes = [
        asked < 0 ? `Aún no hay lectura de ${period}: este es el último período registrado.` : '',
        !previous ? 'Es la primera lectura: falta una anterior para calcular el consumo.' : '',
        difference !== null && difference < 0 ? 'La lectura es menor que la anterior (puede haber cambiado el medidor): la administración debe revisarla.' : '',
        'La lectura del medidor es acumulada; no es el consumo del mes. El cobro está en los gastos comunes.',
    ];
    return {
        periodo: periodOf(current),
        consumo_m3: difference !== null && difference >= 0 ? difference : null,
        lectura_medidor_m3: Number(current.reading_value),
        fecha_lectura: current.reading_date,
        ...(previous ? { lectura_anterior_m3: Number(previous.reading_value), fecha_lectura_anterior: previous.reading_date } : {}),
        nota: notes.filter(Boolean).join(' '),
    };
}
