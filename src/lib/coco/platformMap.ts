import { closeTitle, conceptScores } from './guideIntent';
/**
 * platformMap.ts — Mapa de conocimiento de Convive Connect para CoCo.
 *
 * Una entrada por pantalla de src/app: quién la ve, qué permite hacer y los
 * pasos típicos. CoCo lo usa de dos formas, ambas baratas en tokens:
 *   1. La pantalla actual se inyecta al prompt (una sola entrada).
 *   2. La herramienta get_platform_guide busca solo las 1–3 entradas
 *      relevantes para "¿cómo hago X?" / "¿dónde está X?".
 *
 * `npm run qa:coco-platform-map` falla si aparece una page.tsx en src/app que
 * no esté aquí (ni en PLATFORM_ALIASES ni en su lista de exclusiones).
 * Mantén cada entrada escueta: una línea de "does" y 2–4 pasos.
 *
 * Los tipos son locales a propósito: es un dato de CoCo, no del dominio.
 */

/** "committee" = residente designado en el comité (finance_committee_members). */
export type PlatformRole = 'resident' | 'committee' | 'admin' | 'concierge' | 'public';

export interface PlatformScreen {
    /** Ruta tal como en src/app, sin grupos "(...)"; los segmentos dinámicos van como [id]. */
    route: string;
    title: string;
    module: string;
    roles: readonly PlatformRole[];
    does: string;
    steps?: readonly string[];
    keywords: readonly string[];
}

