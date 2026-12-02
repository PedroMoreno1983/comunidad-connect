"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Users } from "lucide-react";
import { Brand } from "@/components/cc/Brand";
import { DisplayHeading, Eyebrow } from "@/components/cc/Eyebrow";
import { useToast } from "@/components/ui/Toast";
import { BuildingAddressPicker } from "@/components/auth/BuildingAddressPicker";
import { NeighborInviteService } from "@/lib/api";
import type { GeocodeSuggestion, NeighborInvitePreview, SignupResponse } from "@/lib/types";

export default function SignUpPage() {
    const [fullName, setFullName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [accessCode, setAccessCode] = useState("");
    const [departmentNumber, setDepartmentNumber] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [acceptTerms, setAcceptTerms] = useState(false);
    const [acceptPrivacy, setAcceptPrivacy] = useState(false);
    const [whatsappOptIn, setWhatsappOptIn] = useState(false);
    const [accessCodeError, setAccessCodeError] = useState("");
    // Entrada por residente: sin código, con la dirección del edificio.
    const [signupMode, setSignupMode] = useState<"code" | "address" | "invite" | "personal">("code");
    // /signup?invitacion=<código>: invitación de un vecino por WhatsApp; ya trae el edificio.
    const [invite, setInvite] = useState<NeighborInvitePreview | null>(null);
    // /signup?modo=edificio abre directo en "Mi edificio no usa Convive" (enlace para volantes y QR).
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const invitation = params.get("invitacion");
        if (invitation) {
            void NeighborInviteService.preview(invitation).then(preview => {
                if (!preview) return;
                setInvite(preview);
                setSignupMode("invite");
            });
            return;
        }
        if (params.get("modo") === "edificio") setSignupMode("address");
        if (["personal", "cuentas"].includes(params.get("modo") ?? "")) setSignupMode("personal");
    }, []);
    const [buildingAddress, setBuildingAddress] = useState<GeocodeSuggestion | null>(null);
    const [buildingName, setBuildingName] = useState("");
    const [needsBuildingName, setNeedsBuildingName] = useState(false);
    const [managedBuilding, setManagedBuilding] = useState("");
    const [accessRequest, setAccessRequest] = useState<"idle" | "sending" | "sent">("idle");

    const requestBuildingAccess = async () => {
        setAccessRequest("sending");
        try {
            await fetch('/api/auth/building-access-request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fullName, email, departmentNumber, address: buildingAddress }),
            });
            setAccessRequest("sent");
        } catch {
            setAccessRequest("idle");
            toast({ title: "No se pudo avisar", description: "Intenta de nuevo en unos minutos.", variant: "destructive" });
        }
    };
    const router = useRouter();
    const { toast } = useToast();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (password !== confirmPassword) {
            toast({ title: "Error", description: "Las contraseñas no coinciden", variant: "destructive" });
            return;
        }

        if (password.length < 8) {
            toast({ title: "Error", description: "La contraseña debe tener al menos 8 caracteres", variant: "destructive" });
            return;
        }

        if (signupMode === "code" && !accessCode.trim()) {
            const message = "Debes ingresar un código de invitación";
            setAccessCodeError(message);
            toast({ title: "Error", description: message, variant: "destructive" });
            return;
        }
        if (signupMode === "invite" && !departmentNumber.trim()) {
            toast({ title: "Falta tu departamento", description: "Escribe tu departamento o unidad.", variant: "destructive" });
            return;
        }
        if (signupMode === "address" && (!buildingAddress || !departmentNumber.trim())) {
            toast({ title: "Faltan datos", description: "Elige la dirección de tu edificio y escribe tu departamento.", variant: "destructive" });
            return;
        }
        setManagedBuilding("");

        setAccessCodeError("");
        setLoading(true);
        let signupResult: SignupResponse | null = null;
        try {
            const response = await fetch('/api/auth/signup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fullName,
                    email,
                    password,
                    accessCode: signupMode === "code" ? accessCode : undefined,
                    signupMode,
                    address: signupMode === "address" ? buildingAddress : undefined,
                    buildingName: signupMode === "address" ? buildingName : undefined,
                    inviteCode: signupMode === "invite" ? invite?.code : undefined,
                    departmentNumber,
                    acceptTerms,
                    acceptPrivacy,
                    whatsappOptIn,
                }),
            });
            const result = await response.json() as SignupResponse;
            signupResult = result;
            if (!response.ok && result.code === "BUILDING_MANAGED") {
                setManagedBuilding(result.error || "Tu edificio ya usa Convive.");
                setLoading(false);
                return;
            }
            if (!response.ok && result.code === "BUILDING_NAME_REQUIRED") {
                setNeedsBuildingName(true);
                toast({ title: "Eres el primero de tu edificio", description: "Escribe el nombre del edificio para crearlo en Convive.", variant: "default" });
                setLoading(false);
                return;
            }
            if (!response.ok) {
                const message = result.error || 'No se pudo crear la cuenta.';
                if (message.toLowerCase().includes("código") || message.toLowerCase().includes("invitación")) {
                    setAccessCodeError(message);
                }
                throw new Error(message);
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : "No se pudo crear la cuenta.";
                const title = "No se pudo crear la cuenta";
            toast({ title, description: message, variant: "destructive" });
            setLoading(false);
            return;
        }

        // La cuenta ya existe aunque el correo no haya salido, así que el mensaje
        // no puede decirle que revise una bandeja donde no va a llegar nada.
        if (signupResult?.confirmationEmailSent === false) {
            toast({
                title: "Cuenta creada",
                description: "No pudimos enviarte el correo de verificación en este momento. Tu cuenta está creada: pide el enlace de nuevo desde el inicio de sesión en unos minutos.",
                variant: "success",
            });
        } else {
            toast({
                title: "Cuenta creada",
                description: `Enviamos un enlace de verificación a ${email}. Confirma tu correo antes de iniciar sesión.`,
                variant: "success",
            });
        }
        router.push("/login?check_email=1");
    };

    return (
        <main className="min-h-screen flex" style={{ background: "var(--cc-ivory)" }}>
            <div className="grid w-full lg:grid-cols-[440px_1fr]">
                <section className="flex items-center justify-center p-6 sm:p-12 overflow-y-auto w-full">
                    <div className="w-full max-w-[360px] space-y-7">
                        <div className="flex justify-between items-start">
                            <div>
                        <Eyebrow className="mb-2">Convive Connect</Eyebrow>
                                <DisplayHeading size={36}>
                                    Crear <br />
                                    <em style={{ color: "var(--cc-copper)", fontStyle: "italic" }}>cuenta.</em>
                                </DisplayHeading>
                            </div>
                            <Link href="/" className="grid place-items-center w-9 h-9 rounded-xl border transition-colors hover:bg-paper-warm" style={{ borderColor: "var(--cc-line)" }}>
                                <ArrowLeft size={16} />
                            </Link>
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-4">
                            <Field label="NOMBRE COMPLETO" htmlFor="full-name">
                                <input
                                    id="full-name"
                                    type="text"
                                    value={fullName}
                                    onChange={(e) => setFullName(e.target.value)}
                                    placeholder="Juan Perez"
                                    required
                                    className="w-full px-4 py-3 rounded-xl border bg-[var(--cc-paper)] text-sm focus:outline-none focus:ring-2 focus:ring-[#9C5636] transition-all"
                                    style={{ borderColor: "var(--cc-line-strong)" }}
                                />
                            </Field>

                            <Field label="CORREO ELECTRÓNICO" htmlFor="email">
                                <input
                                    id="email"
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    placeholder="tu@correo.com"
                                    required
                                    className="w-full px-4 py-3 rounded-xl border bg-[var(--cc-paper)] text-sm focus:outline-none focus:ring-2 focus:ring-[#9C5636] transition-all"
                                    style={{ borderColor: "var(--cc-line-strong)" }}
                                />
                            </Field>

                            <div className="space-y-1.5">
                                <div className="flex justify-between items-center">
                                    <label htmlFor="password" className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase block">CONTRASEÑA</label>
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword(!showPassword)}
                                        className="text-xs font-medium text-slate-400 hover:text-slate-600"
                                            aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                                    >
                                        {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                    </button>
                                </div>
                                <input
                                    id="password"
                                    type={showPassword ? "text" : "password"}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder="Mínimo 8 caracteres"
                                    minLength={8}
                                    required
                                    className="w-full px-4 py-3 rounded-xl border bg-[var(--cc-paper)] text-sm focus:outline-none focus:ring-2 focus:ring-[#9C5636] transition-all"
                                    style={{ borderColor: "var(--cc-line-strong)" }}
                                />
                            </div>

                            <Field label="CONFIRMAR CONTRASEÑA" htmlFor="confirm-password">
                                <input
                                    id="confirm-password"
                                    type={showPassword ? "text" : "password"}
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                        placeholder="Repite tu contraseña"
                                    required
                                    className="w-full px-4 py-3 rounded-xl border bg-[var(--cc-paper)] text-sm focus:outline-none focus:ring-2 focus:ring-[#9C5636] transition-all"
                                    style={{ borderColor: "var(--cc-line-strong)" }}
                                />
                            </Field>

                            {signupMode === "invite" && invite && (
                                <p className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: "var(--cc-copper)", background: "var(--cc-copper-tint)" }}>
                                    Te sumas a <strong>{invite.buildingName}</strong> por invitación de {invite.inviterFirstName}.
                                </p>
                            )}

                            {signupMode !== "invite" && (
                            <div className="grid grid-cols-2 gap-1 rounded-xl border p-1 text-xs font-semibold" style={{ borderColor: "var(--cc-line-strong)" }} role="tablist">
                                {([["code", "Tengo código"], ["address", "Mi edificio no usa Convive"], ["personal", "Sin condominio"]] as const).map(([mode, label]) => (
                                    <button key={mode} type="button" role="tab" aria-selected={signupMode === mode}
                                        onClick={() => { setSignupMode(mode); setManagedBuilding(""); }}
                                        className={`rounded-lg px-2 py-2 transition-colors ${mode === "personal" ? "col-span-2" : ""}`}
                                        style={signupMode === mode ? { background: "var(--cc-ink)", color: "var(--cc-paper)" } : { color: "var(--cc-ink)" }}>
                                        {label}
                                    </button>
                                ))}
                            </div>
                            )}

                            {signupMode === "address" && (
                                <>
                                    <p className="text-xs leading-relaxed text-slate-600">
                                        Úsalo con tus vecinos: CoCo, supermercado, compra comunitaria, marketplace y maestros de confianza.
                                        Cuando tu administración se sume, se activan gastos comunes, reservas y avisos.
                                    </p>
                                    <Field label="DIRECCIÓN DEL EDIFICIO" htmlFor="building-address">
                                        <BuildingAddressPicker value={buildingAddress} onChange={value => { setBuildingAddress(value); setManagedBuilding(""); setNeedsBuildingName(false); }} />
                                    </Field>
                                    <Field label={needsBuildingName ? "NOMBRE DEL EDIFICIO" : "NOMBRE DEL EDIFICIO (SI ERES EL PRIMERO)"} htmlFor="building-name">
                                        <input
                                            id="building-name"
                                            type="text"
                                            value={buildingName}
                                            onChange={(e) => setBuildingName(e.target.value)}
                                            placeholder="Ej: Edificio Los Aromos"
                                            required={needsBuildingName}
                                            className="w-full px-4 py-3 rounded-xl border bg-[var(--cc-paper)] text-sm focus:outline-none focus:ring-2 focus:ring-[#9C5636] transition-all"
                                            style={{ borderColor: needsBuildingName ? "var(--cc-copper)" : "var(--cc-line-strong)" }}
                                        />
                                    </Field>
                                    {managedBuilding && (
                                        <div role="alert" className="space-y-2 rounded-xl border p-3 text-xs" style={{ borderColor: "var(--cc-copper)", background: "var(--cc-copper-tint)" }}>
                                            <p className="font-semibold text-slate-800">{managedBuilding}</p>
                                            {accessRequest === "sent" ? (
                                                <p className="text-slate-700">Listo: le avisamos a tu administración que pediste el código.</p>
                                            ) : (
                                                <button type="button" disabled={accessRequest === "sending" || !fullName || !email || !departmentNumber}
                                                    onClick={() => void requestBuildingAccess()}
                                                    className="rounded-lg px-3 py-1.5 font-semibold text-white disabled:opacity-50" style={{ background: "var(--cc-copper)" }}>
                                                    {accessRequest === "sending" ? "Avisando…" : "Avisar a mi administración"}
                                                </button>
                                            )}
                                            {(!fullName || !email || !departmentNumber) && accessRequest !== "sent" && (
                                                <p className="text-slate-600">Completa tu nombre, correo y departamento para avisar.</p>
                                            )}
                                        </div>
                                    )}
                                </>
                            )}

                            {signupMode === "code" && (
                            <Field label="CÓDIGO DE INVITACIÓN" htmlFor="access-code">
                                <input
                                    id="access-code"
                                    type="text"
                                    value={accessCode}
                                    onChange={(e) => {
                                        setAccessCode(e.target.value.toUpperCase());
                                        setAccessCodeError("");
                                    }}
                                    placeholder="INV-X93F"
                                    required={signupMode === "code"}
                                    aria-invalid={Boolean(accessCodeError)}
                                    aria-describedby={accessCodeError ? "access-code-error" : undefined}
                                    className="w-full px-4 py-3 rounded-xl border bg-[var(--cc-paper)] text-sm focus:outline-none focus:ring-2 focus:ring-[#9C5636] transition-all font-mono uppercase tracking-[0.16em]"
                                    style={{ borderColor: "var(--cc-line-strong)" }}
                                />
                                {accessCodeError && (
                                    <p id="access-code-error" role="alert" className="text-xs font-medium text-red-700">
                                        {accessCodeError}
                                    </p>
                                )}
                            </Field>
                            )}

                            {signupMode !== "personal" && <Field label={signupMode === "code" ? "DEPARTAMENTO / UNIDAD (SOLO RESIDENTES)" : "DEPARTAMENTO / UNIDAD"} htmlFor="department-number">
                                <input
                                    id="department-number"
                                    type="text"
                                    value={departmentNumber}
                                    onChange={(e) => setDepartmentNumber(e.target.value)}
                                    placeholder="Ej: 501, 3B, 1201"
                                    className="w-full px-4 py-3 rounded-xl border bg-[var(--cc-paper)] text-sm focus:outline-none focus:ring-2 focus:ring-[#9C5636] transition-all"
                                    style={{ borderColor: "var(--cc-line-strong)" }}
                                />
                            </Field>}

                            {signupMode === "personal" && (
                                <p className="text-xs cc-text-secondary">Podrás acceder a las funciones personales de Convive y vincular tu comunidad más adelante.</p>
                            )}

                            <div className="space-y-3 rounded-xl border p-4 text-xs text-slate-600" style={{ borderColor: "var(--cc-line-strong)" }}>
                                <label className="flex items-start gap-3">
                                    <input type="checkbox" checked={acceptTerms} onChange={(event) => setAcceptTerms(event.target.checked)} required className="mt-0.5" />
                                    <span>Acepto los <Link href="/terms" target="_blank" className="font-semibold underline">términos del servicio</Link>.</span>
                                </label>
                                <label className="flex items-start gap-3">
                                    <input type="checkbox" checked={acceptPrivacy} onChange={(event) => setAcceptPrivacy(event.target.checked)} required className="mt-0.5" />
                                    <span>Confirmo que leí la <Link href="/privacy" target="_blank" className="font-semibold underline">política de privacidad</Link>.</span>
                                </label>
                                {signupMode !== "personal" && <label className="flex items-start gap-3">
                                    <input type="checkbox" checked={whatsappOptIn} onChange={(event) => setWhatsappOptIn(event.target.checked)} className="mt-0.5" />
                                    <span>Quiero recibir avisos operativos por WhatsApp. Es opcional y puedo retirarlo después.</span>
                                </label>}
                            </div>

                            <button
                                type="submit"
                                disabled={loading}
                                className="w-full py-3 px-4 bg-ink text-paper text-sm font-semibold rounded-xl inline-flex justify-center items-center gap-2 cursor-pointer disabled:opacity-50 transition-colors mt-2"
                                style={{ background: "var(--cc-ink)", color: "var(--cc-paper)" }}
                            >
                                {loading ? "Creando cuenta..." : "Crear cuenta"}
                                <ArrowRight size={15} />
                            </button>
                        </form>

                        <div className="pt-2 text-center">
                            <Link href="/login" className="text-xs font-semibold text-slate-500 hover:text-slate-700">
                            ¿Ya tienes cuenta? <span className="text-copper underline">Iniciar sesión</span>
                            </Link>
                        </div>
                    </div>
                </section>

                <section
                    className="hidden lg:flex flex-col relative overflow-hidden p-12 justify-between"
                    style={{
                        background: "var(--cc-carbon)",
                        color: "var(--cc-paper)",
                    }}
                >
                    <Image
                        src="/edificio-malaga-exterior.jpg"
                        alt="Fachada de una comunidad conectada con Convive Connect"
                        fill
                        priority
                        sizes="50vw"
                        className="object-cover"
                    />
                    <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0"
                        style={{ background: "linear-gradient(225deg, rgba(20,17,13,0.94) 0%, rgba(20,17,13,0.74) 54%, rgba(20,17,13,0.9) 100%)" }}
                    />
                    <div
                        aria-hidden
                        className="absolute top-1/4 left-0 w-[400px] h-[400px] rounded-full blur-3xl pointer-events-none"
                        style={{ background: "radial-gradient(circle, rgba(156, 86, 54,0.2) 0%, transparent 70%)" }}
                    />

                    <div className="relative z-10 flex justify-end">
                        <Link href="/" className="inline-flex items-center gap-2">
                            <Brand size={20} tone="inverse" withMark />
                        </Link>
                    </div>

                    <div className="relative z-10 max-w-md my-auto space-y-8 ml-auto text-right">
                        <div className="space-y-4">
                            <span className="text-[10px] font-semibold tracking-widest text-[#C99572] uppercase">ACCESO CONTROLADO</span>
                            <DisplayHeading as="h2" size={44} style={{ color: "var(--cc-paper)" }}>
                                Cada usuario entra con<br />
                                el <em style={{ color: "var(--cc-copper-soft)", fontStyle: "italic" }}>rol correcto.</em>
                            </DisplayHeading>
                            <p className="text-sm leading-relaxed" style={{ color: "var(--cc-ink-faint)" }}>
                            Los códigos separan los accesos de residentes, conserjería y administración para garantizar que tus datos y acciones se mantengan seguros.
                            </p>
                        </div>

                        <div
                            className="rounded-2xl border p-5 shadow-xl bg-[#1A1611]/90 backdrop-blur-md relative transform rotate-[1deg] translate-y-2 text-left"
                            style={{ borderColor: "rgba(250, 247, 241, 0.1)" }}
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-xl bg-[rgba(250,247,241,0.08)]">
                                    <Users className="h-5 w-5 text-white" />
                                </div>
                                <div className="text-xs font-semibold">Seguridad y privacidad garantizadas</div>
                            </div>
                        </div>

                        <div className="flex gap-1.5 justify-end pt-4">
                            <span className="w-1.5 h-1.5 rounded-full" style={{ background: "rgba(250,247,241,0.2)" }} />
                            <span className="w-6 h-1.5 rounded-full" style={{ background: "var(--cc-copper)" }} />
                            <span className="w-1.5 h-1.5 rounded-full" style={{ background: "rgba(250,247,241,0.2)" }} />
                        </div>
                    </div>

                    <div className="relative z-10 text-xs text-right" style={{ color: "var(--cc-ink-tertiary)" }}>
                        2026 Convive Connect. Todos los derechos reservados.
                    </div>
                </section>
            </div>
        </main>
    );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
    return (
        <div className="space-y-1.5">
            <label htmlFor={htmlFor} className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase block">{label}</label>
            {children}
        </div>
    );
}
