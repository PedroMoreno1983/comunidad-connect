"use client";
/* eslint-disable @next/next/no-img-element -- CoCo can render generated/base64 case images and uploaded attachments. */

import { useCoCoMotion } from "@/components/CoCo/useCoCoMotion";
import { CoCoMark } from "@/components/CoCo/CoCoMark";
import { useState, useRef, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { X, Send, Loader2, ChevronDown, Sparkles, Calendar, DollarSign, Hash, Paperclip, ShieldCheck, Check, XCircle, FileDown } from "lucide-react";
import { VoiceNoteButton } from "./VoiceNoteButton";
import { useAuth } from "@/lib/authContext";
import { getApiUrl } from "@/lib/config";
import { useToast } from "@/components/ui/Toast";
import confetti from "canvas-confetti";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { COCO_NAV_MAP, getCoCoNavigationForRole } from "@/lib/coco/navigation";
import { findScreen } from "@/lib/coco/platformMap";
import { CoCoMarkdownLink } from "./CoCoMarkdownLink";
import { LEGAL_DRAFT_MARKER, canDraftLegalDocuments } from "@/lib/coco/legalDraftMarker";
import { CoCoFeedback } from "@/components/CoCo/CoCoFeedback";
import type { BankTransactionInput, CoCoPendingAction, DepositSuggestion, ReconciliationData } from "@/lib/types";
import { CommunityDocumentsService } from "@/lib/api";

interface Message {
    id: string;
    role: "user" | "assistant";
    text: string;
    nav?: string;
    action?: string;
    imageBase64?: string;
    outcomeId?: string;
    pendingActions?: CoCoPendingAction[];
    resolvedActions?: Record<string, "approved" | "rejected">;
    case?: {
        created: boolean;
        id?: string;
        title?: string;
        type?: string;
        category?: string;
        urgency?: "baja" | "media" | "alta" | "emergencia";
        status?: string;
    };
}


type QuickAction = { label: string; icon: typeof Calendar };

// Atajos por rol: preguntas de "¿cómo hago?" que CoCo responde con el mapa de la plataforma.
const QUICK_BY_ROLE: Record<"resident" | "admin" | "concierge", QuickAction[]> = {
    resident: [
        { label: "¿Cómo reservo un espacio?", icon: Calendar },
        { label: "¿Cómo pago mis gastos?", icon: DollarSign },
        { label: "¿Cómo invito a una visita?", icon: Hash },
    ],
    admin: [
        { label: "¿Cómo emito el gasto común?", icon: DollarSign },
        { label: "¿Cómo invito a un residente?", icon: Hash },
        { label: "¿Cómo registro un pago?", icon: Calendar },
    ],
    concierge: [
        { label: "¿Cómo registro una visita?", icon: Hash },
        { label: "¿Cómo registro una encomienda?", icon: Calendar },
        { label: "¿Cómo dejo la entrega de turno?", icon: Sparkles },
    ],
};

function quickActionsFor(role: string | undefined, pathname: string | null): QuickAction[] {
    const base = QUICK_BY_ROLE[role === "admin" || role === "concierge" ? role : "resident"];
    return findScreen(pathname)
        ? [{ label: "¿Qué puedo hacer en esta pantalla?", icon: Sparkles }, ...base]
        : base;
}

function response403(format: string) {
    return format === "pdf" ? "No pude generar el PDF. Solo la administración puede descargar borradores." : "No pude generar el Word. Solo la administración puede descargar borradores.";
}

async function downloadLegalDraft(text: string, format: "docx" | "pdf") {
    try {
        const response = await fetch("/api/coco/legal-draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, format }) });
        if (!response.ok) throw new Error("download");
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = `borrador-convive.${format}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
        window.alert(response403(format));
    }
}

function CoCoMarkdown({ text }: { text: string }) {
    const linkClass = "font-bold underline decoration-current/30 underline-offset-4";
    return (
        <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
                p: ({ children }) => <p className="text-sm leading-relaxed">{children}</p>,
                strong: ({ children }) => <strong className="font-black text-current">{children}</strong>,
                ul: ({ children }) => <ul className="list-disc space-y-1 pl-4 text-sm leading-relaxed">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal space-y-1 pl-4 text-sm leading-relaxed">{children}</ol>,
                a: ({ children, href }) => <CoCoMarkdownLink href={href} className={linkClass}>{children}</CoCoMarkdownLink>,
            }}
        >
            {text}
        </ReactMarkdown>
    );
}

export default function CoCo() {
    const { user, logout } = useAuth();
    const { toast } = useToast();
    const [mounted, setMounted] = useState(false);
    const [open, setOpen] = useState(false);
    const [msgs, setMsgs] = useState<Message[]>([{
        id: "w", role: "assistant",
        text: "Hola. Soy **CoCo**, tu asistente operativo de Convive Connect. ¿En qué te puedo ayudar?",
    }]);
    const hasUnresolvedPending = msgs.some(message =>
        message.pendingActions?.some(action => !message.resolvedActions?.[action.toolUseId]),
    );
    const [input, setInput] = useState("");
    const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [selectedStatement, setSelectedStatement] = useState<File | null>(null);
    const [selectedLegalDocument, setSelectedLegalDocument] = useState<File | null>(null);
    const [statementPreview, setStatementPreview] = useState<BankTransactionInput[] | null>(null);
    const [depositSuggestions, setDepositSuggestions] = useState<DepositSuggestion[]>([]);
    const [loading, setLoading] = useState(false);
    const { motion, noteTyping } = useCoCoMotion(loading);
    
    const composeField=useRef<HTMLInputElement>(null);
    const returnTo=useRef<HTMLElement|null>(null);
    const bottomRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const legalFileInputRef = useRef<HTMLInputElement>(null);
    const router = useRouter();
    const pathname = usePathname();

    useEffect(() => { setMounted(true); }, []);
    useEffect(() => {
        const handleCompose = (event: Event) => {
            const detail = (event as CustomEvent<{ message?: string; greeting?: string; example?:boolean }>).detail;
            if(detail?.example && document.activeElement instanceof HTMLElement) returnTo.current=document.activeElement;
            setOpen(true);
            if (detail?.message) setInput(previous=>detail.example && previous.trim()?previous:detail.message!);
            if(detail?.example)requestAnimationFrame(()=>composeField.current?.focus());
            if (detail?.greeting) setMsgs(current => current.length === 1 && current[0].id === "w"
                ? [{ ...current[0], text: detail.greeting! }]
                : current);
        };

        window.addEventListener("coco:compose", handleCompose);
        return () => window.removeEventListener("coco:compose", handleCompose);
    }, []);
    useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

    useEffect(()=>{
        if(!open){returnTo.current?.focus();returnTo.current=null;return;}
        const close=(event:KeyboardEvent)=>{if(event.key==="Escape"&&!event.defaultPrevented)setOpen(false)};
        document.addEventListener("keydown",close);
        return ()=>document.removeEventListener("keydown",close);
    },[open]);
    if (!mounted || !user) return null;

    const screen = findScreen(pathname);
    const quickActions = quickActionsFor(user.role, pathname);
    // En móvil el residente tiene la barra inferior (z-40): CoCo flota sobre ella, no debajo.
    const residentOffset = user.role === "resident";

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (user.role === "admin" && /\.(pdf|csv|xlsx)$/i.test(file.name)) {
            if (file.size > 5 * 1024 * 1024) {
                toast({ title: "Cartola demasiado grande", description: "El máximo es 5 MB.", variant: "destructive" });
                return;
            }
            setSelectedStatement(file);
            setSelectedImage(null);
            return;
        }
        if (!file.type.startsWith("image/")) {
            toast({ title: "Formato no admitido", description: "Adjunta una imagen o una cartola PDF/CSV/XLSX.", variant: "destructive" });
            return;
        }
        
        // Limit to 5MB roughly
        if (file.size > 5 * 1024 * 1024) {
            toast({ title: "Imagen demasiado grande", description: "El máximo es 5MB.", variant: "destructive" });
            return;
        }

        const reader = new FileReader();
        reader.onload = (evt) => setSelectedImage(evt.target?.result as string);
        reader.readAsDataURL(file);
    };

    const removeImage = () => {
        setSelectedImage(null);
        setSelectedStatement(null);
        setSelectedLegalDocument(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (legalFileInputRef.current) legalFileInputRef.current.value = "";
    };

    const handleLegalFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (!/\.(pdf|docx|txt|xlsx|csv)$/i.test(file.name) || file.size > 25 * 1024 * 1024) {
            toast({ title: "Documento no admitido", description: "Usa PDF, DOCX, TXT, Excel o CSV de hasta 25 MB. Para planos en imagen, usa Adjuntar imagen.", variant: "destructive" });
            return;
        }
        setSelectedLegalDocument(file);
        setSelectedStatement(null);
        setSelectedImage(null);
    };

    const postToCoCo = async (body: Record<string, unknown>) => {
        const res = await fetch(getApiUrl("/api/coco"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ currentPage: pathname, ...body }),
        });

        if (!res.ok) {
            const errorData = await res.json().catch(() => ({}));
            throw new Error(errorData.reply || `HTTP ${res.status}`);
        }

        return res.json();
    };

    const appendAssistantReply = (d: {
        reply?: string;
        navigate?: string;
        action?: string;
        pendingActions?: CoCoPendingAction[];
        outcomeId?: string;
        case?: Message["case"];
    }) => {
        const safeNavigate = getCoCoNavigationForRole(d.navigate, user?.role);
        setMsgs(p => [...p, {
            id: (Date.now() + 1).toString(),
            role: "assistant",
            text: d.reply || (d.pendingActions?.length ? "" : "No pude responder."),
            nav: safeNavigate,
            action: d.action,
            pendingActions: d.pendingActions,
            outcomeId: d.outcomeId,
            case: d.case?.created ? d.case : undefined,
        }]);

        if (safeNavigate) {
            setTimeout(() => router.push(safeNavigate), 800);
        }

        // Handle UI actions
        if (d.action) {
            setTimeout(() => {
                switch (d.action) {
                    case 'THEME_DARK':
                        document.documentElement.classList.add('dark');
                        localStorage.setItem('theme', 'dark');
                        break;
                    case 'THEME_LIGHT':
                        document.documentElement.classList.remove('dark');
                        localStorage.setItem('theme', 'light');
                        break;
                    case 'LOGOUT':
                        logout();
                        router.push('/');
                        break;
                    case 'CONFETTI':
                        confetti({ zIndex: 99999, particleCount: 150, spread: 80 });
                        break;
                    case 'SCROLL_TOP':
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                        break;
                    case 'TEXT_ENLARGE':
                        document.documentElement.style.fontSize = '125%';
                        break;
                    case 'TEXT_NORMAL':
                        document.documentElement.style.fontSize = '';
                        break;
                    case 'READ_ALOUD':
                        if ('speechSynthesis' in window && d.reply) {
                            window.speechSynthesis.cancel(); // Stop any previous
                            const utterance = new SpeechSynthesisUtterance(d.reply.replace(/\*\*/g, '').replace(/\[.*\]\(.*\)/g, ''));
                            utterance.lang = 'es-CL';
                            utterance.rate = 1.05;
                            window.speechSynthesis.speak(utterance);
                        }
                        break;
                }
            }, 500); // 500ms delay to feel natural after message
        }
    };

    const send = async (text: string, imageStr: string | null = selectedImage) => {
        if ((!text.trim() && !imageStr && !selectedStatement && !selectedLegalDocument) || loading || hasUnresolvedPending || statementPreview) return;
        if (selectedLegalDocument) {
            const file = selectedLegalDocument;
            const question = text.trim() || "Analiza este documento legal: explica qué establece, qué dudas quedan y qué debo consultar a la autoridad.";
            setMsgs(previous => [...previous, { id: Date.now().toString(), role: "user", text: `${question}\nDocumento: ${file.name}` }]);
            setInput("");
            removeImage();
            setLoading(true);
            try {
                // Sube directo al almacenamiento y CoCo lo lee completo, escaneos incluidos.
                const document = await CommunityDocumentsService.readForCoCo(file);
                const reply = await postToCoCo({ message: question, legalDocument: { name: document.name, text: document.text, pageImages: [], pageCount: document.pageCount, truncated: document.truncated, documentId: document.documentId } });
                appendAssistantReply(reply);
            } catch (error) {
                setMsgs(previous => [...previous, { id: (Date.now() + 1).toString(), role: "assistant", text: error instanceof Error ? error.message : "No pude analizar el documento." }]);
            } finally { setLoading(false); }
            return;
        }
        if (selectedStatement) {
            const statement = selectedStatement;
            setMsgs(p => [...p, { id: Date.now().toString(), role: "user", text: text.trim() || `Revisa esta cartola: ${statement.name}` }]);
            setInput("");
            removeImage();
            setLoading(true);
            try {
                const body = new FormData();
                body.append("file", statement);
                const response = await fetch("/api/admin/bank-reconciliation/parse", { method: "POST", body });
                const payload = await response.json();
                if (!response.ok) throw new Error(payload.error || "No pude leer la cartola.");
                const rows = payload.rows as BankTransactionInput[];
                if (!Array.isArray(rows) || rows.length === 0) throw new Error("La cartola no contiene movimientos para revisar.");
                setStatementPreview(rows);
                const deposits = rows.filter(row => row.amount > 0);
                const total = deposits.reduce((sum, row) => sum + row.amount, 0);
                setMsgs(p => [...p, { id: (Date.now() + 1).toString(), role: "assistant", text: `Leí **${rows.length} movimientos** de ${statement.name}: ${deposits.length} abonos por **$${total.toLocaleString("es-CL")}**. Revisa la muestra y confirma si quieres importar los movimientos a conciliación. **Importar aún no registra pagos ni cambia saldos.**` }]);
            } catch (error) {
                setMsgs(p => [...p, { id: (Date.now() + 1).toString(), role: "assistant", text: error instanceof Error ? error.message : "No pude leer la cartola." }]);
            } finally { setLoading(false); }
            return;
        }

        setMsgs(p => [...p, {
            id: Date.now().toString(),
            role: "user",
            text,
            imageBase64: imageStr || undefined
        }]);

        setInput("");
        removeImage();
        setLoading(true);

        try {
            const d = await postToCoCo({ message: text || "Mira esta imagen", imageBase64: imageStr });
            appendAssistantReply(d);
        } catch (err: unknown) {
            const error = err as Error;
            console.error("CoCo connection failed details:", error);
            const errorMsg = error.message || "Tuve un problema de conexión 😅";
            setMsgs(p => [...p, { id: (Date.now() + 1).toString(), role: "assistant", text: `${errorMsg} Inténtalo de nuevo.` }]);
        } finally { setLoading(false); }
    };

    const resolveStatement = async (approved: boolean) => {
        const rows = statementPreview;
        if (!rows || loading) return;
        setStatementPreview(null);
        if (!approved) {
            setMsgs(p => [...p, { id: Date.now().toString(), role: "assistant", text: "Descarté la cartola. No se importó ningún movimiento." }]);
            return;
        }
        setLoading(true);
        try {
            const response = await fetch("/api/admin/bank-reconciliation", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "import", rows }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudieron importar los movimientos.");
            const snapshotResponse = await fetch("/api/admin/bank-reconciliation");
            const snapshot = snapshotResponse.ok ? await snapshotResponse.json() as ReconciliationData : null;
            const importedKeys = new Set(rows.map(row => row.importKey));
            const candidateIds = new Set((snapshot?.transactions ?? []).filter(txn => importedKeys.has(txn.importKey ?? '')).map(txn => txn.id));
            const candidates = (snapshot?.depositSuggestions ?? []).filter(item => candidateIds.has(item.transactionId));
            setDepositSuggestions(candidates);
            const proposed = candidates.filter(item => item.kind === "record" && item.expenseId);
            setMsgs(p => [...p, { id: Date.now().toString(), role: "assistant", text: `Importé **${result.imported} movimientos** a conciliación y omití ${result.skippedDuplicates} duplicados. **No registré pagos aún.** ${proposed.length ? `Encontré ${proposed.length} abono(s) con unidad y período propuestos. Confirma cada uno abajo.` : "No encontré abonos con unidad y período inequívocos."} [Revisar conciliación](/admin/finanzas/conciliacion).` }]);
        } catch (error) {
            setStatementPreview(rows);
            setMsgs(p => [...p, { id: Date.now().toString(), role: "assistant", text: error instanceof Error ? error.message : "No se pudieron importar los movimientos." }]);
        } finally { setLoading(false); }
    };

    const confirmDeposit = async (suggestion: DepositSuggestion) => {
        if (loading || suggestion.kind !== "record" || !suggestion.expenseId) return;
        setLoading(true);
        try {
            const response = await fetch("/api/admin/bank-reconciliation", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "record", transactionId: suggestion.transactionId, expenseId: suggestion.expenseId }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudo registrar el pago.");
            setDepositSuggestions(items => items.filter(item => item.transactionId !== suggestion.transactionId));
            setMsgs(p => [...p, { id: Date.now().toString(), role: "assistant", text: `Registré y concilié el pago de **${result.unitLabel}** para **${result.month}**. Comprobante: ${result.paymentId}.` }]);
        } catch (error) {
            setMsgs(p => [...p, { id: Date.now().toString(), role: "assistant", text: error instanceof Error ? error.message : "No se pudo registrar el pago." }]);
        } finally { setLoading(false); }
    };

    const resolveAction = async (
        messageId: string,
        pendingActions: CoCoPendingAction[],
        toolUseId: string,
        decision: "approved" | "rejected",
    ) => {
        if (loading) return;

        const resolutions: Record<string, "approved" | "rejected"> = Object.fromEntries(
            pendingActions.map(action => [
                action.toolUseId,
                action.toolUseId === toolUseId ? decision : "rejected",
            ]),
        );

        setMsgs(p => p.map(m => m.id === messageId
            ? { ...m, resolvedActions: resolutions }
            : m));
        setLoading(true);

        try {
            const d = await postToCoCo({ resolutions });
            appendAssistantReply(d);
        } catch (err: unknown) {
            setMsgs(p => p.map(m => m.id === messageId ? { ...m, resolvedActions: undefined } : m));
            const error = err as Error;
            console.error("CoCo connection failed details:", error);
            const errorMsg = error.message || "Tuve un problema de conexión 😅";
            setMsgs(p => [...p, { id: (Date.now() + 1).toString(), role: "assistant", text: `${errorMsg} Inténtalo de nuevo.` }]);
        } finally { setLoading(false); }
    };

    return (
        <div
            className={`fixed right-4 z-[41] flex flex-col items-end gap-3 sm:right-6 lg:right-20 ${residentOffset ? "bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6" : "bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))]"}`}
        >
            {open && (
                    <div
                        className="flex flex-col overflow-hidden rounded-lg border border-subtle bg-surface"
                        style={{ width: "min(360px, calc(100vw - 32px))", height: residentOffset ? "min(500px, calc(100dvh - 176px))" : "min(500px, calc(100dvh - 96px))", boxShadow: "0 18px 48px rgba(17,24,39,0.16)" }}
                        role="dialog"
                        aria-label="Asistente CoCo"
                    >
                        {/* Header */}
                        <div className="flex items-center gap-3 px-5 py-4 bg-slate-950 flex-shrink-0">
                            <div className="w-10 h-10 rounded-lg bg-white/10 backdrop-blur flex items-center justify-center flex-shrink-0">
                                <CoCoMark motion={motion} className="h-7 w-7 text-white [--cc-coco-face:#25201c]" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold text-white">CoCo</p>
                                <p className="truncate text-white/70 text-[11px] font-medium">{screen ? `Contigo en: ${screen.title}` : "Asistente operativo"}</p>
                            </div>
                            <button onClick={() => setOpen(false)} aria-label="Cerrar CoCo" className="p-1.5 hover:bg-white/20 rounded-xl transition-colors flex-shrink-0">
                                <ChevronDown className="h-5 w-5 text-white" />
                            </button>
                        </div>

                        {/* Messages */}
                        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-canvas" aria-live="polite" aria-relevant="additions text">
                            {msgs.length === 1 && (
                                <p className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-[11px] leading-5 text-sky-900">
                                    CoCo usa inteligencia artificial. Tus mensajes pueden procesarse con proveedores externos y generar memorias para dar continuidad. Consulta la <a href="/privacy" target="_blank" rel="noreferrer" className="font-bold underline">política de privacidad</a>.
                                </p>
                            )}
                            {msgs.map(msg => (
                                <div key={msg.id} className={`flex gap-2 w-full ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                                    {msg.role === "assistant" && (
                                        <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center flex-shrink-0 mt-1"><CoCoMark className="h-4 w-4 text-white [--cc-coco-face:#25201c]" /></div>
                                    )}
                                    <div className="flex flex-col gap-2 max-w-[80%] min-w-0">
                                        {msg.imageBase64 && (
                                            <div className="rounded-lg overflow-hidden border border-subtle shadow-sm">
                                                <img src={msg.imageBase64} alt="Upload" className="w-full h-auto object-cover max-h-48" />
                                            </div>
                                        )}
                                        {msg.text && (
                                            <div
                                                className={`px-3.5 py-2.5 rounded-lg text-sm leading-relaxed break-words whitespace-pre-wrap ${msg.role === "user"
                                                    ? "bg-brand-500 text-white"
                                                    : "bg-surface cc-text-primary shadow-sm border border-subtle"
                                                    }`}
                                            >
                                                <CoCoMarkdown text={msg.text} />
                                            </div>
                                        )}
                                        {msg.role === "assistant" && canDraftLegalDocuments(user?.role) && msg.text?.includes(LEGAL_DRAFT_MARKER) && (
                                            <div className="flex flex-wrap gap-2 self-start">
                                                {(["docx", "pdf"] as const).map(format => (
                                                    <button key={format} type="button" onClick={() => downloadLegalDraft(msg.text || "", format)} className="inline-flex items-center gap-1.5 rounded-lg border border-brand-500 bg-surface px-3 py-1.5 text-xs font-semibold text-brand-500 shadow-sm hover:bg-brand-50">
                                                        <FileDown className="h-3.5 w-3.5" /> {format === "docx" ? "Descargar Word" : "Descargar PDF"}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                        {msg.role === "assistant" && msg.outcomeId && !loading && msg === msgs[msgs.length - 1] && <CoCoFeedback key={msg.outcomeId} outcomeId={msg.outcomeId} />}
                                        {msg.role === "assistant" && msg.case?.created && (
                                            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-[11px] font-bold text-emerald-700 shadow-sm dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                                                Caso registrado: {msg.case.title || msg.case.id}
                                                {msg.case.urgency && (
                                                    <span className="ml-2 rounded-full bg-white/70 px-2 py-0.5 uppercase tracking-wide dark:bg-black/20">
                                                        {msg.case.urgency}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                        {msg.role === "assistant" && msg.pendingActions?.map(pending => {
                                            const decision = msg.resolvedActions?.[pending.toolUseId];
                                            return (
                                                <div key={pending.toolUseId} className="rounded-lg border border-amber-200 bg-amber-50 p-3 shadow-sm dark:border-amber-500/30 dark:bg-amber-500/10">
                                                    <div className="flex items-start gap-2">
                                                        <ShieldCheck className="h-4 w-4 mt-0.5 flex-shrink-0 text-amber-700 dark:text-amber-300" />
                                                        <div className="min-w-0 flex-1">
                                                            <p className="text-xs font-black text-amber-800 dark:text-amber-200">{pending.title}</p>
                                                            <p className="mt-0.5 text-xs leading-snug text-amber-700/90 dark:text-amber-200/80">{pending.summary}</p>
                                                            {pending.previewUrl && (
                                                                <img src={pending.previewUrl} alt="Imagen que se va a guardar" className="mt-1.5 max-h-40 rounded-lg object-contain" />
                                                            )}
                                                        </div>
                                                    </div>
                                                    {!decision ? (
                                                        <div className="mt-2.5 flex gap-2">
                                                            <button
                                                                onClick={() => resolveAction(msg.id, msg.pendingActions || [], pending.toolUseId, "approved")}
                                                                disabled={loading}
                                                                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-950 px-3 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
                                                            >
                                                                <Check className="h-3.5 w-3.5" /> {(msg.pendingActions?.length || 0) > 1 ? "Aprobar solo esta" : "Aprobar"}
                                                            </button>
                                                            <button
                                                                onClick={() => resolveAction(msg.id, msg.pendingActions || [], pending.toolUseId, "rejected")}
                                                                disabled={loading}
                                                                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white/70 px-3 py-1.5 text-[11px] font-bold text-amber-800 transition-colors hover:bg-white disabled:opacity-50 dark:bg-black/20 dark:text-amber-200"
                                                            >
                                                                <XCircle className="h-3.5 w-3.5" /> Rechazar
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <p className="mt-2 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                                                            {decision === "approved" ? "✓ Aprobado" : "✕ Rechazado"}
                                                        </p>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                    {msg.role === "user" && (
                                        <div className="w-7 h-7 rounded-lg bg-elevated flex items-center justify-center text-xs font-black cc-text-secondary flex-shrink-0 mt-1">U</div>
                                    )}
                                </div>
                            ))}
                            {getCoCoNavigationForRole(msgs[msgs.length - 1]?.nav, user?.role) && (
                                <button
                                    onClick={() => router.push(msgs[msgs.length - 1]!.nav!)}
                                    className="ml-9 text-xs font-bold text-brand-600 bg-brand-50 px-3 py-1.5 rounded-lg border border-brand-200 hover:bg-brand-100 transition-colors"
                                >
                                    Ir a {COCO_NAV_MAP[msgs[msgs.length - 1]!.nav!] || msgs[msgs.length - 1]!.nav} →
                                </button>
                            )}
                            {loading && (
                                <div className="flex gap-2">
                                    <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center flex-shrink-0"><CoCoMark motion="thinking" className="h-4 w-4 text-white [--cc-coco-face:#25201c]" /></div>
                                    <div className="bg-surface rounded-lg px-4 py-3 border border-subtle flex gap-1.5">
                                        {[0, 150, 300].map(d => <span key={d} className="w-1.5 h-1.5 bg-brand-400 rounded-full animate-bounce" style={{ animationDelay: `${d}ms` }} />)}
                                    </div>
                                </div>
                            )}
                            <div ref={bottomRef} />
                        </div>

                        {/* Quick actions */}
                        {msgs.length === 1 && (
                            <div className="px-3 py-2 flex flex-wrap gap-1.5 bg-canvas border-t border-subtle flex-shrink-0">
                                {quickActions.map(({ label, icon: Icon }) => (
                                    <button key={label} onClick={() => send(label, null)}
                                        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface rounded-lg text-[11px] font-semibold cc-text-secondary border border-subtle hover:border-brand-300 hover:text-brand-600 transition-colors">
                                        <Icon className="h-3 w-3" />{label}
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* Input Area */}
                        <div className="bg-surface border-t border-subtle flex-shrink-0">
                            {depositSuggestions.some(item => item.kind === "record" && item.expenseId) && (
                                <div className="max-h-52 overflow-y-auto border-b border-subtle px-3 py-2 text-xs cc-text-secondary">
                                    <p className="font-semibold">Abonos propuestos para confirmar</p>
                                    {depositSuggestions.filter(item => item.kind === "record" && item.expenseId).map(item => (
                                        <div key={item.transactionId} className="flex items-center justify-between gap-2 py-1">
                                            <span>{item.unitLabel} · {item.month}</span>
                                            <button type="button" onClick={() => void confirmDeposit(item)} disabled={loading} className="rounded bg-brand-500 px-2 py-1 font-semibold text-white disabled:opacity-40">Registrar pago</button>
                                        </div>
                                    ))}
                                    <button type="button" onClick={() => setDepositSuggestions([])} className="mt-2 rounded border border-subtle px-2 py-1">Cerrar sugerencias</button>
                                </div>
                            )}
                            {statementPreview && (
                                <div className="max-h-52 overflow-y-auto border-b border-subtle px-3 py-2 text-xs cc-text-secondary">
                                    <p className="font-semibold">Muestra de movimientos para confirmar</p>
                                    {statementPreview.slice(0, 8).map((row, index) => (
                                        <p key={`${row.importKey || row.txnDate}-${index}`} className="truncate py-1">
                                            {row.txnDate} · {row.amount.toLocaleString("es-CL")} · {row.description || row.reference || "Sin glosa"}
                                        </p>
                                    ))}
                                    {statementPreview.length > 8 && <p>…y {statementPreview.length - 8} más.</p>}
                                    <div className="mt-2 flex gap-2">
                                        <button type="button" onClick={() => void resolveStatement(true)} disabled={loading} className="rounded bg-brand-500 px-3 py-2 font-semibold text-white disabled:opacity-40">Importar movimientos</button>
                                        <button type="button" onClick={() => void resolveStatement(false)} disabled={loading} className="rounded border border-subtle px-3 py-2 font-semibold">Descartar</button>
                                    </div>
                                </div>
                            )}
                            {/* Image Preview Area */}
                            {selectedImage && (
                                <div className="px-3 pt-3 pb-1 flex relative">
                                    <div className="relative inline-block border-2 border-brand-200 rounded-lg overflow-hidden shadow-sm">
                                        <img src={selectedImage} alt="Preview" className="h-16 w-16 object-cover" />
                                        <button 
                                            onClick={removeImage}
                                            aria-label="Quitar imagen adjunta"
                                            className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5 hover:bg-black transition-colors"
                                        >
                                            <X className="h-3 w-3" />
                                        </button>
                                    </div>
                                </div>
                            )}
                            {selectedStatement && <div className="flex items-center justify-between px-3 pt-3 text-xs cc-text-secondary"><span className="truncate">Cartola: {selectedStatement.name}</span><button type="button" onClick={removeImage} aria-label="Quitar cartola"><X className="h-4 w-4" /></button></div>}
                              {selectedLegalDocument && <div className="flex items-center justify-between px-3 pt-3 text-xs cc-text-secondary"><span className="truncate">Documento legal: {selectedLegalDocument.name}</span><button type="button" onClick={removeImage} aria-label="Quitar documento legal"><X className="h-4 w-4" /></button></div>}

                            {voiceNotice && <p role="alert" className="px-3 pt-3 text-xs text-[var(--cc-rose-text)]">{voiceNotice}</p>}
                            <form onSubmit={e => { e.preventDefault(); send(input, selectedImage); }} className="flex gap-2 p-3">
                                {/* Hidden file input */}
                                <input 
                                    type="file" 
                                    accept={user.role === "admin" ? "image/*,.pdf,.csv,.xlsx" : "image/*"}
                                    className="hidden" 
                                    ref={fileInputRef}
                                    onChange={handleFileSelect}
                                />
                                  <input type="file" accept=".pdf,.docx,.txt,.xlsx,.csv" className="hidden" ref={legalFileInputRef} onChange={handleLegalFileSelect} />
                                
                                <button
                                    type="button"
                                    aria-label={user.role === "admin" ? "Adjuntar imagen o cartola" : "Adjuntar imagen"}
                                    onClick={() => fileInputRef.current?.click()}
                                    disabled={loading || hasUnresolvedPending}
                                    className="p-2.5 text-slate-400 hover:text-brand-500 hover:bg-brand-50 dark:hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-40"
                                >
                                    <Paperclip className="h-5 w-5" />
                                </button>
                                  <button type="button" onClick={() => legalFileInputRef.current?.click()} disabled={loading || hasUnresolvedPending} className="px-1 text-[10px] font-semibold text-brand-600 disabled:opacity-40" aria-label="Adjuntar documento de dominio, urbanización o plano PDF">Documentos</button>

                                <input
                                    ref={composeField} aria-label="Pregunta para CoCo" value={input} onChange={e => { noteTyping(e.target.value); setInput(e.target.value); }} onBlur={() => noteTyping("")}
                                     placeholder={hasUnresolvedPending || statementPreview ? "Resuelve la acción pendiente" : selectedImage || selectedStatement || selectedLegalDocument ? "Añade tu pregunta..." : "Pregúntale a CoCo..."}
                                    className="min-w-0 flex-1 px-3.5 py-2.5 rounded-lg bg-elevated text-sm font-medium outline-none focus:ring-2 focus:ring-brand-400/30"
                                />
                                
                                  <VoiceNoteButton
                                      onText={text => { setVoiceNotice(null); setInput(previous => previous.trim() ? `${previous.trim()} ${text}` : text); }}
                                      onError={setVoiceNotice}
                                      disabled={loading || hasUnresolvedPending || Boolean(statementPreview)}
                                      className="p-2.5 text-slate-400 hover:text-brand-500 hover:bg-brand-50 dark:hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-40 flex-shrink-0"
                                  />
                                  <button type="submit" disabled={(!input.trim() && !selectedImage && !selectedStatement && !selectedLegalDocument) || loading || hasUnresolvedPending || Boolean(statementPreview)}
                                    aria-label="Enviar mensaje a CoCo"
                                    className="p-2.5 bg-brand-500 rounded-lg text-white disabled:opacity-40 hover:bg-brand-600 transition-colors shadow-md flex-shrink-0">
                                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                                </button>
                            </form>
                        </div>
                    </div>
                )}

            {/* FAB */}
            <button
                type="button"
                aria-expanded={open}
                title={open ? "Cerrar CoCo" : "Abrir CoCo"}
                onClick={event => {
                    if (residentOffset && !user.communityId) {
                        router.push('/chat');
                        return;
                    }
                    if (!open) {
                        returnTo.current = event.currentTarget;
                        requestAnimationFrame(() => composeField.current?.focus());
                    }
                    setOpen(o => !o);
                }}
                aria-label={open ? "Cerrar CoCo" : "Abrir CoCo"}
                className="relative flex items-center justify-center rounded-full text-2xl motion-safe:transition-transform motion-safe:hover:-translate-y-1 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--cc-copper)]"
                style={{
                    width: 56, height: 56,
                    background: "linear-gradient(145deg, #b86742, #864027)",
                    boxShadow: "0 6px 18px #74361e38, inset 0 0 0 1px #ffffff35"
                }}
            >
                <CoCoMark motion={motion} className="h-11 w-11 text-[#fff5df] [--cc-coco-face:#70321f] [--cc-coco-beak:#cb632f]" />
                {open && <X className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-[#70321f] p-0.5 text-white ring-2 ring-white" />}

            </button>
        </div>
    );
}