export const PLATFORM_SCREENS: readonly PlatformScreen[] = [
    // ── Acceso ───────────────────────────────────────────────────────────────
    { route: '/login', title: 'Iniciar sesión', module: 'Acceso', roles: ['public'],
        does: 'Entrar con correo y contraseña o con una passkey registrada; recuperar la clave.',
        steps: ['Ingresa con tu correo o una passkey registrada', 'Si olvidaste tu clave, elige recuperar acceso'],
        keywords: ['login', 'entrar', 'iniciar sesion', 'contrasena', 'clave', 'olvide', 'face id', 'huella', 'passkey'] },
    { route: '/forgot-password', title: 'Recuperar acceso', module: 'Acceso', roles: ['public'],
        does: 'Pedir al correo un código y el enlace a la página para ingresarlo.',
        steps: ['Desde el inicio de sesión abre "¿No tienes contraseña?"', 'Escribe el correo de tu cuenta', 'Revisa el código y el enlace para ingresarlo (también en spam)'],
        keywords: ['olvide', 'recuperar acceso', 'contrasena', 'clave', 'codigo', 'no tengo contrasena'] },
    { route: '/reset-password', title: 'Nueva contraseña', module: 'Acceso', roles: ['public'],
        does: 'Validar el código del correo y guardar una contraseña de al menos 12 caracteres.',
        steps: ['Escribe el correo y el código del mensaje más reciente', 'Elige una contraseña de al menos 12 caracteres', 'Confírmala y entra'],
        keywords: ['nueva contrasena', 'restablecer', 'codigo de recuperacion', 'cambiar clave'] },
    { route: '/resident-access', title: 'Acceso de residentes', module: 'Acceso', roles: ['public'],
        does: 'Solicitar un enlace personal para entrar si el correo figura en la nómina de una unidad.',
        steps: ['Abre Acceso de residentes', 'Escribe el correo registrado en la nómina', 'Abre el enlace que llega por correo'],
        keywords: ['residente', 'acceso', 'enlace', 'correo', 'nomina', 'entrar sin codigo'] },
    { route: '/signup', title: 'Registro con invitación', module: 'Acceso', roles: ['public'],
        does: 'Crear cuenta con el código de invitación que entrega Administración.',
        steps: ['Pide el código a Administración (Usuarios y accesos)', 'Ingresa código, correo y contraseña', 'Acepta términos y privacidad'],
        keywords: ['registro', 'registrarme', 'crear cuenta', 'codigo de invitacion', 'invitacion'] },
    { route: '/support', title: 'Soporte', module: 'Acceso', roles: ['public', 'resident', 'admin', 'concierge'],
        does: 'Contacto directo con soporte de Convive (correo y WhatsApp).',
        steps: ['Elige el canal de soporte', 'Revisa tu consulta antes de compartirla'],
        keywords: ['soporte', 'ayuda tecnica', 'contacto', 'error', 'falla de la app'] },
    { route: '/privacy', title: 'Política de privacidad', module: 'Acceso', roles: ['public', 'resident', 'admin', 'concierge'],
        does: 'Qué datos trata Convive y CoCo, con qué finalidad y cómo ejercer tus derechos.',
        steps: ['Busca el tipo de dato que te interesa', 'Revisa los canales para ejercer tus derechos'],
        keywords: ['privacidad', 'politica', 'datos personales', 'ley 21719'] },

    // ── Inicio y comunidad ──────────────────────────────────────────────────
    { route: '/home', title: 'Inicio', module: 'Inicio', roles: ['resident'],
        does: 'Resumen del residente: lo que debe, reservas, encomiendas y accesos rápidos.',
        steps: ['Revisa las prioridades de tu unidad', 'Abre el pendiente o consulta a CoCo'],
        keywords: ['inicio', 'dashboard', 'resumen', 'portada'] },
    { route: '/admin', title: 'Panel de administración', module: 'Inicio', roles: ['admin'],
        does: 'Resumen del edificio: residentes activos, cobranza del periodo y solicitudes abiertas.',
        steps: ['Revisa las prioridades del edificio', 'Abre el módulo correspondiente o revisa las propuestas de CoCo'],
        keywords: ['inicio', 'panel', 'dashboard', 'resumen del edificio'] },
    { route: '/notifications', title: 'Notificaciones', module: 'Comunidad', roles: ['resident', 'admin'],
        does: 'Bandeja con todos tus avisos y alertas.',
        steps: ['Localiza el aviso por fecha', 'Abre el aviso para leer el detalle'],
        keywords: ['notificaciones', 'alertas', 'bandeja', 'avisos recibidos'] },
    { route: '/feed', title: 'Comunicaciones', module: 'Comunidad', roles: ['resident'],
        does: 'Avisos oficiales de Administración y publicaciones de la comunidad, con filtros.',
        steps: ['Abre Comunicaciones', 'Filtra por Todos, Urgentes, Mantención o Comunidad', 'Los avisos fijados aparecen arriba'],
        keywords: ['comunicaciones', 'avisos', 'circular', 'comunicado', 'noticias', 'comunidad'] },
    { route: '/comunicaciones', title: 'Comunicaciones y avisos', module: 'Comunidad', roles: ['admin', 'concierge'],
        does: 'Redactar y enviar comunicados a la comunidad por los canales elegidos.',
        steps: ['Abre Comunicaciones', 'Elige categoría y prioridad', 'Escribe título y mensaje', 'Elige canales, revisa la vista previa y envía'],
        keywords: ['circular', 'comunicado', 'aviso', 'enviar aviso', 'publicar aviso', 'mensaje a la comunidad'] },
    { route: '/social', title: 'Muro social', module: 'Comunidad', roles: ['resident'],
        does: 'Muro informal entre vecinos: publicaciones, fotos y comentarios.',
        steps: ['Escribe en "Comparte algo útil con tus vecinos"', 'Añade foto si quieres', 'Publica'],
        keywords: ['muro', 'social', 'publicar', 'post', 'vecinos', 'foto'] },
    { route: '/directorio', title: 'Directorio', module: 'Comunidad', roles: ['resident', 'admin', 'concierge'],
        does: 'Buscar vecinos, unidades y contactos que la comunidad comparte.',
        steps: ['Busca el nombre o la unidad', 'Consulta solo los datos compartidos'],
        keywords: ['directorio', 'buscar vecino', 'contacto', 'telefono', 'unidad'] },
    { route: '/chat', title: 'CoCo pantalla completa', module: 'CoCo', roles: ['resident', 'admin', 'concierge'],
        does: 'Pregunta a CoCo por texto o graba una nota con el micrófono del chat. Revisa la transcripción antes de continuar.',
        steps: ['Elige una conversación o inicia otra', 'Pregunta por texto o nota de voz', 'Revisa las propuestas antes de confirmar'],
        keywords: ['preguntar a coco', 'nota de voz', 'coco', 'chat', 'asistente', 'ia'] },
    { route: '/profile', title: 'Mi perfil y privacidad', module: 'Ajustes', roles: ['resident', 'admin', 'concierge'],
        does: 'Datos personales, unidad, teléfono, avisos por WhatsApp, foto y privacidad.',
        steps: ['Abre Mi perfil (menú Ajustes)', 'Edita nombre, teléfono o foto', 'Activa o desactiva Notificaciones WhatsApp', 'Guarda'],
        keywords: ['perfil', 'mis datos', 'telefono', 'whatsapp', 'foto', 'privacidad', 'cambiar nombre'] },

    // ── Mi hogar (residente) ────────────────────────────────────────────────
    { route: '/expenses', title: 'Mis Gastos', module: 'Finanzas', roles: ['resident'],
        does: 'Cobros por pagar, cartola, respaldos de cada cobro, cuotas de convenio y pago directo en el entorno Haulmer.',
        steps: ['Abre Mis Gastos', 'Revisa "Cobros por pagar" y la cartola', 'Paga directamente en el entorno Haulmer'],
        keywords: ['gasto comun', 'gastos comunes', 'pagar', 'pago', 'cuanto debo', 'cartola', 'haulmer', 'comprobante', 'convenio', 'cuotas', 'boleta'] },
    { route: '/expenses/solidaridad', title: 'Apoyo mutuo', module: 'Convivencia', roles: ['resident'],
        does: 'Fondo solidario: conocerlo, postular de forma confidencial y sumarse a tareas vecinales.',
        steps: ['Revisa las opciones de apoyo', 'Elige entre solicitar apoyo o colaborar'],
        keywords: ['fondo solidario', 'apoyo mutuo', 'solidaridad', 'ayuda economica', 'cesantia'] },
    { route: '/expenses/committee-review', title: 'Revisión del comité', module: 'Finanzas', roles: ['committee'],
        does: 'El comité aprueba o rechaza cobros y convenios que Administración le asigna.',
        steps: ['Abre Mis Gastos → "Revisión del comité"', 'Lee cada cobro o convenio', 'Deja una nota y aprueba o rechaza'],
        keywords: ['comite', 'revision', 'aprobar', 'apruebo', 'aprobar convenio', 'revisar'] },
    { route: '/expenses/committee-digest', title: 'Resumen semanal del comité', module: 'Finanzas', roles: ['committee'],
        does: 'Resumen semanal de la gestión financiera para el comité.',
        steps: ['Comprueba que tu designación esté vigente', 'Consulta el resumen de la semana'],
        keywords: ['comite', 'resumen semanal', 'informe semanal'] },
    { route: '/resident/consumo', title: 'Mi Consumo de Agua', module: 'Agua', roles: ['resident'],
        does: 'Lecturas y consumo de agua de tu unidad por mes.',
        steps: ['Ubica el mes', 'Compara las lecturas y el consumo de tu unidad'],
        keywords: ['agua', 'consumo', 'lectura', 'medidor', 'boleta de agua'] },
    { route: '/resident/servicios', title: 'Cuentas', module: 'Hogar', roles: ['resident', 'admin'],
        does: 'Guarda cuentas de luz, agua, gas, internet, TAG y celular. Lee el vencimiento de la boleta y paga en el portal de la empresa.',
        steps: ['Agrega la cuenta del servicio', 'Revisa el vencimiento de la boleta', 'Verifica el monto en el portal de la empresa'],
        keywords: ['luz', 'agua', 'gas', 'internet', 'autopista', 'tag', 'celular', 'cuenta de la luz', 'pagar luz', 'enel', 'cge', 'aguas andinas', 'metrogas', 'numero de cliente', 'vencimiento'] },
    { route: '/resident/ahorro', title: 'Mi ahorro familiar', module: 'Hogar', roles: ['resident'],
        does: 'Revisa el balance mensual de tus compras y configura comparaciones semanales en este dispositivo.',
        steps: ['Elige una lista guardada y tus preferencias', 'Compara y comprueba el despacho', 'Después de comprar, registra el monto pagado'],
        keywords: ['ahorro familiar', 'presupuesto familiar', 'mi ahorro', 'ahorro del mes'] },
    { route: '/resident/salud', title: 'Mi plan de salud', module: 'Hogar', roles: ['resident'],
        does: 'Compara tu isapre con los planes en venta, Fonasa y Fonasa con seguro complementario (datos de la Superintendencia). Explica GES, CAEC y cómo cambiarse.',
        steps: ['Abre Mi plan de salud en privado', 'Busca tu plan o elige Ingresar datos de mi cartola', 'Compara el costo anual, los copagos y la cobertura verificada por clínica'],
        keywords: ['salud', 'planes de salud', 'isapre', 'fonasa', 'plan de salud', 'seguro complementario', 'seguro de salud', 'ges', 'caec', 'cargas', '7%', 'cambiarme de isapre', 'banmedica', 'colmena', 'consalud', 'cruz blanca', 'vida tres', 'nueva masvida', 'esencial'] },
    { route: '/embarcaciones', title: 'Embarcaciones', module: 'Hogar', roles: ['resident', 'admin'],
        does: 'Registro de lanchas, botes, kayaks y motos de agua por casa, en comunidades junto a un lago.',
        steps: ['Verifica que tu comunidad tenga habilitado el módulo', 'Revisa las embarcaciones asociadas a tu unidad'],
        keywords: ['embarcacion', 'lancha', 'bote', 'kayak', 'moto de agua', 'muelle', 'matricula', 'lago'] },
    { route: '/resident/packages', title: 'Mis Encomiendas', module: 'Conserjería', roles: ['resident'],
        does: 'Paquetes que Conserjería recibió para tu unidad y si ya se retiraron.',
        steps: ['Busca la encomienda de tu unidad', 'Comprueba si figura recibida o retirada'],
        keywords: ['encomienda', 'paquete', 'pedido', 'retirar', 'courier'] },
    { route: '/resident/invitations', title: 'Mis Invitaciones', module: 'Accesos', roles: ['resident'],
        does: 'Crear pases QR para visitas, compartirlos y ver la bitácora de ingresos.',
        steps: ['Abre Mis Invitaciones', 'Crea un pase para tu visita', 'Comparte el código QR', 'Conserjería lo valida al llegar'],
        keywords: ['invitar', 'invitacion', 'visita', 'qr', 'pase', 'acceso', 'invitado'] },
    { route: '/resident/cases', title: 'Mis Casos CoCo', module: 'Mantención', roles: ['resident'],
        does: 'Seguimiento de reclamos y reportes hechos a CoCo, con su estado.',
        steps: ['Ubica el reporte o reclamo', 'Revisa su estado y seguimiento'],
        keywords: ['caso', 'reclamo', 'reporte', 'estado de mi reclamo', 'seguimiento'] },

    // ── Servicios de la comunidad ───────────────────────────────────────────
    { route: '/amenities', title: 'Espacios Comunes', module: 'Reservas', roles: ['resident', 'admin', 'concierge'],
        does: 'Reservar quincho, sala, piscina u otros espacios por bloques; Administración crea los espacios.',
        steps: ['Abre Espacios Comunes', 'Elige el espacio y el día', 'Toma un turno libre y confirma', 'Admin: "Crear tipo de espacio común" con aforo, tarifa y duración'],
        keywords: ['reservar', 'reserva', 'quincho', 'sala', 'piscina', 'espacio comun', 'gimnasio', 'turno'] },
    { route: '/estacionamientos', title: 'Estacionamientos', module: 'Estacionamientos', roles: ['resident', 'admin', 'concierge'],
        does: 'Arrendar estacionamientos por Haulmer o con cargo a gastos comunes, y publicar el propio. Administración aprueba espacios y fija reglas.',
        steps: ['Registra tu vehículo (patente)', 'Busca un espacio libre en el horario', 'Reserva: se paga por Haulmer (o se carga a gastos comunes si la comunidad así lo definió)', 'Para ofrecer el tuyo, publícalo y espera la aprobación'],
        keywords: ['estacionamiento', 'parking', 'patente', 'vehiculo', 'auto', 'arrendar estacionamiento'] },
    { route: '/marketplace', title: 'Marketplace', module: 'Marketplace', roles: ['resident', 'admin'],
        does: 'Comprar, vender o permutar entre vecinos; el admin modera publicaciones.',
        steps: ['Abre Marketplace', '"Publicar producto": título, categoría, estado, precio y fotos', 'Gestiona tus avisos en "Mis Publicaciones"'],
        keywords: ['vender', 'comprar', 'marketplace', 'publicar producto', 'permuta', 'trueque', 'aviso de venta'] },
    { route: '/resident/supermercado', title: 'Supermercado', module: 'Supermercado', roles: ['resident'],
        does: 'Elegir tienda (Jumbo, Santa Isabel, Líder, Unimarc, Tottus o aCuenta), buscar con foto y precio y armar el carro.',
        steps: ['Elige la tienda', 'Busca productos y agrégalos al carro', 'Opcional: compara con otras cadenas', 'Abre el carro en el sitio de la tienda para pagar allá'],
        keywords: ['supermercado', 'tottus', 'compras', 'carro', 'jumbo', 'lider', 'unimarc', 'santa isabel', 'acuenta', 'lista de compras'] },
    { route: '/resident/supermercado/comparador', title: 'Comparador de supermercados', module: 'Supermercado', roles: ['resident'],
        does: 'Comparar tu carro entre las cadenas que elijas, producto por producto.',
        steps: ['Selecciona las cadenas', 'Revisa equivalencias, faltantes y despacho', 'Confirma el total en la tienda'],
        keywords: ['comparar precios', 'comparador', 'mas barato', 'precio'] },
    { route: '/convivencia', title: 'Convivencia', module: 'Convivencia', roles: ['resident'],
        does: 'Mediación CNV, Banco de Tiempo, Abasto Comunitario, Plaza Social y Apoyo Mutuo.',
        steps: ['Abre Convivencia y elige la pestaña', 'Mediación: redacta la petición CNV (hecho, sentimiento, necesidad, petición)', 'Iniciativas nuevas quedan pendientes hasta que Administración las valida'],
        keywords: ['convivencia', 'ruido', 'vecino', 'mediacion', 'cnv', 'banco de tiempo', 'abasto', 'compra colectiva', 'plaza social', 'huerto', 'reciclaje'] },
    { route: '/services', title: 'Directorio de servicios', module: 'Servicios', roles: ['resident', 'admin'],
        does: 'Busca técnicos por categoría y consulta el estado de tus pedidos en Mis Solicitudes.',
        steps: ['Abre Directorio Servicios', 'Elige una categoría para consultar proveedores o Mis Solicitudes para ver tus pedidos', 'Revisa la ficha o el estado de la solicitud'],
        keywords: ['gasfiter', 'electricista', 'cerrajero', 'aseo', 'proveedor', 'servicio', 'mis solicitudes'] },
    { route: '/services/[category]', title: 'Servicios por categoría', module: 'Servicios', roles: ['resident', 'admin'],
        does: 'Lista de proveedores de una categoría.',
        steps: ['Revisa la lista de la categoría', 'Abre la ficha del proveedor'],
        keywords: ['categoria', 'gasfiteria', 'electricidad'] },
    { route: '/services/provider/[id]', title: 'Perfil de proveedor', module: 'Servicios', roles: ['resident', 'admin'],
        does: 'Ficha, reseñas y contacto de un proveedor.',
        steps: ['Consulta la ficha y las reseñas', 'Revisa las opciones de contacto'],
        keywords: ['proveedor', 'resenas', 'contactar proveedor'] },
    { route: '/services/my-requests/personal', title: 'Mis solicitudes personales', module: 'Servicios', roles: ['resident'],
        does: 'Cotizaciones de técnicos que pediste para tu casa. Al aceptar una, el técnico ve tu teléfono para coordinar la visita.',
        steps: ['Abre tu solicitud', 'Compara las cotizaciones antes de compartir tu teléfono al aceptar'],
        keywords: ['mis solicitudes personales', 'cotizacion tecnico', 'aceptar cotizacion', 'tecnico a domicilio'] },
    { route: '/services/register', title: 'Registrarme como proveedor', module: 'Servicios', roles: ['resident'],
        does: 'Ofrecer tus servicios a la comunidad con un perfil verificable.',
        steps: ['Completa el perfil de servicio', 'Verifica los datos antes de registrar la oferta'],
        keywords: ['ofrecer servicios', 'ser proveedor', 'registrarme como proveedor'] },
    { route: '/services/provider-dashboard', title: 'Panel proveedor', module: 'Servicios', roles: ['resident'],
        does: 'Solicitudes recibidas y perfil, si eres proveedor.',
        steps: ['Comprueba que tengas perfil de proveedor', 'Consulta las solicitudes recibidas'],
        keywords: ['panel proveedor', 'solicitudes recibidas'] },
    { route: '/votaciones', title: 'Votaciones', module: 'Gobernanza', roles: ['resident', 'admin'],
        does: 'Residente vota en consultas activas; admin crea votaciones y ve resultados.',
        steps: ['Abre Votaciones', 'Elige la consulta activa', 'Selecciona una opción y confirma tu voto'],
        keywords: ['votar', 'votacion', 'encuesta', 'consulta', 'crear votacion', 'resultados'] },
    { route: '/votaciones/asambleas', title: 'Asambleas', module: 'Gobernanza', roles: ['resident', 'committee'],
        does: 'Citaciones, asistencia, poderes, votación y actas de asambleas (Ley 21.442).',
        steps: ['Abre la citación', 'Revisa fecha, asistencia y opciones de participación'],
        keywords: ['asamblea', 'citacion', 'poder', 'acta', 'quorum'] },

    // ── Conserjería ─────────────────────────────────────────────────────────
    { route: '/concierge', title: 'Turno activo', module: 'Conserjería', roles: ['concierge'],
        does: 'Centro del turno: nueva visita, validar QR, recibir paquete, bitácora, incidencias y entrega de turno.',
        steps: ['Elige "¿Qué necesitas registrar?"', 'Anota novedades en la bitácora', 'Al cerrar, deja la entrega de turno por escrito'],
        keywords: ['turno', 'bitacora', 'entrega de turno', 'incidencia', 'relevo', 'validar qr'] },
    { route: '/concierge/visitors', title: 'Registro de visitas', module: 'Conserjería', roles: ['concierge', 'admin'],
        does: 'Registrar ingreso y salida de visitas (solo nombre y unidad de destino).',
        steps: ['Abre Visitas', 'Nombre del visitante y unidad destino', 'Registra la entrada; marca la salida al irse'],
        keywords: ['visita', 'visitante', 'registrar visita', 'ingreso', 'acceso'] },
    { route: '/concierge/packages', title: 'Paquetería', module: 'Conserjería', roles: ['concierge', 'admin'],
        does: 'Registrar encomiendas, avisar al residente y marcar la entrega.',
        steps: ['Abre Paquetería', '"Registrar Encomienda": unidad y courier', 'Avisa al residente', 'Marca entregado al retirarla'],
        keywords: ['encomienda', 'paquete', 'registrar paquete', 'courier', 'entregar paquete'] },
    { route: '/staff/training', title: 'Aula Virtual IA', module: 'Capacitación', roles: ['admin', 'concierge'],
        does: 'Cursos para el equipo; admin crea y publica, conserjería estudia los de su rol.',
        steps: ['Elige un curso disponible para tu rol', 'Revisa sus contenidos y tu avance'],
        keywords: ['curso', 'capacitacion', 'aula', 'formacion', 'training'] },

    // ── Administración ──────────────────────────────────────────────────────
    { route: '/agent-center', title: 'Agent Center', module: 'IA operativa', roles: ['admin'],
        does: 'Revisa propuestas y señales de recaudación. CoCo prepara. Tú decides.',
        steps: ['Abre Revisar propuestas', 'Comprueba los antecedentes y el alcance', 'Decide si corresponde aprobar la acción'],
        keywords: ['revisar propuestas', 'alertas de recaudación', 'señales de recaudación', 'agent center', 'agente', 'automatizar', 'cobro puntual', 'cobrar a una unidad'] },
    { route: '/admin/laboratorio-lider', title: 'Laboratorio Líder', module: 'Supermercado', roles: ['admin'],
        does: 'Espacio experimental de administración para probar la búsqueda de productos y la carga del carro de Líder; también muestra métricas de carros asistidos.',
        steps: ['Elige PC, Android o iPhone y abre el enlace o escanea el QR', 'Empieza con el carro vacío y comprueba los productos y cantidades sin finalizar la compra', 'Si Líder pide verificación, registra el bloqueo'],
        keywords: ['laboratorio lider', 'laboratio lider', 'lab lider', 'laboratorio de lider'] },
    { route: '/admin/finanzas', title: 'Control Finanzas', module: 'Finanzas', roles: ['admin'],
        does: 'Recorrido del mes, del gasto común al cierre, y accesos a cada pantalla financiera.',
        steps: ['Ubica el período del gasto común', 'Abre la sección de emisión, cobranza o cierre'],
        keywords: ['finanzas', 'cobranza', 'morosidad', 'estado financiero'] },
    { route: '/admin/finanzas/egresos', title: 'Egresos y emisión', module: 'Finanzas', roles: ['admin'],
        does: 'Carga hasta 10 boletas, facturas o planillas a la vez. Revisa los egresos y el prorrateo antes de emitir el gasto común.',
        steps: ['Carga cada egreso (o copia los del mes anterior)', 'Revisa el prorrateo por unidad', 'Emite con fecha de vencimiento'],
        keywords: ['egreso', 'emitir', 'emision', 'prorrateo', 'gasto comun', 'cobros del mes', 'cuenta de luz', 'boleta de luz', 'boleta de agua', 'boleta de gas', 'servicios basicos', 'conexion de luz y agua'] },
    { route: '/admin/finanzas/cobranza', title: 'Cobranza y pagos', module: 'Finanzas', roles: ['admin'],
        does: 'Saldo y cartola por unidad, registrar pagos recibidos, multas, cargos e interés por mora.',
        steps: ['Busca la unidad', 'Registra el pago con medio y N° de comprobante', 'Desde la cartola puedes imprimir el certificado'],
        keywords: ['registrar pago', 'cobranza', 'cartola', 'multa', 'cargo extraordinario', 'interes', 'saldo'] },
    { route: '/admin/finanzas/rendicion', title: 'Rendición y fondo de reserva', module: 'Finanzas', roles: ['admin'],
        does: 'Cierre del periodo: cobrado vs recaudado vs egresos, fondo de reserva y tasas.',
        steps: ['Revisa el período', 'Contrasta lo cobrado, lo recaudado y los egresos antes del cierre'],
        keywords: ['rendicion', 'cierre', 'fondo de reserva', 'tasa de interes', 'informe mensual'] },
    { route: '/admin/finanzas/presupuesto', title: 'Presupuesto anual', module: 'Finanzas', roles: ['admin'],
        does: 'Presupuesto aprobado en asamblea contra lo gastado.',
        steps: ['Ubica el año', 'Compara el presupuesto aprobado con el gasto por partida'],
        keywords: ['presupuesto', 'anual'] },
    { route: '/admin/finanzas/conciliacion', title: 'Conciliación bancaria', module: 'Finanzas', roles: ['admin'],
        does: 'Cruzar la cartola del banco con los pagos y detectar depósitos sin imputar.',
        steps: ['Revisa la cartola bancaria', 'Compara montos y fechas con los pagos', 'Verifica los depósitos sin asignar'],
        keywords: ['conciliacion', 'banco', 'cartola bancaria', 'deposito'] },
    { route: '/admin/finanzas/convenios', title: 'Convenios de pago', module: 'Finanzas', roles: ['admin'],
        does: 'Abrir un convenio de 2 a 36 cuotas por unidad y registrar el pago de cada cuota.',
        steps: ['Elige la unidad', 'Revisa deuda, cuotas y vencimientos antes de registrar el acuerdo'],
        keywords: ['convenio', 'cuotas', 'repactar'] },
    { route: '/admin/finanzas/remuneraciones', title: 'Remuneraciones', module: 'Finanzas', roles: ['admin'],
        does: 'Personal, liquidación del mes y marcarla pagada.',
        steps: ['Busca al trabajador y el mes', 'Revisa la liquidación antes de registrar el pago'],
        keywords: ['remuneraciones', 'sueldo', 'liquidacion', 'personal', 'conserje sueldo'] },
    { route: '/admin/finanzas/contabilidad', title: 'Libro diario', module: 'Finanzas', roles: ['admin'],
        does: 'Asientos y saldos por cuenta; asiento manual cuadrado.',
        steps: ['Consulta los asientos del período', 'Comprueba los saldos y el equilibrio entre debe y haber'],
        keywords: ['contabilidad', 'libro diario', 'asiento'] },
    { route: '/admin/finanzas/certificado', title: 'Certificado', module: 'Finanzas', roles: ['admin'],
        does: 'Certificado imprimible del estado de cuenta de una unidad.',
        steps: ['Selecciona la unidad', 'Verifica su estado de cuenta antes de imprimir'],
        keywords: ['certificado', 'no adeudar'] },
    { route: '/admin/finanzas/facturacion', title: 'Facturación electrónica', module: 'Finanzas', roles: ['admin'],
        does: 'Datos del emisor y documentos tributarios, en modo pruebas o producción.',
        steps: ['Revisa los datos del emisor', 'Confirma si el entorno es de prueba o producción antes de emitir'],
        keywords: ['factura', 'boleta electronica', 'sii', 'emisor'] },
    { route: '/admin/finanzas/comite', title: 'Integrantes del comité', module: 'Finanzas', roles: ['admin'],
        does: 'Designar o retirar a los residentes que revisan cobros y convenios.',
        steps: ['Abre Control Finanzas → Integrantes del comité', 'Elige al residente', 'Designa; para retirarlo usa Terminar'],
        keywords: ['comite', 'designar comite', 'integrantes'] },
    { route: '/admin/units', title: 'Unidades', module: 'Copropiedad', roles: ['admin'],
        does: 'Crear unidades, asignar residentes y definir alícuotas en %.',
        steps: ['"Crear unidad" con número y torre', '"Asignar residente"', 'Edita la alícuota %: la suma debe dar 100 %'],
        keywords: ['unidad', 'departamento', 'depto', 'alicuota', 'asignar residente', 'crear unidad'] },
    { route: '/admin/users', title: 'Usuarios y accesos', module: 'Copropiedad', roles: ['admin'],
        does: 'Residentes y personal, estado de acceso y códigos de invitación de residentes, conserjería y administración (para traspasar la administración).',
        steps: ['Abre Usuarios', 'Genera un código de invitación', 'Compártelo: la persona se registra en /signup'],
        keywords: ['usuario', 'invitar residente', 'codigo de invitacion', 'acceso', 'dar de alta', 'conserje nuevo', 'codigo admin', 'codigo de administracion', 'nuevo administrador', 'traspasar administracion', 'invitar administrador'] },
    { route: '/admin/onboarding', title: 'Carga masiva', module: 'Copropiedad', roles: ['admin'],
        does: 'Subir planillas o documentos y que CoCo cree unidades y residentes.',
        steps: ['Prepara la planilla de unidades y residentes', 'Revisa los datos detectados antes de confirmar la carga'],
        keywords: ['carga masiva', 'importar', 'excel', 'planilla', 'subir residentes'] },
    { route: '/admin/asambleas', title: 'Asambleas', module: 'Gobernanza', roles: ['admin'],
        does: 'Crear, citar, conducir y cerrar asambleas (Ley 21.442).',
        steps: ['Revisa la fecha y la tabla de temas', 'Comprueba la convocatoria antes de citar', 'Al finalizar revisa el acta'],
        keywords: ['asamblea', 'citar', 'convocar', 'acta'] },
    { route: '/admin/consumo', title: 'Control hídrico', module: 'Agua', roles: ['admin'],
        does: 'Lecturas por unidad, cierre mensual y alertas de sobreconsumo.',
        steps: ['Revisa las lecturas por unidad', 'Comprueba alertas de sobreconsumo antes del cierre mensual'],
        keywords: ['agua', 'lecturas', 'medidores', 'fuga', 'consumo'] },
    { route: '/admin/convivencia', title: 'Gestión de convivencia', module: 'Convivencia', roles: ['admin'],
        does: 'Validar iniciativas y coordinadores, casos escalados, compras comunitarias y apoyo mutuo.',
        steps: ['Elige la iniciativa o el caso escalado', 'Revisa los antecedentes antes de decidir'],
        keywords: ['convivencia', 'validar iniciativa', 'coordinador', 'mediacion', 'caso escalado', 'fondo solidario'] },
    { route: '/admin/mantenimiento', title: 'Mantenimiento', module: 'Mantención', roles: ['admin'],
        does: 'Cola operativa: de la alerta a la tarea cerrada, incluidos los casos detectados por CoCo.',
        steps: ['Ubica la alerta o tarea', 'Comprueba su estado antes de cerrar la tarea'],
        keywords: ['mantenimiento', 'mantencion', 'reparacion', 'ascensor', 'falla', 'tarea'] },
    { route: '/admin/operations', title: 'Centro operativo', module: 'Operación', roles: ['admin'],
        does: 'Eventos de las últimas 24 h, acciones registradas e integraciones.',
        steps: ['Consulta los eventos recientes', 'Revisa el detalle de la acción o integración'],
        keywords: ['operaciones', 'auditoria', 'eventos', 'integraciones'] },
    { route: '/admin/coco-google', title: 'Google de CoCo', module: 'Operación', roles: ['admin'],
        does: 'Conecta o desconecta el Gmail y el Calendar del administrador. CoCo lee esa cuenta; enviar o crear pide confirmación.',
        steps: ['Abre Google de CoCo', 'Conecta tu cuenta', 'Desconecta cuando ya no quieras'],
        keywords: ['google', 'gmail', 'calendar', 'calendario'] },
    { route: '/admin/coco-actividad', title: 'Actividad de CoCo', module: 'Operación', roles: ['admin'],
        does: 'Qué hizo CoCo, quién lo aprobó, deshacer un recordatorio y apagar sus cambios.',
        steps: ['Abre Actividad de CoCo', 'Revisa la lista', 'Deshaz un recordatorio o apaga los cambios'],
        keywords: ['actividad coco', 'auditoria coco', 'deshacer', 'autonomia'] },
    { route: '/admin/coco-memoria', title: 'Memoria de la comunidad', module: 'Operación', roles: ['admin'],
        does: 'Aprueba o descarta los datos que CoCo propone al cerrar una conversación, antes de guardarlos.',
        steps: ['Abre Memoria de la comunidad', 'Lee la propuesta', 'Guárdala o descártala'],
        keywords: ['memoria', 'recuerdo', 'reglamento', 'aprobar coco'] },
    { route: '/admin/whatsapp', title: 'WhatsApp CoCo', module: 'Comunidad', roles: ['admin'],
        does: 'Estado del canal WhatsApp y aviso a la comunidad con plantilla aprobada.',
        steps: ['Comprueba el estado del canal', 'Revisa plantilla y destinatarios antes de aprobar cualquier envío'],
        keywords: ['whatsapp', 'twilio', 'aviso masivo'] },
];

