"use client";

import { CommercialDemo } from "@/components/admin/CommercialDemo";
import { isDemoAdmin } from "@/lib/commercialDemo";
import { useAuth } from "@/lib/authContext";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import CoCo from "@/components/CoCo/CoCo";
import { IntercomCallWatcher } from "@/components/intercom/IntercomCallWatcher";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { AdminShell } from "@/components/cc/AdminShell";
import { useToast } from "@/components/ui/Toast";
import { ACCESS_DENIED_QUERY, ACCESS_DENIED_VALUE } from "@/lib/roleAccess";
import { BiometricLockGate } from "@/components/native/BiometricLockGate";
import { NeighborModeGateScreen } from "@/components/neighbor/NeighborModeGate";
import { NeighborModeBanner } from "@/components/neighbor/NeighborModeBanner";
import { InviteNeighborsButton } from "@/components/neighbor/InviteNeighborsButton";
import { neighborModeGateFor } from "@/lib/neighborMode";
import { COMMUNITY_MODULES, disabledModuleForPath, disabledModulesOf } from "@/lib/community/modules";

export default function DashboardLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return <DashboardShell>{children}</DashboardShell>;
}

function DashboardShell({
    children,
}: {
    children: React.ReactNode;
}) {
    const { user, loading } = useAuth();
    const router = useRouter();
    const pathname = usePathname();
    const { toast } = useToast();
    const [timeString, setTimeString] = useState("");

    // Hydration-safe clock
    useEffect(() => {
        const updateTime = () => {
            setTimeString(
                new Date().toLocaleString("es-CL", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    hour: "2-digit",
                    minute: "2-digit",
                })
            );
        };
        updateTime();
        const interval = setInterval(updateTime, 60000);
        return () => clearInterval(interval);
    }, []);

    useEffect(() => {
        if (!loading && !user) {
            const next = pathname && pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
            router.replace(`/login${next}`);
        }
    }, [loading, pathname, user, router]);

    useEffect(() => {
        if (typeof window === "undefined") return;
        const params = new URLSearchParams(window.location.search);
        if (params.get(ACCESS_DENIED_QUERY) !== ACCESS_DENIED_VALUE) return;
        toast({
            title: "No tienes acceso",
            description: "Esa sección no está disponible para tu rol.",
            variant: "destructive",
        });
        router.replace(pathname);
    }, [pathname, router, toast]);

    useEffect(() => {
        const routeTitles: Record<string, string> = {
            '/home': 'Inicio',
            '/agent-center': 'Agent Center',
            '/marketing/reels': 'Reels Agent',
            '/marketplace': 'Marketplace',
            '/resident/servicios': 'Cuentas',
            '/resident/ahorro': 'Mi ahorro familiar',
            '/resident/salud': 'Mi plan de salud',
            '/resident/supermercado': 'Supermercado y Compras Grupales',
            '/amenities': 'Reservas de Instalaciones',
            '/expenses': 'Gastos Comunes',
            '/estacionamientos': 'Estacionamientos',
            '/votaciones': 'Votaciones',
            '/notifications': 'Notificaciones',
            '/feed': 'Avisos y Comunicaciones',
            '/convivencia': 'Convivencia',
            '/admin/convivencia': 'Gestion de Convivencia',
            '/chat': 'CoCo AI Chat',
            '/social': 'Red Social',
            '/directorio': 'Directorio de Vecinos',
            '/profile': 'Mi Perfil',
            '/showcase': 'Lienzo de Diseño',
            '/services': 'Solicitudes de Servicio',
            '/concierge': 'Turno activo',
            '/concierge/visitors': 'Registro de Visitas',
            '/concierge/packages': 'Encomiendas y Paquetes',
            '/resident/packages': 'Mis Encomiendas',
            '/admin/users': 'Usuarios y Accesos',
            '/admin/units': 'Departamentos y Copropiedad',
            '/admin/consumo': 'Consumo de Agua',
            '/admin/finanzas': 'Gastos Comunes y Facturación',
            '/admin/mantenimiento': 'Operaciones e Incidencias',
            '/admin/votaciones': 'Votaciones y Encuestas',
            '/admin/training': 'Capacitación y Cursos IA',
            '/superadmin': 'Consola SuperAdmin',
            '/datawise/crm': 'CRM comercial',
        };

        const currentTitle = routeTitles[pathname] || '';
        document.title = currentTitle 
            ? `${currentTitle} | Convive Connect` 
            : 'Convive Connect - Tu comunidad, más humano que nunca';
    }, [pathname]);

    if (loading || !user) return null;

    const initials = user.name
        ? user.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()
        : "U";

    const roleLabels: Record<string, string> = {
        admin: "Administrador",
        concierge: "Conserjería",
        resident: "Residente",
    };
    const personal = user.role === "resident" && !user.communityId;
    const buildingName = user.communityName || "Mi comunidad";
    // Modo vecino: las pantallas de la administración muestran cómo invitarla.
    // También para quien espera validación en un edificio ya administrado.
    const pendingValidation = user.communityManaged !== false && user.residenceVerified === false;
    const neighborGate = user.communityManaged === false || pendingValidation ? neighborModeGateFor(pathname) : null;
    // Módulo que la comunidad apagó (p. ej. estacionamientos en un condominio de casas).
    const offModule = pathname ? disabledModuleForPath(pathname, disabledModulesOf(user.disabledModules)) : null;


    // Admin, Concierge, & Resident wrapped in responsive AdminShell layout
    const roleMapped = user.role === "concierge" ? "conserje" : user.role === "resident" ? "resident" : "admin";

    return (
        <div className="min-h-screen" style={{ background: "var(--cc-ivory)" }}>
            <ErrorBoundary name="AdminShell Wrapper">
                <AdminShell
                    activeHref={pathname}
                    role={roleMapped}
                    personal={personal}
                    user={{
                        name: user.name,
                        initials,
                        roleLabel: personal ? "Cuenta personal" : roleLabels[user.role] || "Miembro",
                    }}
                    building={buildingName}
                    rightSubtitle={timeString}
                >
                    <ErrorBoundary name={`Contenido ${pathname}`} resetKey={pathname}>
                        {user.communityManaged === false && !neighborGate && pathname ? (
                            <NeighborModeBanner pathname={pathname} buildingName={user.communityName} />
                        ) : null}
                        {/* Comunidad administrada: los residentes también invitan vecinos desde Inicio. */}
                        {!personal && user.communityManaged !== false && user.role === "resident" && pathname === "/home" ? (
                            <div className="mb-4 flex flex-col gap-2 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <p className="text-sm cc-text-secondary"><strong className="cc-text-primary">¿Tus vecinos todavía no están?</strong> Invítalos: la administración confirma que viven aquí.</p>
                                <InviteNeighborsButton variant="secondary" />
                            </div>
                        ) : null}
                        {offModule ? (
                            <div className="mx-auto max-w-xl rounded-2xl border p-6 text-center" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <p className="text-lg font-semibold cc-text-primary">{COMMUNITY_MODULES[offModule].label} no está activo en {user.communityName || "tu comunidad"}</p>
                                <p className="mt-2 text-sm cc-text-secondary">La comunidad lo dejó fuera porque no aplica. Si lo necesitas, pídeselo a la administración.</p>
                            </div>
                        ) : neighborGate ? <NeighborModeGateScreen gate={neighborGate} buildingName={user.communityName} pendingValidation={pendingValidation} /> :
                            isDemoAdmin(user) ? <CommercialDemo key={pathname} path={pathname}>{children}</CommercialDemo> : children}
                    </ErrorBoundary>
                </AdminShell>
            </ErrorBoundary>
            {!personal && pathname !== "/chat" && (
                <ErrorBoundary name="CoCo Widget">
                    <CoCo />
                </ErrorBoundary>
            )}
            <ErrorBoundary name="Bloqueo biométrico">
                <BiometricLockGate userId={user.id} />
            </ErrorBoundary>
            {!personal && user.role === "resident" && (
                <ErrorBoundary name="Citófono">
                    <IntercomCallWatcher />
                </ErrorBoundary>
            )}
        </div>
    );
}
