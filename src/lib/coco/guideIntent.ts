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
    ['/admin/finanzas/egresos', /\b(?:cargos?|cobros? individuales?|totales? mensuales?|provision(?:es)?|colillas?|boletas?|egresos?|gc|salida de (?:dinero|plata)|repartir (?:el )?costo|compra de insumos)\b/, 28],
    ['/admin/finanzas/cobranza', /\b(?:ingresos?|interes|adeudos?|recargos?|saldo pendiente|deuda pendiente|corte de suministro|cobrado|pago un vecino|atras\w* con las cuotas|vencimiento de gasto)\b/, 23],
    ['/admin/finanzas/contabilidad', /\b(?:ingresos? extraordinarios?|flujo de caja|estado de resultados?|caja chica|depositos? a plazo|traspaso entre cuentas|cartola de una unidad|ingresos y egresos)\b/, 35],
    ['/admin/finanzas/remuneraciones', /\b(?:contratos?|imposiciones|horas de descuento|prenatal|postnatal|dj ?1887|declaracion jurada|asignacion familiar|ex regimen|leyes sociales|certificado de renta|liquidacion de haberes)\b/, 37],
    ['/admin/finanzas/conciliacion', /\b(?:conexion con (?:el )?banco|cuadrar movimientos|cartola del banco)\b/, 37],
    ['/admin/finanzas/facturacion', /\b(?:fiscal|notas? de credito|cfdi|documentos? tributarios?)\b/, 40],
    ['/admin/finanzas/certificado', /\b(?:certificado|constancia) de (?:no )?(?:deuda|gastos comunes|pago)/, 36],
    ['/admin/finanzas/convenios', /\b(?:pagar en cuotas|acuerdo de pago|repact\w*)\b/, 35],
    ['/admin/finanzas/presupuesto', /\b(?:planificado|presupuest\w*)\b/, 18],
    ['/admin/finanzas/rendicion', /\b(?:fondo de reserva|rendicion de cuentas)\b/, 32],
    ['/admin/finanzas', /\b(?:pago en linea|cuentas bancarias de comunidades|estados? de cuentas?)\b/, 22],
    ['/admin/asambleas', /\b(?:asambleas?|quorum|actas? de (?:la )?reunion)\b/, 27],
    ['/admin/units', /\b(?:subunidades?|propiedad|propietarios?|bodegas?|torres|porcentaje de copropiedad)\b/, 16],
    ['/admin/users', /\b(?:permisos?|solicitud de registro|registrar un propietario|invitar (?:al|a un)|miembros familiares|rol validador|gestion de accesos)\b/, 24],
    ['/admin/mantenimiento', /\b(?:incidencias?|inventario|equipos|visitas? (?:del proveedor|en terreno)|revisiones de|orden de trabajo)\b/, 19],
    ['/admin/operations', /\b(?:modulo (?:de )?operaciones|plan de accion|gestion de proyectos|reportes operativos)\b/, 30],
    ['/admin/onboarding', /\b(?:importar datos|importador|configuraciones iniciales|carga inicial|crear una comunidad|agregar un nuevo condominio|migrar la comunidad)\b/, 43],
    ['/comunicaciones', /\b(?:correos?|noticias|muro|envio masivo|circulares?)\b/, 17],
    ['/profile', /\b(?:datos personales|mi cuenta|cuenta de usuario|modo oscuro|idioma|mi contrasena|accesibilidad|apariencia|cerrar la sesion|telefono de contacto|foto de (?:mi )?perfil)\b/, 31],
    ['/support', /\b(?:archivos temporales|descargar la app|correo valido|rebotado|nueva app|soporte tecnico|problemas de acceso)\b/, 33],
    ['/chat', /\b(?:inteligencia artificial|asistente virtual|conversar con coco|asistente de ia)\b/, 15],
    ['/concierge', /\b(?:turno activo|turno abierto|validar (?:un |el )?qr|turnos? de conserjeria)\b/, 32],
    ['/concierge/visitors', /\b(?:invitados?|patente|ingreso de personas|registro de ingreso|registrar su ingreso|salio el tecnico)\b/, 24],
    ['/concierge/packages', /\b(?:cajas?|correspondencia|paqueteria)\b/, 18],
    ['/resident/packages', /\b(?:encomiendas?|paquetes?|recibio una caja)\b/, 19],
    ['/resident/invitations', /\b(?:invitaciones|pase para|invitar a|mis visitas)\b/, 18],
    ['/resident/cases', /\b(?:reclamos?|solicitudes|incidencias?|reportar una falla)\b/, 19],
    ['/resident/supermercado/comparador', /\bcompar\w*.*(?:precio|supermercado|canasta|cuanto vale)/, 29],
    ['/expenses', /\b(?:mis cobros|mi cuota|me toca pagar|pague|gastos comunes|pagada mi cuota)\b/, 17],
    ['/amenities', /\b(?:sala multiuso|areas comunes|cancha|salon de fiestas)\b/, 20],
    ['/votaciones', /\b(?:votaciones?|encuestas?|votar)\b/, 19],
    ['/expenses/committee-review', /\b(?:revision|aprobar|asignados?|revisar)\b.*\b(?:comite|cobros?|convenios?)\b/, 30],
    ['/expenses/committee-digest', /\b(?:resumen|informes?) semanal\w*/, 29],
];