/** Rutas que solo redirigen: se resuelven a su destino. */
export const PLATFORM_ALIASES: Readonly<Record<string, string>> = {
    '/cuentas': '/resident/servicios',
    '/soporte': '/support',
    '/privacy-center': '/profile',
    '/resident/finances': '/expenses',
    '/marketplace/my-listings': '/marketplace',
    '/services/my-requests': '/services',
    '/admin/marketplace': '/marketplace',
    '/admin/votaciones': '/votaciones',
    '/admin/training': '/staff/training',
    '/training': '/staff/training',
};

const ROLE_LABEL: Record<PlatformRole, string> = {
    resident: 'residente', committee: 'comité', admin: 'administración', concierge: 'conserjería', public: 'público',
};

const STOPWORDS = new Set([
    'como', 'hago', 'hacer', 'donde', 'esta', 'estan', 'puedo', 'para', 'quiero', 'necesito', 'una', 'uno', 'unos',
    'las', 'los', 'del', 'que', 'con', 'por', 'mis', 'mi', 'el', 'la', 'de', 'en', 'un', 'se', 'me', 'al', 'lo',
    'hay', 'cual', 'coco', 'ayuda', 'ayudame', 'favor', 'pantalla', 'seccion', 'modulo', 'encuentro',
]);

function normalize(value: string): string {
    return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Raíz gruesa en español: quita la terminación verbal o de plural y corta a 6 letras. */
function stem(token: string): string {
    const base = token.length > 4 ? token.replace(/(iendo|ando|amos|emos|imos|aron|ieron|ar|er|ir|as|es|os|a|e|o|s)$/, '') : token;
    return base.slice(0, 6);
}

function stems(value: string): string[] {
    return normalize(value).split(/[^a-z0-9]+/)
        .filter(token => token.length > 2 && !STOPWORDS.has(token))
        .map(stem);
}

function stemMatch(a: string, b: string): boolean {
    if (a === b) return true;
    return Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a));
}

