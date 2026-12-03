import { NextRequest, NextResponse } from 'next/server';
import { cronAccess } from '@/lib/cronAuth';
import { apiErrorResponse } from '@/lib/observability/logger';
import { importHealthPlans } from '@/lib/health/importer';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Cron mensual: carga los planes de isapre más recientes de los datos
 * abiertos de la Superintendencia de Salud (se publican con ~2 meses de atraso).
 */
export async function GET(req: NextRequest) {
    const access = cronAccess(process.env.CRON_SECRET, req.headers.get('authorization'), req.headers.get('x-cron-secret'));
    if (access === 'missing') return NextResponse.json({ error: 'Scheduler no configurado.' }, { status: 503 });
    if (access === 'rejected') return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    try {
        return NextResponse.json(await importHealthPlans(supabaseAdmin));
    } catch (error) {
        return apiErrorResponse(req, '/api/health/plans/cron', error, { publicMessage: 'No se pudieron cargar los planes de salud.' });
    }
}