export function conceptScores(text: string) {
    const scores = new Map<string, number>();
    for (const [route,pattern,weight] of concepts) {
        if (pattern.test(text)) scores.set(route, Math.max(weight, scores.get(route) ?? 0));
    }
    // Una transferencia también puede ser un traspaso de propiedad.
    if (/\b(transferencias? (?:de unidades|entre fondos)|certificados? de deuda)/.test(text))
        scores.delete('/admin/finanzas/cobranza');
    if (/\b(fondos?|alicuota)\b/.test(text) && !/\b(cargos?|cobros? individuales?|totales? mensuales?)\b/.test(text)) {
        scores.delete('/amenities');
        scores.delete('/admin/finanzas/egresos');
        scores.delete('/admin/finanzas/contabilidad');
    }
    if (/\basamblea/.test(text)) scores.delete('/admin/users');
    if (/\bconexion con (?:el )?banco/.test(text)) scores.set('/admin/finanzas/conciliacion',22);
    if (/\bimportar\b.*\bplanilla/.test(text)) scores.set('/admin/onboarding',26);

    if (/\b(?:remuneracion\w*|previred|liquidacion de sueldo|leyes sociales|anticipos? de sueldo)\b/.test(text))
        scores.set('/admin/finanzas/remuneraciones', 45);
    if (/\b(?:conexion con (?:el )?bancos?|conciliacion bancaria|preconciliar|reconsolidar|consolidacion\w*|fintoc|conciliacion de ingresos)\b/.test(text) && !/\b(?:fiscal|tributarios?)\b/.test(text))
        scores.set('/admin/finanzas/conciliacion',46);
    if (/\b(?:crear|registrar|editar|agregar|roles|multiples roles)\b.*\b(?:propietario|cuenta de usuario|conserjes?|encargados?|usuarios?)\b|cuenta de usuario.*(?:roles|residentes)|solicitud de registro/.test(text)) scores.set('/admin/users',35);
    if (/\b(?:mantenciones|mantencion|registro de equipos|equipos|visitas? (?:en terreno|del proveedor)|cotizacion de mantenimiento)\b/.test(text) && !/modulo operaciones/.test(text)) scores.set('/admin/mantenimiento',38);
    if (/\b(?:reserva\w*|horarios?)\b.*\b(?:copropiedad|area comun)\b/.test(text)) scores.set('/amenities',35);
    if (/\b(?:cobro individual|total mensual|gasto comun con presupuesto|cobro de seguros|monto fijo a cobrar|folio de cobro|historial de una unidad)\b/.test(text)) scores.set('/admin/finanzas/egresos',39);
    if (/\b(?:medidores|lecturas de agua|lectura de gas)\b/.test(text) && !/cobro individual/.test(text)) scores.set('/admin/consumo',37);
    if (/\b(?:infracciones|multas|sanciones)\b/.test(text)) scores.set('/admin/convivencia',24);
    if (/\b(?:estacionamientos? de visita|estacionamiento ocupado)\b/.test(text)) scores.set('/estacionamientos',26);
    if (/\b(?:ingresos y\/o egresos|estado de resultado|ingreso extraordinario)\b/.test(text)) scores.set('/admin/finanzas/contabilidad',39);
    if (/\b(?:preparar? una auditoria|tareas programadas)\b/.test(text)) scores.set('/agent-center',19);
    if (/\b(?:personaliza\w* a la ia|analiza documentos|asistente inteligente|inteligencia artificial|tareas repetitivas)\b/.test(text)) scores.set('/chat',22);
    if (/\b(?:informacion de cuenta|actualizar.*contrasena)\b/.test(text)) scores.set('/profile',26);
    if (/\b(?:modulo (?:de )?conserjeria|porteria|turno que tengo abierto)\b/.test(text)) scores.set('/concierge',14);
    if (/\b(?:crear|gestionar|editar|generar)\b.*\b(?:proyectos|reportes operativos)\b/.test(text)) scores.set('/admin/operations',17);
    if (/\b(?:perfiles de comite|designar al comite)\b/.test(text)) scores.set('/admin/finanzas/comite',30);
    if (/\b(?:carta de citacion|poder simple)\b/.test(text)) scores.set('/admin/asambleas',25);
    if (/\b(?:libre de adeudo|certificado de deuda)\b/.test(text)) scores.set('/admin/finanzas/certificado',39);
    if (/\b(?:cobros|gasto comun|gastos comunes)\b.*\b(?:miembro del comite|aprobacion del comite)\b|aprueba el comite/.test(text)) scores.set('/expenses/committee-review',30);
    if (/\b(?:contabilidad|egresos|totales mensuales)\b.*\bresidente/.test(text)) scores.set('/expenses',23);
    if (/\b(?:pago en linea)\b/.test(text) && /dispersion/.test(text)) scores.delete('/admin/finanzas');
    if (/\b(?:subfondos?|fondo)\b.*total mensual/.test(text)) scores.delete('/admin/finanzas/egresos');
    if (/\b(?:conciliacion|preconciliar)\b/.test(text) && !/fiscal/.test(text)) scores.set('/admin/finanzas/conciliacion',42);
    if (/pago en exceso/.test(text)) scores.set('/admin/finanzas/cobranza',45);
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
