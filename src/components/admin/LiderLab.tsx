'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { LiderAttempts } from '@/lib/server/liderLab';

export default function LiderLab({ attempts }: { attempts: LiderAttempts }) {
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const attempt = attempts[index];
  const report = attempts.filter(test => results[test.rid]).map(test =>
    [test.label, test.rid, ...test.lines, results[test.rid]].join('\n')).join('\n\n');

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
        {test.label}{results[test.rid] && ' · Registrado'}
      </button>
    );
  }

  return (
    <section className="space-y-5 rounded-2xl border border-neutral-300 p-4 md:p-6">
      <h2 className="font-bold">Pruebas para iPhone</h2>
      <div className="grid gap-2 sm:grid-cols-2">{attempts.slice(0, 4).map((_, i) => choice(i))}</div>
      <details>
        <summary className="cursor-pointer">Comparar con el carro web anterior</summary>
        <div className="mt-2 flex flex-wrap gap-2">{attempts.slice(4).map((_, i) => choice(i + 4))}</div>
      </details>
      <h3 className="font-bold">{attempt.label}</h3>
      {attempt.url ? <>
        <div className="grid items-center gap-5 md:grid-cols-2">
          <div className="space-y-4">
            <p>{attempt.hint}</p>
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
        <label className="block font-semibold" htmlFor="outcome">¿Qué ocurrió en el iPhone?</label>
        <select id="outcome" value={results[attempt.rid] ?? ''} className="w-full rounded-lg border bg-white p-3 text-slate-900"
          onChange={event => { setResults({ ...results, [attempt.rid]: event.target.value }); setMessage(''); }}>
          <option value="">Sin comprobar</option>
          {['App', 'Navegador'].flatMap(destination =>
            (attempt.lines.length ? ['Canasta exacta', 'Carro vacío o diferente'] : ['Destino esperado', 'Otro destino'])
              .concat(['Verificación', 'Error']).map(status =>
                <option key={destination + status}>{destination + ' · ' + status}</option>))}
        </select>
      </> : <p role="alert">Faltan datos del catálogo para esta prueba. Puedes probar otro enlace.</p>}
      <p className="text-sm cc-text-secondary">Los resultados se conservan al cambiar de prueba. Cópialos antes de recargar o iniciar un nuevo intento.</p>
      <div className="flex flex-wrap justify-between gap-3">
        <button disabled={!report} className="underline disabled:opacity-50"
          onClick={() => copy(report)}>Copiar resultados</button>
        <button className="underline" onClick={() => window.location.reload()}>Nuevo intento</button>
      </div>
      <p role="status">{message}</p>
    </section>
  );
}
