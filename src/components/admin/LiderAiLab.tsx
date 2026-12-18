'use client';

import { useState } from 'react';
import type { LiderPrompts } from '@/lib/server/liderLab';

export default function LiderAiLab({ prompts }: { prompts: LiderPrompts }) {
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<Record<string, string>>({});
  const [status, setStatus] = useState('');
  const current = prompts[index];
  const report = prompts.filter(p => results[p.title]).map(p =>
    p.title + ' (' + p.count + ' productos, ' + p.units + ' unidades) · ' + results[p.title]).join('\n');

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('Copiado al portapapeles.');
    } catch {
      setStatus('Copia el texto manualmente desde el recuadro.');
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-neutral-300 p-4 md:p-6">
      <h2 className="text-xl font-bold">Pruebas de Líder IA</h2>
      <p>Copia la instrucción, abre Líder IA y pégala en una conversación nueva. Empieza cada prueba
        con el carro vacío. Revisa marcas, formatos y cantidades en el carro sin finalizar la compra.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {prompts.map((p, i) => (
          <button key={p.title} aria-pressed={index === i}
            className="rounded-xl border px-4 py-3 text-left aria-pressed:bg-slate-900 aria-pressed:text-white"
            onClick={() => { setIndex(i); setStatus(''); }}>
            {i + 1} · {p.title}{results[p.title] && ' · Registrado'}
          </button>
        ))}
      </div>
      {current.missing ? (
        <p role="alert">Productos sin validar en el catálogo de Líder: {current.missing}. Prueba otra lista o vuelve más tarde.</p>
      ) : <>
        <p className="font-bold">{current.count} productos · {current.units} unidades</p>
        <textarea readOnly aria-label="Instrucción para Líder IA" value={current.text} key={current.title}
          className="w-full rounded-xl border bg-white p-3 text-slate-900" rows={index === 4 ? 12 : 7} />
        <div className="flex flex-wrap gap-3">
          <button className="rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white"
            onClick={() => copy(current.text)}>Copiar instrucción</button>
          <a href="https://liderai.prod.walmart.com/" target="_blank" rel="noopener noreferrer"
            className="rounded-xl border px-4 py-3 font-semibold">Abrir Líder IA</a>
        </div>
        <p className="text-sm cc-text-secondary">El enlace abre el servicio externo sin enviar la lista.
          Si aparece “no healthy upstream”, registra «Servicio no disponible».</p>
        <label htmlFor="ai-outcome" className="block font-semibold">Resultado observado en Líder IA</label>
        <select id="ai-outcome" className="w-full rounded-lg border bg-white p-3 text-slate-900"
          value={results[current.title] ?? ''}
          onChange={event => { setResults({ ...results, [current.title]: event.target.value }); setStatus(''); }}>
          <option value="">Sin comprobar</option>
          <option>Carro exacto automáticamente</option>
          <option>Carro exacto tras confirmar</option>
          <option>Productos o cantidades incorrectos</option>
          <option>Solo sugerencias, carro vacío</option>
          <option>Verificación o inicio de sesión</option>
          <option>Servicio no disponible</option>
        </select>
      </>}
      <p className="text-sm cc-text-secondary">Resultados temporales. Cópialos antes de recargar la página.</p>
      {report && <textarea readOnly aria-label="Informe de Líder IA" rows={3} value={report}
        className="w-full rounded-xl border bg-white p-3 text-slate-900" />}
      <button disabled={!report} className="underline disabled:opacity-50"
        onClick={() => copy(report)}>Copiar resultados de Líder IA</button>
      <p role="status">{status}</p>
    </section>
  );
}
