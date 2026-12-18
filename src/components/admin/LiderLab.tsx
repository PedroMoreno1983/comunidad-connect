'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { LiderAttempts } from '@/lib/server/liderLab';

export default function LiderLab({ attempts }: { attempts: LiderAttempts }) {
  const [index, setIndex] = useState(6);
  const [results, setResults] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const attempt = attempts[index];
  const multi = index >= 6;
  const [platform, setPlatform] = useState('PC');
  const resultKey = multi ? attempt.rid + platform : attempt.rid;
  const report = attempts.filter(test => results[test.rid]).map(test =>
    [test.label, test.rid, ...test.lines, results[test.rid]].join('\n')).join('\n\n');
  const platforms = ['PC', 'Android', 'iPhone'];
  const summary = [report, ...attempts.slice(6).flatMap(test => platforms.flatMap(device => {
    const result = results[test.rid + device];
    return result ? [device + ' · ' + test.label + ' · ' + result] : [];
  }))].filter(Boolean).join('\n');

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('Copiado al portapapeles.');
    } catch {
      setMessage('El navegador bloqueó el portapapeles.');
    }
  }

  function choice(i: number) {
    const test = attempts[i];
    return (
      <button key={test.rid} aria-pressed={index === i}
        className="rounded-xl border px-4 py-3 text-left aria-pressed:bg-slate-900 aria-pressed:text-white"
        onClick={() => { setIndex(i); setMessage(''); }}>
        {test.label}{results[i >= 6 ? test.rid + platform : test.rid] && ' · Registrado'}
      </button>
    );
  }

  return (
    <section className="space-y-5 rounded-2xl border border-neutral-300 p-4 md:p-6">
      <h2 className="font-bold">Búsqueda múltiple en Líder</h2>
      <p>Abre el enlace en PC o escanea el QR con Android o iPhone. Comprueba si aparecen leche Colun, Coca-Cola Original y arroz Tucapel grado 1 en la misma búsqueda. Buscar no agrega productos al carro.</p>
      <label className="block">Equipo de prueba
        <select className="ml-2 rounded-lg border bg-white p-2 text-slate-900" value={platform}
          onChange={event => { setPlatform(event.target.value); setMessage(''); if (!multi) setIndex(6); }}>
          {platforms.map(device => <option key={device}>{device}</option>)}
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-3">{attempts.slice(6).map((_, i) => choice(i + 6))}</div>
      <details>
        <summary className="cursor-pointer font-semibold">Pruebas para iPhone y Carrito Listo</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">{attempts.slice(0, 4).map((_, i) => choice(i))}</div>
      </details>
      <details>
        <summary className="cursor-pointer">Comparar con el carro web anterior</summary>
        <div className="mt-2 flex flex-wrap gap-2">{attempts.slice(4, 6).map((_, i) => choice(i + 4))}</div>
      </details>
      <h3 className="font-bold">{attempt.label}</h3>
      {attempt.url ? <>
        <div className="grid items-center gap-5 md:grid-cols-2">
          <div className="space-y-4">
            <p className="whitespace-pre-line">{attempt.hint}</p>
            {new URL(attempt.url).pathname === '/carrito-listo' && (
              <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                Esta ruta está pensada para la app. Si se abre en el navegador y aparece un error 404,
                registra «Navegador · Error». En ese caso queda pendiente comprobar la recepción en la app.
              </p>
            )}
            {!!attempt.lines.length && <ul className="space-y-2">{attempt.lines.map(line => <li key={line}>{line}</li>)}</ul>}
            <a className="block rounded-xl bg-blue-700 p-3 text-center font-semibold text-white"
              href={attempt.url} target="_blank" rel="noopener noreferrer">Abrir en Líder</a>
            <button className="underline" onClick={() => copy(attempt.url)}>Copiar enlace</button>
          </div>
          <Image unoptimized src={attempt.qr} alt={'Código QR para ' + attempt.label}
            width={600} height={600} className="mx-auto w-full max-w-sm rounded-xl" />
        </div>
        <label className="block font-semibold" htmlFor="outcome">¿Qué ocurrió en {multi ? platform : 'el dispositivo'}?</label>
        <select id="outcome" value={results[resultKey] ?? ''} className="w-full rounded-lg border bg-white p-3 text-slate-900"
          onChange={event => { setResults({ ...results, [resultKey]: event.target.value }); setMessage(''); }}>
          <option value="">Sin comprobar</option>
          {['App', 'Navegador'].flatMap(destination =>
            (multi ? ['Tres productos', 'Resultados parciales', 'Sin coincidencias'] :
              attempt.lines.length ? ['Canasta exacta', 'Carro vacío o diferente'] : ['Destino esperado', 'Otro destino'])
              .concat(['Verificación', 'Error']).map(status =>
                <option key={destination + status}>{destination + ' · ' + status}</option>))}
        </select>
      </> : <p role="alert">Faltan datos del catálogo para esta prueba. Puedes probar otro enlace.</p>}
      <p className="text-sm cc-text-secondary">Los resultados se conservan al cambiar de prueba. Cópialos antes de recargar o iniciar un nuevo intento.</p>
      <div className="flex flex-wrap justify-between gap-3">
        <button disabled={!summary} className="underline disabled:opacity-50"
          onClick={() => copy(summary)}>Copiar resultados</button>
        <button className="underline" onClick={() => window.location.reload()}>Nuevo intento</button>
      </div>
      <p role="status">{message}</p>
    </section>
  );
}