function hits(queryStems: readonly string[], candidate: string): boolean {
    return queryStems.some(q => stemMatch(q, candidate));
}

/** Convierte el rol de la cuenta en los roles del mapa que puede ver. */
export function platformRolesFor(role: string | null | undefined): PlatformRole[] {
    if (role === 'admin') return ['admin', 'public'];
    if (role === 'concierge') return ['concierge', 'public'];
    // El comité es un residente designado: se le muestran esas pantallas marcadas.
    if (role === 'resident') return ['resident', 'public'];
    if (role === 'committee') return ['resident', 'committee', 'public'];
    return ['public'];
}

export function isScreenVisibleFor(screen: PlatformScreen, role: string | null | undefined): boolean {
    const allowed = platformRolesFor(role);
    return screen.roles.some(r => allowed.includes(r));
}

function patternMatches(pattern: string, pathname: string): boolean {
    const a = pattern.split('/').filter(Boolean);
    const b = pathname.split('/').filter(Boolean);
    return a.length === b.length && a.every((seg, i) => /^\[.+\]$/.test(seg) || seg === b[i]);
}

/** Entrada del mapa para una ruta real (resuelve alias, query y segmentos dinámicos). */
export function findScreen(pathname: string | null | undefined): PlatformScreen | undefined {
    if (!pathname) return undefined;
    let path = pathname.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
    path = PLATFORM_ALIASES[path] ?? path;
    return PLATFORM_SCREENS.find(s => s.route === path)
        ?? PLATFORM_SCREENS.find(s => s.route.includes('[') && patternMatches(s.route, path));
}

