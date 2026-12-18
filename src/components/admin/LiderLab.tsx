'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { LiderAttempts } from '@/lib/server/liderLab';

export default function LiderLab({ attempts }: { attempts: LiderAttempts }) {
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState('');
  const [message, setMessage] = useState('');
  const attempt = attempts[index];

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('Copiado al portapapeles.');
    } catch {
      setMessage('El navegador bloqueó el portapapeles.');
    }
  }

  return (
    <section className="space-y-5 rounded-2xl border border-neutral-300 p-4 md:p-6">
      <div className="flex flex-wrap gap-2">
        {attempts.map(({ rid, lines }, i) => (
          <button key={rid} aria-pressed={index === i}
            className="rounded-full border px-4 py-2 aria-pressed:bg-slate-900 aria-pressed:text-white"
            onClick={() => { setIndex(i); setMessage(''); setResult(''); }}>
            {lines.length === 1 ? 'Un producto' : 'Tres productos'}
          </button>
        ))}
      </div>
      <div className="grid items-center gap-5 md:grid-cols-2">
        <div className="space-y-4">
          <h2 className="font-bold">Carro esperado</h2>
          <ul className="space-y-3">{attempt.lines.map(line => <li key={line}>{line}</li>)}</ul>
          <a className="block rounded-xl bg-blue-700 p-3 text-center font-semibold text-white"
            href={attempt.url} target="_blank" rel="noopener noreferrer">Abrir en Líder</a>
          <div className="flex flex-wrap justify-between gap-3">
            <button className="underline" onClick={() => copy(attempt.url)}>Copiar enlace</button>
            <button className="underline" onClick={() => window.location.reload()}>Nuevo intento</button>
          </div>
        </div>
        <Image unoptimized src={attempt.qr} alt="Código QR del carro de prueba de Líder"
          width={600} height={600} className="mx-auto w-full max-w-sm rounded-xl" />
      </div>
      <label className="block font-semibold" htmlFor="outcome">¿Qué ocurrió en el teléfono?</label>
      <select id="outcome" value={result} className="w-full rounded-lg border bg-white p-3 text-slate-900"
        onChange={event => { setResult(event.target.value); setMessage(''); }}>
        <option value="">Sin comprobar</option>
        <option>App con productos y cantidades correctos</option>
        <option>App con carro vacío o incorrecto</option>
        <option>Navegador con carro correcto</option>
        <option>Navegador con carro vacío o incorrecto</option>
        <option>Verificación o error</option>
      </select>
      <p className="text-sm cc-text-secondary">Resultado manual y temporal. Cópialo antes de cambiar de prueba.</p>
      <button disabled={!result} className="underline disabled:opacity-50"
        onClick={() => copy(['Líder · ' + attempt.rid, ...attempt.lines, result].join('\n'))}>Copiar resultado</button>
      <p role="status">{message}</p>
    </section>
  );
}
