import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { getMonthlyReport, type MonthlyReport } from '@/lib/finance/reportingService';

async function render(report: MonthlyReport) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(.08, .17, .27);
    const accent = rgb(.02, .39, .38);
    const money = (n: number) => (n < 0 ? '-' : '') + Math.abs(n).toLocaleString('es-CL', { style: 'currency', currency: 'CLP' });
    const pageWithHeader = () => {
        const page = doc.addPage([595, 842]);
        page.drawText('CONVIVE CONNECT     /     ADMINISTRACIÓN', { x: 48, y: 782, font: bold, size: 11, color: accent });
        page.drawText('Rendición mensual   ' + report.month, { x: 48, y: 728, font: bold, size: 24, color: ink });
        page.drawText('Uso interno    /    Pesos chilenos', { x: 48, y: 40, font, size: 10, color: ink });
        page.drawText(String(doc.getPageCount()), { x: 525, y: 40, font, size: 10, color: ink });
        return page;
    };
    let page = pageWithHeader();
    let y = 680;
    function row(label: string, value = '', strong = false) {
        if (y < 85) { page = pageWithHeader(); y = 680; }
        const style = { y, font: strong ? bold : font, size: 11, color: strong ? accent : ink };
        page.drawText(label.replace(/[^\x20-\x7e\u00a0-\u00ff]/g, ' ').slice(0, 80), { ...style, x: 48 });
        page.drawText(value, { ...style, x: 545 - style.font.widthOfTextAtSize(value, 11) });
        y -= 25;
    }
    row('Egresos por categoría', '', true);
    for (const item of report.expenses.byCategory) row(item.category.slice(0, 42), money(item.total));
    row('Total egresos', money(report.expenses.total), true);
    y -= 12;
    row('Gastos comunes emitidos', money(report.charged.gastoComun));
    row('Otros cargos', money(report.charged.otherCharges));
    row('Total emitido', money(report.charged.total), true);
    row('Recaudación por fecha de pago', money(report.collected.total));
    row('Recaudación / emisión', report.charged.total > 0 ? report.collectionRate + '%' : 'Sin base');
    row('Resultado de caja', money(report.result), true);
    y -= 12;
    row('Aportes al fondo', money(report.reserveFund.contributions));
    row('Retiros del fondo', money(report.reserveFund.withdrawals));
    row('Saldo del fondo de reserva', money(report.reserveFund.balance), true);
    y -= 18;
    row('La recaudación incluye abonos de otros períodos recibidos durante el mes.');
    row('El resultado de caja es recaudación menos egresos. La mora se calcula en Cobranza.');
    return doc.save();
}

export async function GET(request: Request) {
    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return new Response(null, { status: 401 });
    if (profile.role !== 'admin' || !profile.community_id) return new Response(null, { status: 403 });
    const month = new URL(request.url).searchParams.get('month') || '';
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return new Response(null, { status: 400 });
    const bytes = await render(await getMonthlyReport(profile.community_id, month));
    return new Response(new Uint8Array(bytes), { headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="rendicion-' + month + '.pdf"',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
    } });
}
