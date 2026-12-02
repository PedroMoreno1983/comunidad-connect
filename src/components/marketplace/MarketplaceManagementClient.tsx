"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { AlertTriangle, EyeOff, Loader2, PackageSearch, RotateCcw, ShieldCheck, ShoppingBag, Trash2 } from "lucide-react";
import { MarketplaceService } from "@/lib/api";
import { MarketplaceItem } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { useAuth } from "@/lib/authContext";
import { useToast } from "@/components/ui/Toast";
import { Eyebrow, DisplayHeading } from "@/components/cc/Eyebrow";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/Dialog";

type Mode = "mine" | "admin";
type MarketplaceStatus = MarketplaceItem["status"];

const STATUS_LABELS: Record<MarketplaceStatus, string> = {
    available: "Disponible",
    reserved: "Reservado",
    sold: "Vendido",
    hidden: "Oculto",
};

const STATUS_BADGES: Record<MarketplaceStatus, "success" | "warning" | "neutral" | "danger"> = {
    available: "success",
    reserved: "warning",
    sold: "neutral",
    hidden: "danger",
};

function getPrimaryImage(item: MarketplaceItem) {
    return item.imageUrl || item.images?.[0] || null;
}


interface MarketplaceManagementClientProps {
    mode: Mode;
}

