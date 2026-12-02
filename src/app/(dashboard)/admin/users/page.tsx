"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import {
    CheckCheck,
    Copy,
    HardHat,
    Key,
    Mail,
    Search,
    Shield,
    User,
    UserPlus,
    Users,
} from "lucide-react";
import { AdminUsersService } from "@/lib/api";
import { PendingResidentsPanel } from "@/components/admin/PendingResidentsPanel";
import { useAuth } from "@/lib/authContext";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { ModuleHeader, ModuleStat } from "@/components/ui/ModuleHeader";
import type { AdminProfile } from "@/lib/types";

type RoleFilter = "all" | "admin" | "resident" | "concierge";

const roleLabels: Record<string, string> = {
    admin: "Administración",
    resident: "Residente",
    concierge: "Conserjería",
};

const roleVariants: Record<string, "admin" | "residente" | "conserje" | "neutral"> = {
    admin: "admin",
    resident: "residente",
    concierge: "conserje",
};

function getUnitLabel(units: AdminProfile["units"]) {
    if (Array.isArray(units) && units.length > 0) return units[0].number;
    if (units && !Array.isArray(units)) return units.number;
    return "-";
}

function getOperationalStatus(profile: AdminProfile) {
    if (!profile.email) return { label: "Sin correo", variant: "warning" as const };
    if (profile.role === "resident" && getUnitLabel(profile.units) === "-") {
        return { label: "Falta unidad", variant: "warning" as const };
    }
    return { label: "Activo", variant: "success" as const };
}