/** Rutas estáticas del mapa (navegables por CoCo). */
export function staticPlatformRoutes(): string[] {
    return PLATFORM_SCREENS.filter(s => !s.route.includes('[')).map(s => s.route);
}

/** Busca las pantallas más relevantes para una pregunta, filtradas por rol. */
export function isGroceryQuestion(message: string) {
    const text = normalize(message).trim();
    return /\b(supermercados?|tottus|jumbo|unimarc|acuenta)\b/.test(text)
        || /\b(el|al|del|mi|un|de)\s+super\b/.test(text) || /^super[?!.]*$/.test(text);
}

type Guidance = Pick<PlatformScreen, 'does' | 'steps'>;
const variants: Record<string, Partial<Record<PlatformRole, Guidance>>> = {
    '/votaciones': {
        admin: { does: 'Crea votaciones y revisa la participación y los resultados.',
            steps: ['Abre Gestión de votaciones', 'Para crear una consulta, revisa la pregunta, las opciones y el cierre antes de publicar', 'Para una consulta existente, revisa su estado y los votos'] },
        resident: { does: 'Participa en consultas activas de tu comunidad.', steps: ['Elige una votación activa', 'Revisa las opciones y la fecha de cierre', 'Selecciona tu opción y confirma tu voto'] },
    },
    '/amenities': {
        admin: { does: 'Administra los espacios comunes y consulta sus reservas.', steps: ['Revisa el espacio y su agenda', 'Para crear un tipo de espacio, define aforo, tarifa y duración'] },
        concierge: { does: 'Conserjería puede consultar la ocupación, sin crear reservas.', steps: ['Elige el espacio y el día', 'Consulta los horarios ocupados y disponibles'] },
        resident: { does: 'Reserva espacios disponibles en tu comunidad.', steps: ['Elige el espacio y el día', 'Comprueba la tarifa y la disponibilidad', 'Revisa el turno antes de confirmar'] },
    },
    '/marketplace': {
        admin: { does: 'Modera las publicaciones de la comunidad.', steps: ['Busca la publicación', 'Revisa su contenido y estado antes de moderarla'] },
    },
    '/estacionamientos': {
        admin: { does: 'Gestiona espacios, reglas y accesos de estacionamientos.', steps: ['Abre la vista de administración', 'Revisa las reglas y los espacios pendientes de aprobación'] },
        concierge: { does: 'Verifica accesos de estacionamientos en portería.', steps: ['Abre la vista de portería', 'Comprueba la autorización y la patente antes de habilitar el acceso'] },
    },
    '/staff/training': {
        admin: { does: 'Crea cursos para el equipo y revisa el avance.', steps: ['Abre el catálogo', 'Revisa el contenido del curso y los perfiles a los que se dirige antes de publicarlo'] },
        concierge: { does: 'Consulta los cursos asignados a conserjería.', steps: ['Selecciona un curso disponible', 'Revisa los contenidos y tu avance'] },
    },
};

