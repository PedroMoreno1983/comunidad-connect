"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ShoppingBasket, HeartPulse, ArrowRight, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/authContext";
import { SupermarketCatalogService } from "@/lib/api";
import { balance, chileDate, defaults, familyScope, loadFamily, pesos, priceChange, WEEK } from "@/lib/supermarket/family";
import type { FamilyMemory, FamilyPreferences, FamilyQuote, SavedShoppingList } from "@/lib/types";

const money = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const panel = "space-y-4 rounded-3xl border border-[var(--cc-line)] bg-[var(--cc-paper)] p-5 sm:p-7";
const field = "mt-1 block w-full rounded-xl border border-[var(--cc-line)] bg-[var(--cc-paper-warm)] p-3 cc-text-primary";
const button = "rounded-xl bg-[var(--cc-ink)] px-5 py-3 font-semibold text-[var(--cc-paper)] disabled:opacity-50";
const blank = (): FamilyMemory => ({preferences: defaults, purchases: []});

export default function FamilyPage() {
    const { user } = useAuth();
    if (user?.role !== 'resident') return null;
    const scope = familyScope(user.id, user.communityId);
    return <Family key={scope} scope={scope} />;
}

function Family({scope}: Record<'scope',string>) {
    const [memory, setMemory] = useState<FamilyMemory>(blank);
    const [remember, setRemember] = useState(false);
    const [lists, setLists] = useState<SavedShoppingList[]>([]);
    const [quote, setQuote] = useState<FamilyQuote | null>(null);
    const [change, setChange] = useState<number | null>(null);
    const [ready, setReady] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [storageError, setStorageError] = useState('');
    const [month, setMonth] = useState(() => chileDate().slice(0,7));
    const started = useRef(false);
    const inFlight = useRef(false);
    const p = memory.preferences;
    const monthly = balance(memory.purchases, month);
    const rows = memory.purchases.filter(row => row.day.startsWith(month + '-'));

    useEffect(() => {
        let active = true;
        async function init() {
            try {
                const stored = loadFamily(localStorage.getItem(scope));
                if (stored && active) { setMemory(stored); setRemember(true); }
            } catch { setStorageError('No pudimos leer el registro local. Puedes borrarlo o continuar sin guardar.'); }
            try {
                const data = await SupermarketCatalogService.savedLists();
                if (!active) return;
                setLists(data);
                setMemory(m => data.some(l => l.id === m.preferences.listId) ? m : {
                    ...m, last: undefined, preferences: {...m.preferences, listId: data[0]?.id ?? '', weekly:false},
                });
            } catch { if (active) setError('No se pudieron cargar tus listas. Recarga la página para volver a consultar.'); }
            finally { if (active) setReady(true); }
        }
        void init();
        return () => { active = false; };
    }, [scope]);

    useEffect(() => {
        if (!ready || !remember) return;
        try { localStorage.setItem(scope, JSON.stringify(memory)); }
        catch { setStorageError('No se pudo guardar en este navegador. Conserva una copia de tus montos.'); }
    }, [memory, remember, ready, scope]);

    async function compare() {
        const list = lists.find(l => l.id === p.listId);
        if (!list || busy || inFlight.current) return;
        inFlight.current = true;
        setBusy(true); setError(''); setQuote(null); setChange(null);
        try {
            const next = await SupermarketCatalogService.familyQuote(p);
            const version = JSON.stringify([list.id,list.updatedAt,p.maxStores,p.brands]);
            setQuote(next);
            setChange(priceChange(memory.last,version,next));
            if (!next.missing.length) setMemory(m => ({...m, last: {version,total: next.total,timestamp: Date.now()}}));
        } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo comparar.'); }
        finally { inFlight.current = false; setBusy(false); }
    }

    useEffect(() => {
        if (!ready || started.current) return;
        started.current = true;
        if (remember && p.weekly && (!memory.last || Date.now() - memory.last.timestamp >= WEEK)) void compare();
        // Solo al entrar, nunca al escribir una preferencia.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready]);

    function update(patch: Partial<FamilyPreferences>) {
        setMemory(m => ({...m, preferences:{...m.preferences,...patch}}));
        setQuote(null); setChange(null);
    }

    function forget() {
        try { localStorage.removeItem(scope); }
        catch { setStorageError('No se pudo borrar. Revisa el almacenamiento del navegador.'); return; }
        setStorageError(''); setRemember(false); setQuote(null); setChange(null);
        setMemory({...blank(), preferences:{...defaults,listId: lists[0]?.id ?? ''}});
    }

    return <main className="mx-auto max-w-5xl break-words space-y-6 p-4 pb-28 text-sm cc-text-primary sm:p-8">
        <header className="space-y-2">
            <h1 className="text-4xl" style={{fontFamily:'var(--cc-font-display)'}}>Mi ahorro familiar</h1>
            <p className="cc-text-secondary">Compara antes de comprar. Después registra el total de tu boleta.</p>
        </header>
        {!ready ? <p role="status">Buscando tus listas…</p> : <>
        <section className={panel}>
            <label className="flex items-center gap-3"><input type="checkbox" checked={remember} disabled={busy}
                onChange={e => e.target.checked ? setRemember(true) : forget()} />Recordar mis preferencias y compras en este navegador</label>
            <p className="cc-text-secondary">Es opcional. Si lo desactivas se borra el registro local. Evítalo en equipos compartidos. Tus listas de supermercado se gestionan por separado.</p>
            {storageError && <p role="alert">{storageError} <button disabled={busy} className="underline" onClick={forget}>Borrar registro local</button></p>}
        </section>
        <div className="grid items-start gap-5 lg:grid-cols-2">
            <section className={panel}>
                <h2 className="flex items-center gap-2 text-xl"><ShoppingBasket /> Próxima compra</h2>
                {!lists.length ? <Link className="block underline" href="/resident/supermercado">Crear una lista en Supermercado</Link> :
                <fieldset disabled={busy} className="space-y-4">
                    <label className="block">Lista guardada<select className={field} value={p.listId} onChange={e => update({listId:e.target.value})}>
                        {lists.map(list => <option key={list.id} value={list.id}>{list.title}</option>)}</select></label>
                    <label className="block">Estrategia<select className={field} value={p.maxStores} onChange={e => update({maxStores:Number(e.target.value)})}>
                        <option value={1}>Una sola tienda</option>
                        {[2,3,4].map(n => <option value={n} key={n}>Menor total hasta en {n} tiendas</option>)}</select></label>
                    <label className="block">Marcas preferidas, separadas por comas<input className={field} value={p.brands} maxLength={100} onChange={e => update({brands:e.target.value})}/></label>
                    <p className="cc-text-secondary">Si una tienda no tiene tu marca, te mostramos alternativas. Revisa la selección al abrir el carro. Puedes usar las preferencias guardadas al iniciar un chat con CoCo.</p>
                    {remember && <><label className="flex gap-2"><input type="checkbox" checked={p.weekly} onChange={e => update({weekly:e.target.checked})}/>Comparar al abrir este panel si han pasado 7 días desde la última comparación completa</label>
                    <label className="block">Avisar aquí si el total baja al menos estos pesos<input className={field} type="number" min="0" max="999999999" value={p.threshold || ''} placeholder="Cualquier baja" onChange={e => update({threshold:pesos(e.target.valueAsNumber) ? e.target.valueAsNumber : 0})}/></label></>}
                    <button className={button} onClick={compare}>{busy ? 'Comparando…' : 'Comparar con despacho'}</button>
                </fieldset>}
                {error && <p role="alert">{error}</p>}
                {quote && <div aria-live="polite" className="space-y-3 border-t border-[var(--cc-line)] pt-4">
                    <p className="text-2xl">{quote.missing.length ? 'Subtotal parcial' : 'Total estimado'} {money(quote.total)}</p>
                    <p>Incluye {money(quote.delivery)} de despacho. {quote.estimated && 'Hay despachos estimados en la comparación.'} Confirma precios y disponibilidad en cada tienda.</p>
                    {!quote.missing.length && quote.baseline === null && <p>No encontramos una sola tienda que cubra toda la lista. No hay un total de referencia comparable.</p>}
                    {quote.missing.length > 0 && <p>Falta cotizar {quote.missing.join(', ')}. No calculamos ahorro con una lista incompleta.</p>}
                    {change !== null && change > 0 && change >= p.threshold && <p role="status">La misma lista bajó {money(change)} desde la última consulta. Revisa si cambiaron marcas o despachos.</p>}
                    {quote.savings !== null && quote.baseline !== null && <p>Una tienda por {money(quote.baseline)}. {quote.savings > 0 ? 'Podrías ahorrar ' + money(quote.savings) + ' al repartir la compra.' : p.maxStores === 1 ? 'Solo comparamos compras en una tienda.' : 'No encontramos una combinación más barata.'}</p>}
                    {!quote.exact && <p>Es la mejor opción encontrada, podría haber una más barata.</p>}
                    {quote.stores.map(store => <details key={store.name} className="space-y-2">
                        <summary className="cursor-pointer font-semibold">{store.name} · {money(store.total)}</summary>
                        {store.products.map((item,i) => <p key={i}>{item.cantidad} × {item.producto} · {money(item.total)}</p>)}
                        {store.link && <Link href={store.link} className="block underline">Revisar selección en {store.name}</Link>}
                    </details>)}
                </div>}
            </section>
            <section className={panel}>
                <h2 className="text-xl">Balance del mes</h2>
                <input aria-label="Mes del balance" className={field} type="month" value={month} onChange={e => setMonth(e.target.value)}/>
                <p className="text-3xl">{rows.length ? money(Math.abs(monthly)) + (monthly < 0 ? ' de gasto adicional' : ' de ahorro declarado') : 'Sin compras registradas'}</p>
                <p className="cc-text-secondary">Solo compras que tú registraste. Compara la misma lista con despacho incluido. No sumamos proyecciones ni verificamos boletas.</p>
                {rows.map(row => <div className="flex items-center justify-between" key={row.id}>
                    <span>{row.day} · {money(row.reference)} frente a {money(row.paid)}</span>
                    <button className="p-2" aria-label="Quitar compra" onClick={() => setMemory(m => ({...m,purchases:m.purchases.filter(r => r.id !== row.id)}))}><Trash2 size={18}/></button>
                </div>)}
                <form className="space-y-3" onSubmit={e => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    const reference = Number(data.get('reference')), paid = Number(data.get('paid'));
                    if (!pesos(reference) || !pesos(paid)) return;
                    const row = {id:crypto.randomUUID(),day:chileDate(),reference,paid};
                    setMemory(m => ({...m,purchases:[row,...m.purchases]}));
                    setMonth(row.day.slice(0,7)); e.currentTarget.reset();
                }}>
                    <label className="block">Precio de referencia en pesos<input className={field} type="number" name="reference" min="1" max="999999999" required/></label>
                    <label className="block">Total pagado en pesos<input className={field} type="number" name="paid" min="1" max="999999999" required/></label>
                    <button className={button}>Registrar compra de hoy</button>
                </form>
            </section>
        </div>
        <Link href="/resident/salud" className={panel + ' flex items-center gap-4'}>
            <HeartPulse className="shrink-0"/><span>Compara tu plan de salud en privado. Tus datos de salud quedan fuera del balance.</span><ArrowRight className="ml-auto shrink-0"/>
        </Link>
        </>}
    </main>;
}