export function MarketplaceManagementClient({ mode }: MarketplaceManagementClientProps) {
    const { user } = useAuth();
    const { toast } = useToast();
    const [items, setItems] = useState<MarketplaceItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [savingId, setSavingId] = useState<string | null>(null);
    const [filter, setFilter] = useState<MarketplaceStatus | "all">("all");
    const [pendingDeleteItem, setPendingDeleteItem] = useState<MarketplaceItem | null>(null);

    const isAdminMode = mode === "admin";

    const loadItems = useCallback(async () => {
        if (!user) return;

        setLoading(true);

        try {
            const rows = isAdminMode
                ? await MarketplaceService.getModerationItems()
                : await MarketplaceService.getMyItems(user.id);
            setItems(rows);
        } catch (error) {
            console.error("[MarketplaceManagement] load failed:", error);
            toast({
                title: "No se pudieron cargar las publicaciones",
                description: "Intenta nuevamente en unos segundos.",
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    }, [isAdminMode, toast, user]);

    useEffect(() => {
        loadItems();
    }, [loadItems]);

    const filteredItems = useMemo(() => {
        if (filter === "all") return items;
        return items.filter(item => item.status === filter);
    }, [filter, items]);

    const stats = useMemo(() => ({
        total: items.length,
        available: items.filter(item => item.status === "available").length,
        reserved: items.filter(item => item.status === "reserved").length,
        sold: items.filter(item => item.status === "sold").length,
        hidden: items.filter(item => item.status === "hidden").length,
    }), [items]);

    const updateStatus = async (item: MarketplaceItem, status: MarketplaceStatus) => {
        setSavingId(item.id);
        try {

            const response = await fetch(`/api/marketplace-items/${item.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status }),
            });
            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || "No se pudo actualizar la publicación");
            }

            setItems(current => current.map(row => row.id === item.id ? { ...row, status } : row));
            toast({
                title: "Publicación actualizada",
                description: `${item.title} quedó como ${STATUS_LABELS[status].toLowerCase()}.`,
                variant: "success",
            });
        } catch (error) {
            console.error("[MarketplaceManagement] status update failed:", error);
            toast({
                title: "No se pudo actualizar la publicacion",
                description: "El cambio no fue aplicado. Intenta nuevamente en unos segundos.",
                variant: "destructive",
            });
        } finally {
            setSavingId(null);
        }
    };

    const deleteItem = async (item: MarketplaceItem) => {
        setSavingId(item.id);
        try {

            const response = await fetch(`/api/marketplace-items/${item.id}`, {
                method: "DELETE",
            });
            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || "No se pudo eliminar la publicación");
            }

            setItems(current => current.filter(row => row.id !== item.id));
            toast({
                title: "Publicación eliminada",
                description: "Ya no aparecerá en el marketplace.",
                variant: "success",
            });
        } catch (error) {
            console.error("[MarketplaceManagement] delete failed:", error);
            toast({
                title: "No se pudo eliminar la publicacion",
                description: "Intenta nuevamente en unos segundos.",
                variant: "destructive",
            });
        } finally {
            setSavingId(null);
        }
    };

    if (isAdminMode && user?.role !== "admin") {
        return (
            <EmptyState
                icon={<ShieldCheck className="h-6 w-6" />}
                title="Acceso restringido"
                description="Esta vista está disponible solo para administración."
            />
        );
    }

    return (
        <>
        <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
            <header className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
                <div>
                    <Eyebrow className="mb-2 inline-flex items-center gap-2">
                        {isAdminMode ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShoppingBag className="h-3.5 w-3.5" />}
                        {isAdminMode ? "Moderación" : "Mis publicaciones"}
                    </Eyebrow>
                    <DisplayHeading size={32}>
                        {isAdminMode ? "Control del Marketplace" : "Gestiona tus publicaciones"}
                    </DisplayHeading>
                    <p className="mt-2 max-w-2xl text-sm font-medium cc-text-secondary">
                        {isAdminMode
                            ? "Revisa estados, oculta anuncios problemáticos y mantén ordenada la vitrina comunitaria."
                            : "Marca artículos como reservados o vendidos y retira lo que ya no quieras mostrar."}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={loadItems} disabled={loading}>
                        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
                        Actualizar
                    </Button>
                    {!isAdminMode && (
                        <Link href="/marketplace" className="inline-flex items-center rounded-lg border border-[var(--cc-line)] px-4 py-2 text-sm font-semibold cc-text-primary hover:underline">
                            Volver al mercado vecinal
                        </Link>
                    )}
                </div>
            </header>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                {([
                    ["all", "Total", stats.total],
                    ["available", "Disponibles", stats.available],
                    ["reserved", "Reservados", stats.reserved],
                    ["sold", "Vendidos", stats.sold],
                    ["hidden", "Ocultos", stats.hidden],
                ] as Array<[MarketplaceStatus | "all", string, number]>).map(([key, label, value]) => (
                    <button
                        key={key}
                        type="button"
                        onClick={() => setFilter(key)}
                        className="rounded-2xl border p-4 text-left transition-colors"
                        style={filter === key
                            ? { borderColor: "var(--cc-copper)", background: "var(--cc-copper-tint)" }
                            : { borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}
                    >
                        <p className="text-[10px] font-bold uppercase tracking-[0.14em] cc-text-secondary">{label}</p>
                        <p className="mt-1 text-2xl font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>{value}</p>
                    </button>
                ))}
            </div>

            <section className="rounded-2xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                <div className="grid gap-4 md:grid-cols-3">
                    {[
                        {
                            title: isAdminMode ? "Publicaciones visibles" : "Vitrina activa",
                            description: isAdminMode ? "Mantiene disponibles los articulos correctos y baja los que incumplen reglas." : "Tus articulos disponibles aparecen en la vitrina general de la comunidad.",
                            icon: <ShoppingBag className="h-4 w-4" />,
                        },
                        {
                            title: "Estados claros",
                            description: "Disponible, reservado, vendido u oculto evita conversaciones perdidas y publicaciones desactualizadas.",
                            icon: <ShieldCheck className="h-4 w-4" />,
                        },
                        {
                            title: isAdminMode ? "Moderacion rapida" : "Retiro simple",
                            description: isAdminMode ? "Oculta articulos problematicos sin borrar historial operativo." : "Marca vendido u oculta cuando ya no quieras recibir contactos.",
                            icon: isAdminMode ? <EyeOff className="h-4 w-4" /> : <PackageSearch className="h-4 w-4" />,
                        },
                    ].map(item => (
                        <div key={item.title} className="flex gap-4 rounded-xl border p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ background: "var(--cc-paper)", color: "var(--cc-copper)" }}>
                                {item.icon}
                            </div>
                            <div>
                                <h2 className="font-semibold cc-text-primary">{item.title}</h2>
                                <p className="mt-1 text-sm leading-6 cc-text-secondary">{item.description}</p>
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            {loading ? (
                <div className="flex items-center justify-center gap-3 rounded-2xl border p-10 text-sm font-bold cc-text-secondary" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                    <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--cc-copper)" }} />
                    Cargando publicaciones...
                </div>
            ) : filteredItems.length === 0 ? (
                <EmptyState
                    icon={<PackageSearch className="h-6 w-6" />}
                    title={filter === "all" ? "Aun no hay publicaciones" : `Sin articulos ${filter === "available" ? "disponibles" : STATUS_LABELS[filter as MarketplaceStatus].toLowerCase()}`}
                    description={isAdminMode ? "Cuando la comunidad publique artículos, aparecerán acá." : "Publica tu primer artículo desde el marketplace."}
                    action={
                        <div className="flex flex-wrap justify-center gap-3">
                            {filter !== "all" && (
                                <Button variant="outline" onClick={() => setFilter("all")}>Ver todo</Button>
                            )}
                            {!isAdminMode && (
                                <Link href="/marketplace" className="inline-flex items-center rounded-lg border border-[var(--cc-line)] px-4 py-2 text-sm font-semibold cc-text-primary hover:underline">
                                    Explorar el mercado vecinal
                                </Link>
                            )}
                        </div>
                    }
                />
            ) : (
                <div className="space-y-4">
                    {filteredItems.map(item => {
                        const image = getPrimaryImage(item);
                        const isSaving = savingId === item.id;

                        return (
                            <article key={item.id} className="overflow-hidden rounded-2xl border" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <div className="grid gap-0 md:grid-cols-[180px_1fr]">
                                    <div className="relative h-48 md:h-full" style={{ background: "var(--cc-paper-warm)" }}>
                                        {image ? (
                                            <Image src={image} alt={item.title} fill sizes="180px" className="object-cover" />
                                        ) : (
                                            <div className="flex h-full items-center justify-center">
                                                <ShoppingBag className="h-10 w-10" style={{ color: "var(--cc-ink-faint)" }} />
                                            </div>
                                        )}
                                    </div>
                                    <div className="space-y-5 p-5">
                                        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                                            <div className="min-w-0">
                                                <div className="mb-2 flex flex-wrap items-center gap-2">
                                                    <Badge variant={STATUS_BADGES[item.status]}>{STATUS_LABELS[item.status]}</Badge>
                                                    {item.allowSale !== false && <Badge variant="info">Venta</Badge>}
                                                    {item.allowSwap && <Badge variant="conserje">Permuta</Badge>}
                                                    {item.allowBarter && <Badge variant="success">Trueque</Badge>}
                                                </div>
                                                <h2 className="truncate text-lg font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>{item.title}</h2>
                                                <p className="mt-1 line-clamp-2 text-sm font-medium cc-text-secondary">{item.description}</p>
                                            </div>
                                            <div className="shrink-0 text-left md:text-right">
                                                <p className="text-[10px] font-bold uppercase tracking-[0.14em] cc-text-secondary">
                                                    {isAdminMode ? "Vendedor" : "Precio"}
                                                </p>
                                                <p className="text-lg font-semibold" style={{ color: "var(--cc-copper)" }}>
                                                    {item.allowSale !== false ? `$${item.price.toLocaleString("es-CL")}` : "Intercambio"}
                                                </p>
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap gap-2">
                                            {item.status !== "available" && (
                                                <Button variant="outline" size="sm" disabled={isSaving} onClick={() => updateStatus(item, "available")}>
                                                    Disponible
                                                </Button>
                                            )}
                                            {item.status !== "reserved" && item.status !== "hidden" && (
                                                <Button variant="outline" size="sm" disabled={isSaving} onClick={() => updateStatus(item, "reserved")}>
                                                    Reservar
                                                </Button>
                                            )}
                                            {item.status !== "sold" && item.status !== "hidden" && (
                                                <Button variant="outline" size="sm" disabled={isSaving} onClick={() => updateStatus(item, "sold")}>
                                                    Vendido
                                                </Button>
                                            )}
                                            {isAdminMode && item.status !== "hidden" && (
                                                <Button variant="outline" size="sm" disabled={isSaving} onClick={() => updateStatus(item, "hidden")}>
                                                    <EyeOff className="mr-2 h-4 w-4" />
                                                    Ocultar
                                                </Button>
                                            )}
                                            <Button variant="outline" size="sm" disabled={isSaving} onClick={() => setPendingDeleteItem(item)}>
                                                {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
                                                Eliminar
                                            </Button>
                                        </div>

                                        {item.status === "hidden" && (
                                            <div className="flex items-start gap-2 rounded-xl border p-3 text-xs font-semibold" style={{ borderColor: "var(--cc-amber)", background: "var(--cc-amber-tint)", color: "var(--cc-amber)" }}>
                                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                                Esta publicación está oculta para residentes en el marketplace público.
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </div>
        <Dialog open={!!pendingDeleteItem} onOpenChange={(open) => !open && setPendingDeleteItem(null)}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Retirar publicacion</DialogTitle>
                    <DialogDescription>
                        Esta acción quitará <span className="font-semibold">{pendingDeleteItem?.title}</span> del marketplace público.
                    </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                    <Button variant="outline" onClick={() => setPendingDeleteItem(null)} disabled={!!savingId}>
                        Cancelar
                    </Button>
                    <Button
                        variant="danger"
                        disabled={!pendingDeleteItem || savingId === pendingDeleteItem.id}
                        onClick={async () => {
                            if (!pendingDeleteItem) return;
                            const itemToDelete = pendingDeleteItem;
                            setPendingDeleteItem(null);
                            await deleteItem(itemToDelete);
                        }}
                    >
                        {pendingDeleteItem && savingId === pendingDeleteItem.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                        Retirar
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
        </>
    );
}