function forProfile(screen: PlatformScreen, role?: string | null): PlatformScreen {
    const variant = variants[screen.route]?.[role === 'committee' ? 'resident' : role as PlatformRole];
    return variant ? { ...screen, ...variant } : screen;
}

// Labels that differ from the canonical page title, including tabs in the sidebar.
const labels: Record<string, string[]> = {
    '/admin': ['inicio'],
    '/chat': ['preguntar a coco', 'chat de coco', 'notas de voz', 'nota de voz'],
    '/agent-center': ['revisar propuestas', 'propuestas de coco', 'señales de recaudación', 'alertas de recaudación'],
    '/concierge/visitors': ['visitas'],
    '/services': ['directorio servicios', 'mis solicitudes', 'técnicos', 'servicios', 'perfil de proveedor', 'servicios por categoría'],
    '/marketplace': ['mis publicaciones'],
    '/comunicaciones': ['comunicaciones'],
    '/concierge': ['bitácora', 'entrega de turno', 'incidencias', 'validar qr'],
    '/admin/users': ['usuarios'],
    '/admin/onboarding': ['carga masiva de datos'],
    '/votaciones': ['gestión de votaciones'],
    '/resident/supermercado/comparador': ['comparar precios entre supermercados', 'comparador'],
    '/profile': ['mi perfil'],
};

