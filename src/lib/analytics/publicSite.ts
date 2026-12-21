/**
 * Medición GA4 del sitio público (conviveconnect.com).
 * El ID de medición entra solo por NEXT_PUBLIC_GA_ID. Este módulo no conoce
 * el ID real y rechaza el marcador de la documentación (solo equis) para que
 * no quede escrito en el HTML.
 */

const GA_MEASUREMENT_ID = /^G-[A-Z0-9]+$/;

/** Paneles con sesión. El proxy exige login en estos prefijos. */
export const AUTHENTICATED_PANEL_PREFIXES = [
  "/admin",
  "/agent-center",
  "/amenities",
  "/chat",
  "/comunicaciones",
  "/concierge",
  "/convivencia",
  "/directorio",
  "/embarcaciones",
  "/estacionamientos",
  "/expenses",
  "/feed",
  "/home",
  "/marketing",
  "/marketplace",
  "/notifications",
  "/payment-sandbox",
  "/privacy-center",
  "/profile",
  "/resident",
  "/services",
  "/social",
  "/staff",
  "/superadmin",
  "/datawise",
  "/training",
  "/votaciones",
] as const;

/** Rutas que no son el sitio público: API, portales con token y assets. */
const UNMEASURED_PREFIXES = ["/api", "/proveedor", "/fiscalizador", "/_next"] as const;

function normalizePath(pathname: string): string {
  const withoutQuery = pathname.split("?")[0]?.split("#")[0] ?? "";
  if (!withoutQuery.startsWith("/")) return "/";
  if (withoutQuery.length > 1 && withoutQuery.endsWith("/")) return withoutQuery.slice(0, -1);
  return withoutQuery;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isAuthenticatedPanelPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  return AUTHENTICATED_PANEL_PREFIXES.some(prefix => matchesPrefix(path, prefix));
}

export function isPublicAnalyticsPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  if (isAuthenticatedPanelPath(path)) return false;
  if (UNMEASURED_PREFIXES.some(prefix => matchesPrefix(path, prefix))) return false;
  return true;
}

/**
 * ID listo para interpolar en gtag. Vacío, Universal Analytics y un marcador
 * hecho solo de equis devuelven null.
 */
export function publicGaMeasurementId(raw: string | null | undefined): string | null {
  const id = (raw ?? "").trim().toUpperCase();
  if (!GA_MEASUREMENT_ID.test(id)) return null;
  if (/^G-X+$/.test(id)) return null;
  return id;
}

/**
 * Listener de clics del sitio público. Va en el mismo script con nonce que
 * gtag, así que CSP (`strict-dynamic`) lo permite sin `unsafe-inline`.
 * No envía el href: un mailto trae el correo y no debe salir a Analytics.
 */
export function publicLeadClickListenerSource(): string {
  return [
    "function ccEndsWithDomain(host, name) {",
    "  var suffix = '.' + name;",
    "  return host.length > name.length && host.indexOf(suffix) === host.length - suffix.length;",
    "}",
    "function ccHostnameOf(value) {",
    "  var rest = '';",
    "  if (value.indexOf('https://') === 0) rest = value.slice(8);",
    "  else if (value.indexOf('http://') === 0) rest = value.slice(7);",
    "  else if (value.indexOf('//') === 0) rest = value.slice(2);",
    "  else return '';",
    "  var cut = rest.length;",
    "  var slash = rest.indexOf('/');",
    "  var question = rest.indexOf('?');",
    "  var hash = rest.indexOf('#');",
    "  if (slash >= 0 && slash < cut) cut = slash;",
    "  if (question >= 0 && question < cut) cut = question;",
    "  if (hash >= 0 && hash < cut) cut = hash;",
    "  var host = rest.slice(0, cut);",
    "  var at = host.lastIndexOf('@');",
    "  if (at >= 0) host = host.slice(at + 1);",
    "  var colon = host.lastIndexOf(':');",
    "  if (colon >= 0 && host.indexOf(':') === colon) host = host.slice(0, colon);",
    "  if (host.charAt(host.length - 1) === '.') host = host.slice(0, -1);",
    "  return host;",
    "}",
    "function ccLeadFromHref(href) {",
    "  var value = String(href || '').trim();",
    "  if (!value) return null;",
    "  var lower = value.toLowerCase();",
    "  if (lower.indexOf('mailto:') === 0) return { event: 'generate_lead', method: 'mailto' };",
    "  if (lower.indexOf('whatsapp:') === 0) return { event: 'generate_lead', method: 'whatsapp' };",
    "  var host = ccHostnameOf(lower);",
    "  if (!host) return null;",
    "  if (host === 'wa.me' || ccEndsWithDomain(host, 'wa.me') || host === 'whatsapp.com' || ccEndsWithDomain(host, 'whatsapp.com')) {",
    "    return { event: 'generate_lead', method: 'whatsapp' };",
    "  }",
    "  if (host === 'linkedin.com' || ccEndsWithDomain(host, 'linkedin.com') || host === 'lnkd.in' || ccEndsWithDomain(host, 'lnkd.in')) {",
    "    return { event: 'click_linkedin' };",
    "  }",
    "  return null;",
    "}",
    "document.addEventListener('click', function (event) {",
    "  var node = event.target;",
    "  if (!node) return;",
    "  if (node.nodeType === 3) node = node.parentElement;",
    "  if (!node || typeof node.closest !== 'function') return;",
    "  var link = node.closest('a[href]');",
    "  if (!link || typeof window.gtag !== 'function') return;",
    "  var lead = ccLeadFromHref(link.getAttribute('href') || '');",
    "  if (!lead) return;",
    "  if (lead.event === 'generate_lead') {",
    "    window.gtag('event', 'generate_lead', { method: lead.method, transport_type: 'beacon' });",
    "    return;",
    "  }",
    "  if (lead.event === 'click_linkedin') {",
    "    window.gtag('event', 'click_linkedin', { transport_type: 'beacon' });",
    "  }",
    "}, true);",
  ].join("\n");
}
