// Conceptos por tarea. Los pesos solo ordenan pantallas autorizadas.
const concepts: [string, RegExp, number][] = [
    ['/admin/finanzas/remuneraciones', /\b(?:remuneracion|liquidacion|sueldo|haberes|finiquito|nomina|previred|cotizaciones? previsional|prevision|afp|afc|isapre|fonasa|mutual|apv|sanna|iusc|aguinaldo|licencias? medica|vacaciones|feriado|horas? extra|impuesto unico|part time|caja de compensacion|contrato laboral|anticipo|prestamo|trabajador|empleado|colaborador)\w*\b/, 21],
    ['/admin/finanzas/convenios', /\b(?:repact|convenios? de pago|pactar deuda|pago en cuotas)\w*\b/, 24],
    ['/admin/finanzas/conciliacion', /\b(?:concili|cartolas? bancaria|fintoc|movimientos? bancario)\w*\b/, 22],
    ['/admin/finanzas/contabilidad', /\b(?:asiento|contab|balance|libro (diario|mayor)|plan de cuentas|estados? financiero)\w*\b/, 20],
    ['/admin/finanzas/facturacion', /\b(?:factura|sii|tributari|dte)\w*\b/, 14],
    ['/admin/finanzas/rendicion', /\b(?:rendicion|rendir|caja chica|fondos? por rendir)\w*\b/, 19],
    ['/admin/finanzas/presupuesto', /\b(?:presupuest)\w*\b/, 17],
    ['/admin/finanzas/cobranza', /\b(?:moros|mora|deud|abono|recaud|cheque|transferencia|condon|intereses|corte de (luz|suministro)|pago|pagar|pagado|cobranza)\w*\b/, 13],
    ['/admin/finanzas/egresos', /\b(?:egreso|prorrate|colilla|gastos? comun|cierres? de (mes|periodo)|gastos? extraordinario|gastos? del mes|ggcc)\w*\b/, 10],
    ['/admin/units', /\b(?:alicuota|coeficiente|unidad|depto|departamento)\w*\b/, 6],
    ['/admin/users', /\b(?:copropietari|arrendatari|residente|usuario|permisos? de acceso)\w*\b/, 6],
    ['/admin/onboarding', /\b(?:importar|importacion|carga masiva|migrar)\w*\b/, 9],
    ['/admin/mantenimiento', /\b(?:mantenc|mantenim|reparacion)\w*\b/, 14],
    ['/expenses', /\b(?:repact|convenio|pagar|pago|abono|deuda|moros|gastos? comun|colilla|ggcc)\w*\b/, 14],
    ['/comunicaciones', /\b(?:comunicado|muro|aviso|circular|correos? masivo|mensajeria)\w*\b/, 14],
    ['/feed', /\b(?:muro|aviso|comunicado)\w*\b/, 14],
    ['/amenities', /\b(?:reserv|quincho|espacios? comun|gimnasio|salon de eventos)\w*\b/, 14],
    ['/concierge/visitors', /\b(?:visita|ingreso vehicular)\w*\b/, 14],
    ['/concierge/packages', /\b(?:encomienda|paquete|correspondencia)\w*\b/, 14],
    ['/admin/consumo', /\b(?:medidor|lectura|consumo|m3|agua caliente)\w*\b/, 14],
    ['/resident/consumo', /\b(?:medidor|lectura|consumo|m3|agua caliente)\w*\b/, 14],
];

export function conceptScores(text: string) {
    const scores = new Map(concepts.filter(([, pattern]) => pattern.test(text)).map(([route,, weight]) => [route, weight]));
    // Una transferencia también puede ser un traspaso de propiedad.
    if (/\b(transferencias? (?:de unidades|entre fondos)|certificados? de deuda)/.test(text))
        scores.delete('/admin/finanzas/cobranza');
    if (/\b(fondos?|alicuota)\b/.test(text)) {
        scores.delete('/amenities');
        scores.delete('/admin/finanzas/egresos');
        scores.delete('/admin/finanzas/contabilidad');
    }
    if (/\basamblea/.test(text)) scores.delete('/admin/users');
    if (/\bconexion con (?:el )?banco/.test(text)) scores.set('/admin/finanzas/conciliacion',22);
    if (/\bimportar\b.*\bplanilla/.test(text)) scores.set('/admin/onboarding',26);
    return scores;
}

// Una edición, incluida una transposición adyacente, solo sobre títulos completos.
export function closeTitle(a: string, b: string): boolean {
    if (Math.min(a.length,b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
    if (a.length < b.length) return closeTitle(b,a);
    let i = 0;
    while (i < b.length && a[i] === b[i]) i++;
    if (a.length !== b.length) return a.slice(i+1) === b.slice(i);
    return a.slice(i+1) === b.slice(i+1) ||
        (a[i] === b[i+1] && a[i+1] === b[i] && a.slice(i+2) === b.slice(i+2));
}