const tasks: [RegExp, string][] = [
    [/^(?:como |donde )?(?:creo|crear|publico) (?:una )?(?:votacion|encuesta)$/, '/votaciones'],
    [/^(?:como |donde )?(?:voto|votar)(?: en (?:una )?(?:consulta|votacion))?$/, '/votaciones'],
    [/^(?:como |donde )?(?:apruebo|reviso|veo) (?:las )?(?:propuestas de coco|alertas de impago|senales de recaudacion)$/, '/agent-center'],
    [/^(?:como |donde )?(?:cargo|subo|cargar|subir) (?:una |las )?facturas?(?: de gastos)?$/, '/admin/finanzas/egresos'],
    [/^(?:como |donde )?(?:reviso|veo|consulto) (?:la )?morosidad$/, '/admin/finanzas/cobranza'],
    [/^(?:como |donde )?(?:reviso|veo|consulto) (?:las )?actas(?: de asamblea)?$/, '/admin/asambleas'],
    [/^(?:como |donde )?(?:reviso|veo|consulto) (?:las )?actas(?: de asamblea)?$/, '/votaciones/asambleas'],
    [/^(?:como |donde )?(?:comparo|comparar) (?:los )?precios (?:de|entre|en) (?:los )?supermercados$/, '/resident/supermercado/comparador'],
    [/^(?:como |donde )?(?:le )?(?:mando|envio|grabo) (?:un audio|una nota de voz)(?: a coco)?$/, '/chat'],
    [/^(?:como |donde )?(?:reservo|reservar|veo) (?:el |un )?(?:quincho|espacio comun)$/, '/amenities'],
    [/^(?:como |donde )?(?:registro|registrar) (?:una )?(?:encomienda|paquete)$/, '/concierge/packages'],
    [/^(?:como |donde )?(?:registro|registrar) (?:una )?visita$/, '/concierge/visitors'],
    [/^(?:como |donde )?(?:valido|validar) (?:un |el )?qr$/, '/concierge'],
];

const helpPrefix = /^(?:(?:hola |oye )?coco )?(?:que es|que son|donde (?:esta|estan|veo|encuentro|queda)|para que sirve|como (?:uso|usar|funciona|accedo al?|entro al?|abro|llego al?)|explicame|muestrame|llevame al?|ir al?|abre) (?:la seccion |el modulo de |el |la |las |los |al )?/;
function namedScreen(query: string, role: string | null | undefined, explicit = false) {
    const text = normalize(query).replace(/[^a-z0-9]+/g, ' ').trim().replace(/ por favor$/, '');
    if (!explicit || /^(como|donde) /.test(text)) {
        for (const [pattern, route] of tasks) {
            if (!pattern.test(text)) continue;
            const target = findScreen(route);
            if (target && isScreenVisibleFor(target, role)) return forProfile(target, role);
        }
    }
    if (explicit && !helpPrefix.test(text)) return;
    const name = text.replace(helpPrefix, '');
    if (!name) return;
    const match = PLATFORM_SCREENS.find(s => !s.route.includes('[') && !s.roles.every(r => r === 'public')
        && isScreenVisibleFor(s, role) &&
        (normalize(s.title) === name || labels[s.route]?.some(label => normalize(label) === name)));
    return match && forProfile(match, role);
}

export function committeeGuideForMember(message: string) {
    const screen = namedScreen(message, 'committee', true);
    if (!screen?.roles.every(r => r === 'committee')) return;
    const detail = screen.route === '/expenses/committee-review'
        ? 'Allí puedes revisar los cobros y convenios que te asigne la administración, dejar una nota y aprobarlos o rechazarlos. Si no hay asignaciones, la lista estará vacía.'
        : 'Allí encontrarás los resúmenes semanales que la administración haya aprobado y publicado.';
    return { reply: 'Tu designación en el comité está vigente. En [Mis Gastos](/expenses), abre «' + screen.title + '». ' + detail, navigate: '/expenses' };
}

export function moduleHelp(message: string, role: string) {
    if (role !== 'admin' && /\b(?:laboratorio|laboratio|lab)\s+(?:de\s+)?lider\b/.test(normalize(message))) return { reply: 'Ese laboratorio es exclusivo de administración. No está disponible en tu perfil.', navigate: undefined };
    const screen = namedScreen(message, role, true) ?? (role === 'resident' ? namedScreen(message, 'committee', true) : undefined);
    if (!screen) {
        if (['resident','concierge','admin'].includes(role)
            && ['resident','concierge','admin'].some(other => other !== role && namedScreen(message, other, true))) {
            if (role === 'admin') {
                const target = namedScreen(message, 'resident', true) ? 'residente' : 'conserjería';
                return { reply: 'Esa pantalla no está disponible en administración. Para usarla, ingresa con un perfil de ' + target + '.', navigate: undefined };
            }
            return { reply: 'Esa pantalla no está disponible con tu perfil. Puedes consultar a la administración de tu comunidad.', navigate: undefined };
        }
        return;
    }
    if (screen.roles.every(r => r === 'committee') && role === 'resident') {
        return { reply: 'Esta sección requiere una designación vigente en el comité. Si formas parte del comité, consulta tus opciones en [Mis Gastos](/expenses).', navigate: '/expenses' };
    }
    const steps = screen.steps?.map((step, i) => (i + 1) + '. ' + step).join('\n');
    const reply = [screen.does, steps, '[Abrir ' + screen.title + '](' + screen.route + ')'].filter(Boolean).join('\n\n');
    return { reply, navigate: screen.route };
}

export function searchPlatformMap(query: string, role: string | null | undefined, limit = 3, currentPage?: string | null): PlatformScreen[] {
    if (role !== 'admin' && /\b(?:laboratorio|laboratio|lab)\s+(?:de\s+)?lider\b/.test(normalize(query))) return [];
    if (restrictedTopic(normalize(query), role)) return [];
    const exact = namedScreen(query, role);
    if (exact) return [exact].slice(0, limit);
    if (['resident','concierge','admin'].some(other => other !== role && namedScreen(query, other, true))) return [];
    const current = findScreen(currentPage);
    const plain = normalize(query).replace(/[^a-z0-9]+/g, ' ').trim();
    if (current && isScreenVisibleFor(current, role) && current.roles.some(r => r !== 'public')
        && /^(?:que (?:puedo hacer|hago|hay) (?:aqui|aca|en esta pantalla)|como (?:uso|funciona) (?:esto|esta pantalla))$/.test(plain))
        return [forProfile(current,role)].slice(0,limit);
    const title = plain.replace(helpPrefix,'').replace(/ por favor$/, '').replaceAll(' ', '');
    const intents = conceptScores(plain);
    const qStems = [...new Set(stems(query))];
    if (qStems.length === 0) return [];
    const text = normalize(query);
    const health = /\b(isapres?|fonasa|salud|copagos?|caec)\b/.test(text);
    const groceries = isGroceryQuestion(text);
    if (role === 'resident' && /\bcartola\b/.test(text) && !health && !groceries
        && !/\b(gastos?|comunes?|pagos?|deudas?|banco|cobros?)\b/.test(text)) {
        return PLATFORM_SCREENS.filter(screen => ['/expenses','/resident/salud'].includes(screen.route)).slice(0,limit);
    }
    const scored = PLATFORM_SCREENS
        // Quien pregunta ya tiene sesión: las pantallas solo públicas (login, registro) no son respuesta.
        .filter(screen => isScreenVisibleFor(screen, role) && !screen.route.includes('[')
            && !screen.roles.every(r => r === 'public'))
        .map(s => forProfile(s, role))
        .map(screen => {
            let score = intents.get(screen.route) ?? 0;
            if ([screen.title, ...(labels[screen.route] ?? [])].some(label =>
                closeTitle(title,normalize(label).replace(/[^a-z0-9]/g,'')))) score += 28;
            if (health && screen.route === '/resident/salud') score += 18;
            if (groceries && screen.route === '/resident/supermercado') score += 12;
            for (const kw of screen.keywords) {
                const parts = stems(kw);
                if (parts.length > 1) {
                    if (parts.every(part => hits(qStems, part))) score += 5;
                } else if (parts.length === 1 && hits(qStems, parts[0])) score += 3;
            }
            for (const s of new Set(stems(screen.title))) if (hits(qStems, s)) score += 2;
            for (const s of new Set(stems(`${screen.does} ${(screen.steps ?? []).join(' ')}`))) if (hits(qStems, s)) score += 1;
            if (score >= 3 && current?.route === screen.route) score += 2;
            return { screen, score };
        })
        .filter(item => item.score >= 3)
        .sort((x, y) => y.score - x.score);
    return scored.slice(0, limit).map(item => item.screen);
}

