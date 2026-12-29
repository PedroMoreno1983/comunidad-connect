/**
 * Configuracion global de la aplicacion.
 * Maneja la deteccion de entorno para Capacitor y URLs publicas/API.
 */

const DEFAULT_SITE_URL = 'https://conviveconnect.com';

export const PUBLIC_SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || DEFAULT_SITE_URL
).replace(/\/$/, '');

export const CANONICAL_SITE_URL = (
  process.env.NEXT_PUBLIC_CANONICAL_SITE_URL?.trim() || DEFAULT_SITE_URL
).replace(/\/$/, '');

export const SUPPORT_EMAIL = 'soporte@conviveconnect.com';
export const WHATSAPP_WEBHOOK_PATH = '/api/coco/whatsapp';
// Número público compartido con Norma. Su enrutador abre la conversación con CoCo solo si el
// primer mensaje es el saludo exacto: "Hola CoCo, administro un edificio" lo contesta Norma.
export const COCO_SALES_WHATSAPP_URL = `https://wa.me/56999474056?text=${encodeURIComponent('Hola CoCo')}`;
export const DEMO_COMMUNITY_ID = '11111111-1111-1111-1111-111111111111';

/** Comunidades donde se hacen pruebas: la demo antigua y "Condominio Demo Principal". No cuentan en las métricas. */
export const TEST_COMMUNITY_IDS: ReadonlySet<string> = new Set([DEMO_COMMUNITY_ID, '00000000-0000-0000-0000-000000000000']);

// Proveedores internos del sistema (p. ej. la mesa de ayuda que usa Agent
// Center para crear tickets). No deben aparecer en el directorio publico.
export const INTERNAL_SERVICE_PROVIDER_IDS: readonly string[] = [
    'b392cf17-0006-4000-8000-000000000010', // Mesa de ayuda interna
];

// Detectar si estamos corriendo en un dispositivo movil (Capacitor).
export const isNative = typeof window !== 'undefined' &&
  window.location.protocol === 'capacitor:';

// En el celular no podemos usar "/api/..." relativo, necesitamos la URL absoluta de producción.
export const API_BASE_URL = PUBLIC_SITE_URL;

export const getPublicUrl = (path = ''): string => {
  const cleanPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  return `${PUBLIC_SITE_URL}${cleanPath}`;
};

/**
 * Helper para construir URLs de API.
 * @param path El path de la api empezando con / (ej: /api/coco)
 */
export const getApiUrl = (path: string): string => {
  // En el navegador web usamos rutas relativas para evitar CORS y permitir previews de Vercel.
  if (typeof window !== 'undefined' && !isNative) {
    return path;
  }

  const baseUrl = API_BASE_URL.endsWith('/') ? API_BASE_URL.slice(0, -1) : API_BASE_URL;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;

  return `${baseUrl}${cleanPath}`;
};
