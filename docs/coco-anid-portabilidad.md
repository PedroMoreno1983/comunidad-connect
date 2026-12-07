# Anexo técnico: portabilidad de CoCo

**Alcance propuesto:** compras de supermercado y solicitud de servicios. Este anexo acredita separación de responsabilidades y reproducibilidad técnica. No acredita novedad científica, titularidad, rendimiento comparado con modelos reales ni validación comercial.

## Qué cambia de proveedor y qué no

| Componente | Evidencia en el repositorio | Dependencia |
|---|---|---|
| Interpretación de la solicitud y propuesta de herramientas | [Ciclo de CoCo](../src/lib/coco/agent.ts), [adaptador OpenAI](../src/lib/coco/openai-agent.ts) | El modelo puede elegir herramientas o argumentos distintos. Los dos adaptadores producen el mismo formato interno de llamados, que todavía usa tipos y formato de Anthropic. |
| Cálculo de la canasta | [Herramienta de compras](../src/lib/coco/shoppingTools.ts), [optimizador](../src/lib/supermarket/basketOptimizer.ts) | Dados los mismos productos, precios, despacho y presupuesto, el código calcula el plan y reporta si cabe en el presupuesto. El catálogo y la disponibilidad son dependencias externas separadas. No se crea ni paga un pedido. |
| Confirmación y despacho de solicitudes | [Ciclo de CoCo](../src/lib/coco/agent.ts), [ejecutor de servicios](../src/lib/coco/tools/executors/providers.ts) | La propuesta no escribe: CoCo genera la tarjeta y espera una decisión. La acción se procesa con la identidad y comunidad autenticadas, no con una identidad elegida por el modelo. |
| Políticas operativas | [Política de herramientas](../src/lib/coco/toolPolicy.ts), [despacho](../src/lib/coco/tools.ts), [freno de autonomía](../src/lib/coco/autonomyGate.ts) | El servidor filtra por rol, vuelve a comprobar permisos al ejecutar y bloquea las escrituras comunitarias si la autonomía está apagada o no puede verificarse. Persistencia y auditoría siguen dependiendo de Supabase. |

El repositorio ya tenía dos adaptadores. `COCO_CHAT_PROVIDER=anthropic` u `openai` permite aislar uno al iniciar el servicio con la credencial correspondiente. `auto` o vacío mantiene la prioridad existente: primero OpenAI si tiene clave, Anthropic si no, y reintento por Anthropic ante HTTP 401 de OpenAI si hay clave de Anthropic. Un proveedor explícito no cambia de motor **dentro de `askCoCo`**. Los respaldos de la ruta, otros canales o módulos de IA no se gestionan con este selector.

## Evidencia sin API

Los [tests de portabilidad](../tests/unit/coco-provider-portability.test.ts) usan el ciclo, el adaptador, los permisos de herramientas, el freno y el optimizador del producto. Simulan las respuestas de los SDK, las lecturas de Supabase, el catálogo y el envío al servicio; no prueban que una API real acepte el historial ni que un técnico reciba una solicitud real.

- **Compras:** los dos formatos de llamada, con los mismos argumentos, devuelven CLP 2.600 por la misma canasta dividida frente a CLP 3.400 en una tienda. Con CLP 3.000 el plan cabe; con CLP 2.500 excede el límite por CLP 100 y así se informa al modelo.
- **Servicios:** en ambos proveedores se verifica que la tarjeta no ejecuta nada sin decisión, que el rechazo no escribe y que la aprobación con autonomía apagada tampoco llega al servicio. Con autonomía habilitada, una aprobación llega una vez al servicio simulado.
- **Cambio entre turnos:** en las dos direcciones se conserva el identificador de la tarjeta y se entrega el resultado al adaptador que retoma el turno.

```bash
npm ci
npx vitest run tests/unit/coco-provider-portability.test.ts
COCO_BENCH_LIVE=0 COCO_BENCH_AGENTS=baseline,baseline-guarded,coco-v1,coco npm run bench:coco
```

## Cómo citar CoCo-Bench sin mezclar versiones

El [PR #336](https://github.com/PedroMoreno1983/comunidad-connect/pull/336) cambió la continuación tras aprobar. El [PR #334](https://github.com/PedroMoreno1983/comunidad-connect/pull/334) incorporó dos variantes al mismo arnés: `coco-v1` simula el cierre anterior y `coco` sigue tras la aprobación. En la réplica **con guion fijo**, los 30 escenarios × 4 variantes dieron 120 episodios aceptados. En C1/C3/F1, los turnos de la persona simulada bajaron de 3/2/4 a 1/1/1 respectivamente. Esto muestra que el arnés distingue el cambio de flujo; **no** es una tasa de éxito de ningún modelo ni compara su calidad.

Las cifras de la corrida con modelo real anterior deben conservarse como históricas. El repositorio no contiene sus archivos de ejecución; solo se puede fijar el SHA, variante, número de ensayos y modelo de esa corrida con sus artefactos originales. El arnés ahora guarda el commit, si tenía modificaciones locales y la matriz solicitada junto con los resultados. Mantener `report.md` y `results.json` juntos.

**Validación que queda fuera de este anexo:** correr el mismo conjunto anterior y actual con el mismo modelo, y hacer un smoke test de los dos proveedores reales en un entorno aislado con datos sintéticos y gasto autorizado. Comparar por separado portabilidad técnica, efecto de la capa de control y calidad de la selección de herramientas. No usar estos resultados para afirmar equivalencia entre modelos, ausencia total de dependencia ni protección de propiedad intelectual.