/** Texto compacto de una entrada (para prompt, respaldo local o resultado de herramienta). */
export function describeScreen(screen: PlatformScreen, role?: string | null): string {
    screen = forProfile(screen, role);
    const onlyCommittee = role !== 'admin' && role !== 'concierge'
        && screen.roles.includes('committee') && !screen.roles.includes('resident');
    const who = onlyCommittee ? ' (solo integrantes vigentes del comité)' : '';
    const steps = screen.steps?.length ? ` Pasos: ${screen.steps.map((s, i) => `${i + 1}) ${s}`).join(' ')}.` : '';
    return `${screen.title} (${screen.route})${who}: ${screen.does}${steps}`;
}

/**
 * Fragmento por request para el prompt: solo la pantalla actual + una regla
 * de uso. ~60–120 tokens; el resto del mapa se consulta con la herramienta.
 */
export function buildPlatformContext(currentPage: string | null | undefined, role: string | null | undefined): string {
    const screen = findScreen(currentPage);
    const roles = role && Object.hasOwn(ROLE_LABEL, role) ? ROLE_LABEL[role as PlatformRole] : 'público';
    const here = screen && isScreenVisibleFor(screen, role)
        ? `El usuario está mirando ${describeScreen(screen, role)}`
        : '';
    return [
        `**Mapa de la plataforma** (perfil: ${roles}). ${here}`,
        'Para "¿cómo hago X?" o "¿dónde está X?" usa get_platform_guide y responde con pasos numerados concretos y un enlace interno en markdown, según el perfil. Para consultas de ubicación, recomienda el módulo pertinente aunque falte un paso específico, aclarando qué no está documentado. Prioriza principal cuando corresponda. Sin resultados no recomiendes alternativas. El comité requiere una designación vigente. No indiques pantallas que su rol no ve. Usa NAVEGAR solo si pide que lo lleves.',
    ].join('\n');
}

export interface PlatformGuideResult {
    criterio?: string;
    principal?: string;
    pantalla_actual?: string;
    resultados: { titulo: string; ruta: string; url: string; hace: string; pasos: readonly string[]; solo_comite?: boolean }[];
    nota?: string;
}

/** Resultado de la herramienta get_platform_guide. */
export function platformGuide(query: string, role: string | null | undefined, currentPage?: string | null, siteUrl = ''): PlatformGuideResult {
    const current = findScreen(currentPage);
    const matches = searchPlatformMap(query, role, 3, currentPage);
    const scores = conceptScores(normalize(query));
    const top = matches[0]?.route;
    const base = siteUrl.replace(/\/+$/, '');
    return {
        criterio: 'La primera ruta es la recomendación jerarquizada por tarea y perfil. Si corresponde al tema, úsala como destino y primer enlace aunque la operación exacta no esté documentada. Indica ese límite. Si otra opción es claramente mejor, úsala. No inventes funciones. Si ninguna es pertinente o falta permiso, no des ruta ni enlace.',
        ...(top && (scores.get(top) ?? 0) >= 13 ? { principal: top } : {}),
        ...(current && isScreenVisibleFor(current, role) ? { pantalla_actual: `${current.title} (${current.route})` } : {}),
        resultados: matches.map(screen => ({
            titulo: screen.title,
            ruta: screen.route,
            url: `${base}${screen.route}`,
            hace: screen.does,
            pasos: screen.steps ?? [],
            ...(screen.roles.includes('committee') && !screen.roles.includes('resident') && role !== 'admin' ? { solo_comite: true } : {}),
        })),
        ...(matches[0]?.route.startsWith('/admin/finanzas/') ? {nota: 'Distingue pagos de personal, cobros a unidades y egresos. Confirma período y destinatario si faltan. La guía no acredita saldos, pagos, trámites ni permisos de ejecución.'} : {}),
        ...(matches.some(m => m.route === '/expenses') && matches.some(m => m.route === '/resident/salud') && /cartola/i.test(query) && !/isapre|fonasa|salud/i.test(query)
            ? {nota: 'Pregunta si se refiere a la cartola de salud o a la de gastos comunes antes de abrir una pantalla.'} : {}),
        ...(matches.length === 0 ? { nota: 'No hay una pantalla para eso en el perfil de esta persona. Explica el límite sin sugerir pantallas alternativas. Si hace falta, pide aclaración.' } : {}),
    };
}

export function liderLabHelp(message: string, role: string) {
    if (role !== 'admin' || !/\b(?:laboratorio|laboratio|lab)\s+(?:de\s+)?lider\b/.test(normalize(message))) return;
    const screen = findScreen('/admin/laboratorio-lider');
    if (!screen) return;
    const reply = 'El Laboratorio Líder es un espacio experimental exclusivo de administración para probar la búsqueda de productos y la carga del carro de Líder. También puedes revisar métricas de carros asistidos de tu comunidad.\n\n'
        + screen.steps?.join('. ') + '. Buscar productos no los agrega al carro y la carga automática no está garantizada.\n\n[Abrir Laboratorio Líder](' + screen.route + ')';
    return { reply, navigate: screen.route };
}

/** Solo recomendaciones. El cliente conserva el control de la navegación y la aprobación. */
export function guideDestination(guide: PlatformGuideResult, raw: string | undefined, reply: string) {
    if (!guide.resultados.length || guide.nota?.startsWith('Pregunta si')) return;
    const allowed = new Set(guide.resultados.map(s => s.ruta));
    const route = raw?.trim().match(/^\[[^\]]*\]\((\/[\w/-]+)\)$/)?.[1] ?? raw?.trim();
    if (route && allowed.has(route)) return route;
    const link = reply.match(/\]\((\/[\w/-]+)\)/)?.[1];
    if (link && allowed.has(link)) return link;
    if (!route && !link && guide.principal && allowed.has(guide.principal)
        && !/no (?:hay|veo|puedo|tienes|existe)|sin acceso|¿/i.test(reply)) return guide.principal;
}

function restrictedTopic(text: string, role: string | null | undefined) {
    if (role !== 'concierge' && /\b(turno activo|turnos? de conserjeria|pantalla de turnos de conserjeria)\b/.test(text)) return true;
    if (role !== 'committee' && role !== 'admin' &&
        /\b(revision del comite|resumen semanal del comite|aprobar cobros como comite|comite.*revision de cobros)\b/.test(text)) return true;
    if (role !== 'resident' && role !== 'committee' && /\bmis gastos\b/.test(text)) return true;
    if (role !== 'admin' && /\b(control finanzas|cobranza y pagos|remuneraciones|nomina de trabajadores|panel administrativo de cobranza|cartera de morosos)\b/.test(text)) return true;
    return role === 'concierge' && /\bsupermercado\b/.test(text);
}