export default function UsersPage() {
    const { user } = useAuth();
    const unitNoun = user?.unitNoun ?? "Depto";
    const [users, setUsers] = useState<AdminProfile[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [communityName, setCommunityName] = useState("Comunidad");
    const [residentCode, setResidentCode] = useState<string | null>(null);
    const [conciergeCode, setConciergeCode] = useState<string | null>(null);
    const [adminCode, setAdminCode] = useState<string | null>(null);
    const [copiedCode, setCopiedCode] = useState<string | null>(null);
    const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
    const [query, setQuery] = useState("");
    const [assigningId, setAssigningId] = useState<string | null>(null);
    const [assignUnitNumber, setAssignUnitNumber] = useState("");
    const [assignError, setAssignError] = useState<string | null>(null);
    const [assignBusy, setAssignBusy] = useState(false);


    useEffect(() => {
        const fetchData = async () => {
            setIsLoading(true);
            try {
                const directory = await AdminUsersService.getDirectory(user?.id);
                setCommunityName(directory.communityName);
                setUsers(directory.users);
            } catch (err) {
                console.error("Error fetching users:", err);
                setUsers([]);
            } finally {
                setIsLoading(false);
            }
            // Aparte: si falla el listado, el código de administración igual se muestra.
            if (user?.role === "admin") {
                const codes = await AdminUsersService.getInviteCodes().catch(() => null);
                setResidentCode(codes?.residentCode ?? null);
                setConciergeCode(codes?.conciergeCode ?? null);
                setAdminCode(codes?.adminCode ?? null);
            }
        };

        fetchData();
    }, [user]);

    const stats = useMemo(() => {
        const residents = users.filter(item => item.role === "resident").length;
        const admins = users.filter(item => item.role === "admin").length;
        const concierge = users.filter(item => item.role === "concierge").length;
        const missingUnit = users.filter(item => item.role === "resident" && getUnitLabel(item.units) === "-").length;

        return { residents, admins, concierge, missingUnit, total: users.length };
    }, [users]);

    const filteredUsers = useMemo(() => {
        const normalized = query.trim().toLowerCase();

        return users.filter(item => {
            const matchesRole = roleFilter === "all" || item.role === roleFilter;
            const searchable = [
                item.name,
                item.email,
                roleLabels[item.role || ""],
                getUnitLabel(item.units),
            ].filter(Boolean).join(" ").toLowerCase();

            return matchesRole && (!normalized || searchable.includes(normalized));
        });
    }, [query, roleFilter, users]);

    const handleCopy = (code: string, type: string) => {
        navigator.clipboard.writeText(code).then(() => {
            setCopiedCode(type);
            setTimeout(() => setCopiedCode(null), 2000);
        });
    };


    async function assignUnitToResident(profileId: string) {
        const unitNumber = assignUnitNumber.trim();
        if (!unitNumber) {
            setAssignError("Ingresa el departamento o unidad.");
            return;
        }
        setAssignBusy(true);
        setAssignError(null);
        try {
            const response = await fetch("/api/admin/users/assign-unit", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ profileId, unitNumber }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(payload.error || "No se pudo asignar la unidad.");
            }
            setAssigningId(null);
            setAssignUnitNumber("");
            // reload directory
            const directory = await AdminUsersService.getDirectory(user?.id);
            setCommunityName(directory.communityName);
            setUsers(directory.users);
        } catch (error) {
            setAssignError(error instanceof Error ? error.message : "No se pudo asignar la unidad.");
        } finally {
            setAssignBusy(false);
        }
    }

    return (
        <div className="mx-auto max-w-7xl space-y-7 px-4 py-8 sm:px-6">
            <ModuleHeader
                eyebrow="Administración"
                title="Usuarios y accesos"
                description="Administra personas, roles, accesos y códigos de invitación. Las propiedades físicas se crean en Unidades; los contactos visibles se consultan en Directorio."
                icon={<Users className="h-5 w-5" />}
                meta={`${communityName} · ${stats.total} usuarios registrados`}
                actions={
                    <Link
                        href="/admin/onboarding"
                        className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium leading-none transition-opacity hover:opacity-90"
                        style={{ background: "var(--cc-copper)", color: "#fff" }}
                    >
                        <UserPlus className="h-4 w-4" />
                            Cargar nómina de usuarios
                    </Link>
                }
            />

            <section className="grid gap-3 md:grid-cols-5">
                <ModuleStat label="Total" value={stats.total} icon={<Users className="h-4 w-4" />} active={roleFilter === "all"} onClick={() => setRoleFilter("all")} />
                <ModuleStat label="Residentes" value={stats.residents} icon={<User className="h-4 w-4" />} active={roleFilter === "resident"} onClick={() => setRoleFilter("resident")} />
                <ModuleStat label="Administración" value={stats.admins} icon={<Shield className="h-4 w-4" />} active={roleFilter === "admin"} onClick={() => setRoleFilter("admin")} />
                <ModuleStat label="Conserjería" value={stats.concierge} icon={<HardHat className="h-4 w-4" />} active={roleFilter === "concierge"} onClick={() => setRoleFilter("concierge")} />
                <ModuleStat label="Pendientes" value={stats.missingUnit} icon={<Key className="h-4 w-4" />} />
            </section>

            <PendingResidentsPanel />

            {(residentCode || conciergeCode || adminCode) && (
                <section className="rounded-xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                    <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                            <h2 className="text-xl leading-none" style={{ fontFamily: "var(--cc-font-display)", color: "var(--cc-ink)" }}>Códigos de invitación</h2>
                            <p className="mt-2 text-sm cc-text-secondary">Comparte cada código según el rol que debe activar la persona.</p>
                        </div>
                        <Badge variant="info">Onboarding controlado</Badge>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                        {residentCode && (
                            <InviteCodeCard
                                title="Residentes"
                                description="Propietarios, arrendatarios e integrantes de una unidad."
                                code={residentCode}
                                copied={copiedCode === "resident"}
                                onCopy={() => handleCopy(residentCode, "resident")}
                                icon={<Users className="h-4 w-4" />}
                            />
                        )}
                        {conciergeCode && (
                            <InviteCodeCard
                                title="Conserjería"
                                description="Personal de turno, accesos, visitas y paqueteria."
                                code={conciergeCode}
                                copied={copiedCode === "concierge"}
                                onCopy={() => handleCopy(conciergeCode, "concierge")}
                                icon={<HardHat className="h-4 w-4" />}
                            />
                        )}
                        {adminCode && (
                            <InviteCodeCard
                                title="Administración"
                                description="Para traspasar o compartir la administración. Quien lo use entra como administrador: compártelo solo con esa persona."
                                code={adminCode}
                                copied={copiedCode === "admin"}
                                onCopy={() => handleCopy(adminCode, "admin")}
                                icon={<Shield className="h-4 w-4" />}
                            />
                        )}
                    </div>
                </section>
            )}

            <section className="rounded-xl border" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                <div className="grid gap-3 p-4 lg:grid-cols-[1fr_auto] lg:items-center" style={{ borderBottom: "1px solid var(--cc-line)" }}>
                    <div className="relative">
                        <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: "var(--cc-ink-tertiary)" }} />
                        <input
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            placeholder="Buscar por nombre, correo, rol o unidad"
                            className="h-11 w-full rounded-xl border pl-10 pr-4 text-sm outline-none transition-colors focus:border-[var(--cc-copper)]"
                            style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}
                        />
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {(["all", "resident", "admin", "concierge"] as RoleFilter[]).map(filter => (
                            <button
                                key={filter}
                                type="button"
                                onClick={() => setRoleFilter(filter)}
                                className="rounded-full px-3.5 py-2 text-xs font-medium transition-colors"
                                style={
                                    roleFilter === filter
                                        ? { background: "var(--cc-ink)", color: "var(--cc-paper)" }
                                        : { background: "var(--cc-paper-warm)", color: "var(--cc-ink-muted)" }
                                }
                            >
                                {filter === "all" ? "Todos" : roleLabels[filter]}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-sm">
                        <thead className="text-[11px] font-medium uppercase tracking-[0.12em] cc-text-tertiary" style={{ borderBottom: "1px solid var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                            <tr>
                                <th className="px-5 py-3">Usuario</th>
                                <th className="px-5 py-3">Rol</th>
                                <th className="px-5 py-3">Unidad</th>
                                <th className="px-5 py-3">Estado</th>
                                <th className="px-5 py-3 text-right">Siguiente accion</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {isLoading ? (
                                <tr>
                                    <td colSpan={5} className="px-5 py-10 text-center text-sm font-semibold cc-text-secondary">
                                        Cargando usuarios...
                                    </td>
                                </tr>
                            ) : filteredUsers.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="p-6">
                                        <EmptyState
                                            icon={<Search className="h-6 w-6" />}
                                            title="Sin resultados"
                                            description="Ajusta el filtro o busca por otro nombre, correo o unidad."
                                            dashed={false}
                                        />
                                    </td>
                                </tr>
                            ) : (
                                filteredUsers.map(profile => {
                                    const name = profile.name || "Usuario sin nombre";
                                    const email = profile.email || "Sin correo";
                                    const unitLabel = getUnitLabel(profile.units);
                                    const role = profile.role || "resident";
                                    const status = getOperationalStatus(profile);

                                    return (
                                        <tr key={profile.id} className="transition-colors hover:bg-[var(--cc-paper-warm)]" style={{ borderTop: "1px solid var(--cc-line)" }}>
                                            <td className="px-5 py-4">
                                                <div className="flex items-center gap-3">
                                                    <div
                                                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm"
                                                        style={{ background: "var(--cc-carbon)", color: "var(--cc-copper-soft)", fontFamily: "var(--cc-font-display)", fontSize: 16 }}
                                                    >
                                                        {name.charAt(0).toUpperCase()}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <p className="truncate font-semibold cc-text-primary">{name}</p>
                                                        <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs cc-text-secondary">
                                                            <Mail className="h-3.5 w-3.5 shrink-0" />
                                                            {email}
                                                        </p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-5 py-4">
                                                <Badge variant={roleVariants[role] || "neutral"}>{roleLabels[role] || role}</Badge>
                                            </td>
                                            <td className="px-5 py-4 font-semibold cc-text-secondary">
                                                {unitLabel === "-" ? "Sin asignar" : `${unitNoun} ${unitLabel}`}
                                            </td>
                                            <td className="px-5 py-4">
                                                <Badge variant={status.variant}>{status.label}</Badge>
                                            </td>
                                            <td className="px-5 py-4 text-right">
                                                {status.variant === "warning" ? (
                                                    assigningId === profile.id ? (
                                                        <div className="flex flex-col items-end gap-2">
                                                            <div className="flex items-center gap-2">
                                                                <input
                                                                    value={assignUnitNumber}
                                                                    onChange={event => setAssignUnitNumber(event.target.value)}
                                                                    placeholder={`${unitNoun} / unidad`}
                                                                    className="w-28 rounded-lg border px-2 py-1.5 text-[13px]"
                                                                    style={{ borderColor: "var(--cc-line-strong)", background: "var(--cc-paper)" }}
                                                                />
                                                                <button
                                                                    type="button"
                                                                    disabled={assignBusy}
                                                                    onClick={() => assignUnitToResident(profile.id)}
                                                                    className="inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-[13px] font-medium cc-text-primary transition-colors hover:bg-[var(--cc-paper-warm)] disabled:opacity-60"
                                                                    style={{ borderColor: "var(--cc-line-strong)" }}
                                                                >
                                                                    {assignBusy ? "Guardando…" : "Guardar"}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    disabled={assignBusy}
                                                                    onClick={() => { setAssigningId(null); setAssignError(null); setAssignUnitNumber(""); }}
                                                                    className="text-[12px] cc-text-secondary"
                                                                >
                                                                    Cancelar
                                                                </button>
                                                            </div>
                                                            {assignError && assigningId === profile.id ? (
                                                                <p className="text-[11px] text-red-600">{assignError}</p>
                                                            ) : null}
                                                        </div>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => { setAssigningId(profile.id); setAssignUnitNumber(""); setAssignError(null); }}
                                                            className="inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-[13px] font-medium cc-text-primary transition-colors hover:bg-[var(--cc-paper-warm)]"
                                                            style={{ borderColor: "var(--cc-line-strong)" }}
                                                        >
                                                            Asignar unidad
                                                        </button>
                                                    )
                                                ) : (
                                                    <Link
                                                        href="/admin/onboarding"
                                                        className="inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-[13px] font-medium cc-text-primary transition-colors hover:bg-[var(--cc-paper-warm)]"
                                                        style={{ borderColor: "var(--cc-line-strong)" }}
                                                    >
                                                        Ver onboarding
                                                    </Link>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    );
}

function InviteCodeCard({
    title,
    description,
    code,
    copied,
    onCopy,
    icon,
}: {
    title: string;
    description: string;
    code: string;
    copied: boolean;
    onCopy: () => void;
    icon: ReactNode;
}) {
    return (
        <div className="rounded-xl border p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
            <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}>
                        {icon}
                    </div>
                    <div>
                        <h3 className="text-[15px] font-medium cc-text-primary">{title}</h3>
                        <p className="mt-1 text-sm leading-5 cc-text-secondary">{description}</p>
                    </div>
                </div>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                <span className="min-w-0 truncate font-mono text-lg tracking-[0.16em]" style={{ color: "var(--cc-copper)" }}>{code}</span>
                <button
                    type="button"
                    onClick={onCopy}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--cc-paper-warm)]"
                    style={{ borderColor: "var(--cc-line-strong)", color: "var(--cc-ink-muted)" }}
                    aria-label={`Copiar codigo ${title}`}
                >
                    {copied ? <CheckCheck className="h-4 w-4" style={{ color: "var(--cc-sage)" }} /> : <Copy className="h-4 w-4" />}
                </button>
            </div>
        </div>
    );
}
