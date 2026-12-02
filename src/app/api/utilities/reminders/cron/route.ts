import { NextRequest, NextResponse } from 'next/server';
import { cronAccess } from '@/lib/cronAuth';
import { apiErrorResponse } from '@/lib/observability/logger';
import { sendUtilityReminders } from '@/lib/utilities/reminders';
import { sendComebackEmails } from '@/lib/engagement/comeback';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Cron diario de avisos a personas:
 * - Vencimientos de cuentas: 3 días antes y el mismo día, en la app y por
 *   correo a quien no tiene push. Un aviso por cuenta, vencimiento y tipo.
 * - Correo de regreso: una vez, 2 o 3 días después del registro, a quien no
 *   volvió a entrar.
 * Uno no frena al otro: si falla uno, el otro igual corre.
 */
export async function GET(req: NextRequest) {
    const access = cronAccess(process.env.CRON_SECRET, req.headers.get('authorization'), req.headers.get('x-cron-secret'));
    if (access === 'missing') return NextResponse.json({ error: 'Scheduler no configurado.' }, { status: 503 });
    if (access === 'rejected') return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    const now = new Date();
    const [reminders, comeback] = await Promise.allSettled([sendUtilityReminders(now), sendComebackEmails(now)]);
    if (reminders.status === 'rejected' && comeback.status === 'rejected') {
        return apiErrorResponse(req, '/api/utilities/reminders/cron', reminders.reason, { publicMessage: 'No se pudieron enviar los avisos.' });
    }
    const failure = (result: PromiseSettledResult<unknown>) => {
        if (result.status === 'fulfilled') return null;
        console.error('[reminders-cron]', result.reason);
        return { error: 'falló' };
    };
    return NextResponse.json({
        utilities: reminders.status === 'fulfilled' ? reminders.value : failure(reminders),
        comeback: comeback.status === 'fulfilled' ? comeback.value : failure(comeback),
    // 500 si falló alguno, para que el monitoreo del cron lo vea aunque el otro haya salido.
    }, { status: reminders.status === 'rejected' || comeback.status === 'rejected' ? 500 : 200 });
}
