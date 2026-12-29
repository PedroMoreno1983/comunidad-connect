/* src/components/cc/Sidebar.tsx ─────────────────────────────── */
"use client";
/* eslint-disable @next/next/no-img-element -- Sidebar avatars may be Supabase URLs or local data previews. */

import { CoCoMark } from "@/components/CoCo/CoCoMark";
import * as React from "react";
import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/authContext";
import { isPlatformCreatorEmail } from "@/lib/platformAccess";
import { NavigationService } from "@/lib/api";
import { neighborModeGateFor } from "@/lib/neighborMode";
import { clsx } from "clsx";
import {
  PiggyBank,
  Activity,
  Car,
  Home,
  ShoppingBag,
  Store,
  Wrench,
  Users,
  LogOut,
  Package,
  ClipboardList,
  Calendar,
  DollarSign,
  Menu,
  X,
  PieChart,
  QrCode,
  Shield,
  Vote,
  MessageSquare,
  Waves,
  Zap,
  Sailboat,
  UserCircle,
  GraduationCap,
  Upload,
  Briefcase,
  Clapperboard,
  Sparkles,
  Bell,
  HeartHandshake,
  HeartPulse,
  Landmark
} from "lucide-react";
import { Brand } from "./Brand";
import { useProductCapabilities } from "@/hooks/useProductCapabilities";
import type { ProductCapabilityKey, ResidentNavigationContext } from "@/lib/types";

type Role = "admin" | "conserje" | "resident";
type ActiveSidebarUser = {
  role?: "admin" | "resident" | "concierge";
  name?: string;
  email: string;
  communityId?: string;
  photo?: string | null;
  avatarUrl?: string | null;
  features?: Record<string, boolean>;
  communityManaged?: boolean;
};

const ACCENT: Record<Role, string> = {
  admin:    "var(--cc-copper)",
  conserje: "var(--cc-amber)",
  resident: "var(--cc-sage)",
};

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  concierge: "Conserjería",
  resident: "Residente",
};

const ROLE_BADGE_CLASSES: Record<string, string> = {
  admin: "bg-[var(--cc-copper-tint)] text-[var(--cc-copper)] border-[rgba(156, 86, 54,0.15)]",
  concierge: "bg-[var(--cc-amber-tint)] text-[var(--cc-amber)] border-[rgba(201,154,74,0.15)]",
  resident: "bg-[var(--cc-sage-tint)] text-[var(--cc-sage)] border-[rgba(95, 122, 70,0.15)]",
};

type SidebarProps = {
  role?: Role;
  activeHref?: string;
  user?: { name: string; initials: string; roleLabel: string };
  personal?: boolean;
};

type SidebarLink = {
  href: string;
  label: string;
  icon: React.ElementType;
  roles: string[];
  feature?: string;
  premium?: boolean;
  creatorOnly?: boolean;
  capability?: ProductCapabilityKey;
  requiresMarketplaceListing?: boolean;
  requiresServiceProvider?: boolean;
  /** Solo aparece si la comunidad encendió esa función (features[feature] === true). */
  optIn?: boolean;
};

export function Sidebar({ role: propRole, activeHref: propActiveHref, user: propUser, personal = false }: SidebarProps) {
  const pathname = usePathname();
  const { user: authUser, logout } = useAuth();
  const router = useRouter();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [hasSuperAdminAccess, setHasSuperAdminAccess] = useState(false);
  const [crmAccount, setCrmAccount] = useState("");
  const [residentNavigation, setResidentNavigation] = useState<ResidentNavigationContext>({
    hasMarketplaceListings: false,
    isServiceProvider: false,
  });
  const capabilities = useProductCapabilities();

  // Close mobile menu on route change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsMobileOpen(false);
  }, [pathname]);

  // Close on escape key
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsMobileOpen(false);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, []);

  const handleLogout = () => {
    if (logout) logout();
    router.push("/");
  };

  const activeUser: ActiveSidebarUser = authUser || {
    role: propRole === "conserje" ? "concierge" : propRole || "admin",
    name: propUser?.name || "Usuario",
    email: "",
    photo: null,
    avatarUrl: null
  };

  useEffect(() => {
    if (activeUser.role !== "admin" || !activeUser.email) return;
    let cancelled = false;

    fetch("/api/superadmin/access", { cache: "no-store" })
      .then(response => (response.ok ? response.json() : { allowed: false }))
      .then((payload: { allowed?: boolean }) => {
        if (!cancelled) setHasSuperAdminAccess(payload.allowed === true);
      })
      .catch(() => {
        if (!cancelled) setHasSuperAdminAccess(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeUser.email, activeUser.role]);
  useEffect(() => {
    if (personal || activeUser.role !== "resident" || !authUser?.id) return;

    let cancelled = false;
    NavigationService.getResidentContext(authUser.id)
      .then(context => {
        if (!cancelled) setResidentNavigation(context);
      })
      .catch(() => {
        if (!cancelled) setResidentNavigation({ hasMarketplaceListings: false, isServiceProvider: false });
      });

    return () => {
      cancelled = true;
    };
  }, [activeUser.role, authUser?.id, personal]);

  const role: Role = (activeUser.role === "concierge" ? "conserje" : activeUser.role === "resident" ? "resident" : "admin") as Role;
  const accent = ACCENT[role];
  const activeHref = propActiveHref || pathname;
  const isPlatformCreator = isPlatformCreatorEmail(activeUser.email);

  const menuSections = personal ? [
    {
      title: "MI HOGAR",
      links: [
        { href: "/home", label: "Inicio", icon: Home, roles: ["resident"] },
        { href: "/chat", label: "Preguntar a CoCo", icon: CoCoMark, roles: ["resident"] },
        { href: "/resident/servicios", label: "Cuentas", icon: Zap, roles: ["resident"] },
        { href: "/resident/ahorro", label: "Mi ahorro familiar", icon: PiggyBank, roles: ["resident"] },
        { href: "/resident/salud", label: "Mi plan de salud", icon: HeartPulse, roles: ["resident"] },
        { href: "/resident/supermercado", label: "Supermercado", icon: Store, roles: ["resident"] },
        { href: "/services", label: "Técnicos", icon: Wrench, roles: ["resident"] },
      ],
    },
    {
      title: "AJUSTES",
      links: [
        { href: "/profile", label: "Mi perfil y privacidad", icon: UserCircle, roles: ["resident"] },
        { href: "/bienvenida", label: "Vincular comunidad", icon: Users, roles: ["resident"] },
      ],
    },
  ] : [
    {
      title: "INTELIGENCIA OPERATIVA",
      links: [
        { href: "/chat", label: "Preguntar a CoCo", icon: CoCoMark, roles: ["admin", "resident", "concierge"] },
        { href: "/agent-center", label: "Revisar propuestas", icon: Sparkles, roles: ["admin"], premium: true },
        { href: "/marketing/reels", label: "Reels Agent", icon: Clapperboard, roles: ["admin"], premium: true, creatorOnly: true, capability: "marketingReels" as ProductCapabilityKey },
      ]
    },
    {
      title: "MI TURNO",
      links: [
        { href: "/concierge", label: "Turno activo", icon: Home, roles: ["concierge"] },
        { href: "/concierge#bitacora", label: "Bitácora", icon: Activity, roles: ["concierge"] },
        { href: "/concierge#handover", label: "Entrega de turno", icon: ClipboardList, roles: ["concierge"] },
      ]
    },
    {
      title: "COMUNIDAD",
      links: [
        { href: "/home", label: "Inicio", icon: Home, roles: ["admin", "resident"] },
        { href: "/notifications", label: "Notificaciones", icon: Bell, roles: ["admin", "resident"] },
        { href: "/feed", label: "Comunicaciones", icon: MessageSquare, roles: ["resident"] },
        { href: "/comunicaciones", label: role === "conserje" ? "Comunicaciones y avisos" : "Comunicaciones", icon: MessageSquare, roles: ["admin", "concierge"] },
        { href: "/directorio", label: "Directorio", icon: Users, roles: ["resident", "admin"] },
        { href: "/amenities", label: "Espacios Comunes", icon: Calendar, roles: ["concierge"], feature: "amenities" },
      ]
    },
    {
      title: "AULA & INTELIGENCIA IA",
      links: [
        { href: "/staff/training", label: "Aula Virtual IA", icon: GraduationCap, roles: ["concierge", "admin"] },
        // Generador de Cursos oculto temporalmente a pedido de negocio (2026-07). La ruta /admin/training sigue existiendo.
      ]
    },
    {
      title: "MI HOGAR",
      links: [
        { href: "/expenses", label: "Mis Gastos", icon: DollarSign, roles: ["resident"] },
        { href: "/resident/consumo", label: "Mi Consumo de Agua", icon: Waves, roles: ["resident"], feature: "water" },
        { href: "/resident/servicios", label: "Cuentas", icon: Zap, roles: ["resident", "admin"] },
        { href: "/resident/ahorro", label: "Mi ahorro familiar", icon: PiggyBank, roles: ["resident"] },
        { href: "/resident/salud", label: "Mi plan de salud", icon: HeartPulse, roles: ["resident"] },
        { href: "/embarcaciones", label: "Embarcaciones", icon: Sailboat, roles: ["resident", "admin"], feature: "lake", optIn: true },
        { href: "/resident/packages", label: "Mis Encomiendas", icon: Package, roles: ["resident"] },
        { href: "/resident/invitations", label: "Mis Invitaciones", icon: QrCode, roles: ["resident"] },
        { href: "/resident/cases", label: "Mis Casos CoCo", icon: CoCoMark, roles: ["resident"], feature: "coco_ai" },
      ]
    },
    {
      title: "SERVICIOS DE LA COMUNIDAD",
      links: [
        { href: "/estacionamientos", label: "Estacionamientos", icon: Car, roles: ["resident"], feature: "parking" },
        { href: "/amenities", label: "Espacios Comunes", icon: Calendar, roles: ["resident", "admin"], feature: "amenities" },
        { href: "/marketplace", label: "Marketplace", icon: ShoppingBag, roles: ["resident", "admin"] },
        { href: "/resident/supermercado", label: "Supermercado", icon: Store, roles: ["resident"] },
        // Convivencia vive aca y no en COMUNIDAD porque su carril principal es
        // el abasto comunitario, que es un servicio: queda junto al Supermercado
        // individual, que es la version de una sola familia de lo mismo.
        { href: "/convivencia", label: "Convivencia", icon: HeartHandshake, roles: ["resident"] },
        { href: "/services", label: "Directorio Servicios", icon: Wrench, roles: ["resident", "admin"], feature: "maintenance" },
        { href: "/votaciones", label: "Votaciones", icon: Vote, roles: ["resident", "admin"], feature: "voting" },
        { href: "/votaciones/asambleas", label: "Asambleas", icon: Landmark, roles: ["resident"] },
      ]
    },
    {
      title: "SI OFREZCO SERVICIOS",
      links: [
        { href: "/marketplace?view=mine", label: "Mis Publicaciones", icon: ShoppingBag, roles: ["resident"], requiresMarketplaceListing: true },
        { href: "/services?view=requests", label: "Mis Solicitudes", icon: ClipboardList, roles: ["resident"], feature: "maintenance" },
        { href: "/services/provider-dashboard", label: "Panel Proveedor", icon: Briefcase, roles: ["resident"], feature: "maintenance", requiresServiceProvider: true },
      ]
    },
    {
      title: role === "conserje" ? "RECEPCIÓN" : "CONSERJERÍA",
      links: [
        { href: "/concierge/visitors", label: "Visitas", icon: Shield, roles: ["concierge", "admin"] },
        { href: "/concierge/packages", label: "Paquetería", icon: Package, roles: ["concierge", "admin"] },
        { href: "/estacionamientos", label: "Estacionamientos", icon: Car, roles: ["concierge"], feature: "parking" },
        { href: "/concierge#incidencias", label: "Incidencias", icon: Wrench, roles: ["concierge"] },
        { href: "/directorio", label: "Directorio", icon: Users, roles: ["concierge"] },
      ]
    },
    {
      title: "ADMINISTRACIÓN",
      links: [
        { href: "/admin/finanzas", label: "Control Finanzas", icon: PieChart, roles: ["admin"] },
        { href: "/admin/units", label: "Unidades", icon: Home, roles: ["admin"] },
        { href: "/admin/laboratorio-lider", label: "Laboratorio Líder", icon: Store, roles: ["admin"] },
        { href: "/admin/asambleas", label: "Asambleas", icon: Landmark, roles: ["admin"] },
        { href: "/estacionamientos?tab=admin", label: "Estacionamientos", icon: Car, roles: ["admin"], feature: "parking" },
        { href: "/admin/consumo", label: "Control Hídrico", icon: Waves, roles: ["admin"], feature: "water" },
        { href: "/admin/convivencia", label: "Gestion de Convivencia", icon: HeartHandshake, roles: ["admin"] },
        { href: "/admin/mantenimiento", label: "Mantenimiento", icon: Wrench, roles: ["admin"], feature: "maintenance" },
        { href: "/admin/operations", label: "Centro Operativo", icon: Activity, roles: ["admin"] },
        { href: "/admin/users", label: "Usuarios", icon: Users, roles: ["admin"] },
        { href: "/admin/onboarding", label: "Carga Masiva de Datos", icon: Upload, roles: ["admin"], feature: "coco_ai" },
        { href: "/admin/whatsapp", label: "WhatsApp CoCo", icon: CoCoMark, roles: ["admin"], feature: "coco_ai", creatorOnly: true },
      ]
    },
    {
      title: "AJUSTES",
      links: [
        { href: "/profile", label: "Mi perfil y privacidad", icon: UserCircle, roles: ["admin", "resident", "concierge"] },
      ]
    }
  ];

  useEffect(() => {
    const email = activeUser.email || "";
    if (!email.toLowerCase().endsWith("@datawiseconsultoria.com")) return;
    const controller = new AbortController();
    fetch("/api/datawise/access", { cache: "no-store", signal: controller.signal })
      .then(r => r.ok ? r.json() : { allowed: false })
      .then(x => setCrmAccount(x.allowed === true ? email : ""))
      .catch(() => { if (!controller.signal.aborted) setCrmAccount(""); });
    return () => controller.abort();
  }, [activeUser.email]);
  if (crmAccount && crmAccount === activeUser.email) {
    menuSections.push({title:"DATAWISE", links:[
      {href:"/datawise/crm",label:"CRM comercial",icon:Users,roles:["admin"]}
    ]});
  }
  if (!personal && hasSuperAdminAccess) {
    menuSections.push({
      title: "SaaS SUPERADMIN",
      links: [
        { href: "/superadmin", label: "Panel SaaS", icon: Shield, roles: ["admin"] },
        { href: "/superadmin/providers", label: "Proveedores", icon: Wrench, roles: ["admin"] }
      ]
    });
  }

  const canShowLink = (link: SidebarLink) => {
    if (!link.roles.includes(activeUser.role || "resident")) return false;
    if (link.creatorOnly && !isPlatformCreator) return false;
    if (link.href === "/showcase") return false;
    // Modo vecino (edificio sin administración en Convive): las pantallas que
    // dependen de la administración no aparecen en el menú. Si alguien llega
    // por un enlace, el layout muestra cómo invitar a la administración.
    if (activeUser.communityManaged === false && neighborModeGateFor(link.href)) return false;
    if (link.capability && !capabilities[link.capability]) return false;
    if (link.requiresMarketplaceListing && !residentNavigation.hasMarketplaceListings) return false;
    if (link.requiresServiceProvider && !residentNavigation.isServiceProvider) return false;
    if (link.optIn && link.feature && activeUser.features?.[link.feature] !== true) return false;
    if (link.feature && activeUser.features) {
      if (activeUser.features[link.feature] === false) return false;
    }
    return true;
  };

  const allVisibleHrefs = menuSections.flatMap((section) => section.links.filter(canShowLink).map((l) => l.href));

  const avatarSrc = activeUser.photo || activeUser.avatarUrl;
  const displayName = activeUser.name
    ? (activeUser.name.includes("@")
        ? (activeUser.name.split("@")[0].split(".")[0].charAt(0).toUpperCase() + activeUser.name.split("@")[0].split(".")[0].slice(1))
        : activeUser.name)
    : "Usuario";

  const initials = propUser?.initials || (activeUser.name
    ? activeUser.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()
    : "U");

  const roleLabel = propUser?.roleLabel || ROLE_LABELS[activeUser.role || "resident"] || "Miembro";
  const roleBadgeClass = ROLE_BADGE_CLASSES[activeUser.role || "resident"] || ROLE_BADGE_CLASSES.resident;

  const sidebarContent = (
    <div className="flex flex-col h-full overflow-y-auto" style={{ padding: "24px 18px" }}>
      {/* Brand Header */}
      <div className="mb-9 px-1">
        <Brand size={17} withMark />
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 space-y-6">
        {menuSections.map((section, sIdx) => {
          const validLinks = section.links.filter(canShowLink);
          if (validLinks.length === 0) return null;

          return (
            <div key={sIdx} className="space-y-1">
              <div className="cc-eyebrow mb-2" style={{ padding: "0 8px" }}>
                {section.title}
              </div>
              {validLinks.map((n) => {
                const Active = n.href === activeHref || (
                  n.href !== "/home" &&
                  activeHref.startsWith(`${n.href}/`) &&
                  !allVisibleHrefs.some((h) => h !== n.href && h.length > n.href.length && (h === activeHref || activeHref.startsWith(`${h}/`)))
                );
                const Icon = n.icon;
                const isPremium = "premium" in n && n.premium === true;
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    className={clsx(
                      "flex items-center gap-2.5 text-[13px] mb-0.5 transition-colors",
                      isPremium && "relative overflow-hidden"
                    )}
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      background: isPremium
                        ? Active
                          ? "linear-gradient(135deg, var(--cc-ink), var(--cc-copper))"
                          : "linear-gradient(135deg, rgba(26,22,18,0.08), rgba(156, 86, 54,0.15))"
                        : Active
                          ? "var(--cc-paper)"
                          : "transparent",
                      border: `1px solid ${Active || isPremium ? "var(--cc-line)" : "transparent"}`,
                      color: isPremium && Active ? "white" : Active ? "var(--cc-ink)" : "var(--cc-ink-muted)",
                      fontWeight: Active ? 500 : 400,
                    }}
                  >
                    <Icon size={Icon === CoCoMark ? 20 : 15} color={isPremium && Active ? "white" : Active ? accent : isPremium ? "var(--cc-copper)" : "var(--cc-ink-muted)"} strokeWidth={Active ? 1.8 : 1.5} />
                    <span className="flex-1 truncate">{n.label}</span>
                    {isPremium && (
                      <span className={clsx("rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider", Active ? "bg-white/15 text-white" : "bg-[var(--cc-paper)] text-[var(--cc-copper)]")}>
                        IA
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* User Info / Profile Card at bottom */}
      <div
        className="mt-8 flex items-center gap-2.5 rounded-xl border bg-paper"
        style={{ padding: 12, borderColor: "var(--cc-line)" }}
      >
        <div
          className="grid place-items-center font-mono text-[11px] font-semibold text-white overflow-hidden"
          style={{ width: 32, height: 32, borderRadius: 999, background: accent }}
        >
          {avatarSrc ? (
            <img src={avatarSrc} alt={displayName} className="h-full w-full object-cover" />
          ) : (
            initials
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[12px] font-medium truncate">{displayName}</div>
          <span className={clsx("inline-block rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider border", roleBadgeClass)}>
            {roleLabel}
          </span>
        </div>
        <button onClick={handleLogout} className="text-slate-400 hover:text-slate-600 transition-colors p-1" title="Cerrar sesión">
          <LogOut size={13} />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile Menu Button */}
      <button
        onClick={() => setIsMobileOpen(!isMobileOpen)}
        aria-label={isMobileOpen ? "Cerrar menú" : "Abrir menú"}
        className="fixed left-3 z-50 rounded-lg border border-subtle bg-surface p-2.5 shadow-sm cc-text-primary lg:hidden"
        style={{ top: "12px" }}
      >
        {isMobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
      </button>

      {/* Mobile Overlay */}
      {isMobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      {/* Mobile Sidebar */}
      {isMobileOpen && (
        <div
          id="mobile-sidebar"
          className="fixed inset-y-0 left-0 z-40 flex h-dvh w-[240px] flex-col border-r border-subtle bg-surface shadow-xl lg:hidden"
          style={{ background: "var(--cc-paper-warm)" }}
        >
          {sidebarContent}
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside
        className="sticky z-10 hidden lg:flex w-[240px] flex-col border-r border-subtle bg-surface shrink-0"
        style={{
          background: "var(--cc-paper-warm)",
          top: "0px",
          height: "100vh",
        }}
      >
        {sidebarContent}
      </aside>
    </>
  );
}
