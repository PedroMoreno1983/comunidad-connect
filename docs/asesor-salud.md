# Asesor de salud: isapre, Fonasa y seguros

Pantalla privada `/resident/salud` («Mi plan de salud»). Muestra estimaciones para comparar alternativas de isapre, Fonasa y escenarios de seguro; no vende ni cotiza oficialmente. Los datos ingresados no se guardan ni se envían a CoCo.

## Qué responde

Desde el catálogo se puede usar «Este es mi plan», o buscar un plan con el código
de la cartola, incluso si ya no está a la venta. El precio actual se puede
informar en pesos o UF. El resumen muestra la diferencia en valor mensual
antes de copagos; sin el plan identificado no afirma una mejora de cobertura.

1. **¿Estoy pagando de más?** Muestra el precio de su plan (de la cartola o calculado) contra su 7% legal y contra todos los planes en venta en su región.
2. **¿Qué alternativa conviene?** Hasta tres, cada una con su razón:
   - ahorro: la más barata con cobertura parecida o mejor;
   - equilibrio: la que más cubre por peso pagado;
   - más cobertura: la que más cubre sin subir más de un 30%.
3. **¿Fonasa o isapre?** Muestra el tramo de Fonasa y su costo (siempre el 7%, sin importar las cargas).
4. **¿Fonasa con un seguro?** Calcula el 7% más la prima de un seguro complementario o catastrófico. Usa la prima que cotizó la persona o, si no tiene, un rango de mercado.
5. **Reglas.** Explica GES, CAEC, preexistencias, cargas (incluidas personas sin parentesco), cómo cambiarse, el alza anual, la Ley Corta, los tramos de Fonasa y los seguros. El comparador enlaza a las fuentes oficiales.
6. **Avisos para el hogar.** Después de comparar, y solo si la persona está en una isapre:
   - el próximo cumpleaños cruza un tramo de la Tabla de Factores Única, o una carga cumple 2 años y empieza a pagar precio base. No tenemos el mes de nacimiento. El alza en pesos usa el precio base del plan identificado; un plan al 7% no cambia por el factor. En Fonasa no se muestra: el 7% no usa esa tabla;
   - la ficha del plan marca una última adecuación de hace al menos 11 meses. Se dice que la carta sigue el aniversario del contrato, no esa fecha, y el tope general de 2026 (3,5 %, con tope propio por isapre);
   - hay un plan del mismo corte y modalidad, con porcentajes publicados que no bajan más de 2 puntos en lo que marcó, y un ahorro de al menos $15.000 y del 8% del monto de referencia. No afirma la misma red, topes ni copagos. Si la prioridad es una clínica, solo entra un plan con ficha de esa sede.

### Busca por prioridad

- **Pagar menos:** filtra por precio mensual estimado inferior al monto actual,
  antes de copagos. Sin referencia personal, ordena por precio sin afirmar ahorro.
- **Mantener mi clínica:** filtra por coincidencia exacta de sede, isapre, código,
  modalidad y período. Puede haber solo una prestación verificada; el otro dato
  queda explícitamente sin verificar.
- **Mejorar cobertura:** solo dentro de la misma modalidad y corte; requiere ambos
  porcentajes publicados, sube al menos uno y no baja el otro. No implica mejora
  de red, topes o copagos.
- Sin prioridad explícita se mantiene el resumen general. Se muestran hasta
  tres resultados y el total que cumple el filtro.

## Datos y fuentes

| Dato | Fuente | Dónde vive |
|---|---|---|
| Planes individuales en venta o con afiliados (unos 46 mil) | Datos abiertos de la Superintendencia de Salud, «Planes de Salud» | `health_plans`, carga mensual |
| Cobertura de cada plan en venta por tipo de prestación (mediana) | «Cobertura Planes» (564 MB por mes, se lee en streaming) | `health_plans.coverage` |
| Cuánto devuelve cada plan en 9 prestaciones frecuentes (porcentaje y tope por atención, libre elección) | «Cobertura Planes» + «Arancel Isapre» (anual, unos 10 MB): un tope en veces arancel se multiplica por el valor de la prestación en el arancel del plan (campo 25 del archivo de planes) | `health_plans.benefits` |
| Tabla de Factores Única | Circular IF/N° 343 (revisada en el documento escaneado) | `src/lib/health/rules.ts` |
| Prima GES 2026 por isapre | Resolución Exenta 1.541, Diario Oficial del 29-12-2025 | `rules.ts` |
| Tope imponible: 90 UF | Superintendencia de Salud, desde febrero de 2026 | `rules.ts` |
| Ingreso mínimo: $553.553 | Ley 21.830, desde el 01-05-2026 | `rules.ts` |
| UF del día | mindicador.cl (Banco Central), caché de 6 horas, con respaldo | `advisor.ts` |
| Primas de seguros complementarios | No hay datos abiertos: rango de mercado 2026, o la prima que cotice la persona | `rules.ts` |

**Valores que cambian cada año y hay que actualizar en `rules.ts` y en su prueba:** prima GES (cada decreto GES), tope imponible (febrero), ingreso mínimo (mayo y enero) y el rango de seguros.

La actualización automática está desactivada. Mostrar siempre el período cargado. Antes de programar el importador, validar datos en una tabla de preparación y publicar el período completo de forma atómica sin perder cobertura por archivos faltantes.

### Cuánto devuelve por atención

En el corte 202609 se calculó el tope en pesos o UF de 16.979 de las 17.051 bonificaciones con tope (99,6 %). Colmena no informa líneas en «Cobertura Planes» en ese corte, así que sus planes no muestran este bloque. Nueva Masvida nombra su arancel distinto en el archivo de planes («… (EX MVPC#3 PESOS)»); se reconoce por el nombre antiguo solo si coincide con un único arancel. En parto y cirugías el arancel es el de los honorarios médicos, no la cuenta de la clínica. No se calcula copago: depende del precio que cobre cada prestador.

## Cálculo

Precio mensual estimado = precio base × suma de factores (Tabla de Factores Única; excluye cargas menores de 2 años del precio base) + prima GES × beneficiarios. No equivale a una cotización contractual; no se prometen excedentes por debajo del 7% referencial del mes. Un plan en pesos se pasa a UF; uno «al 7%» cuesta el 7%. La CAEC no se suma porque depende del contrato, y así se advierte.

El 7% legal se calcula como 7% × mín(renta imponible, 90 UF).

Tramo de Fonasa:
- A: sin ingresos.
- B: hasta el ingreso mínimo.
- C: hasta 1,46 ingresos mínimos.
- D: sobre eso.

Con 3 o más cargas, C pasa a B y D pasa a C.

Cobertura en lo que la persona usa: mediana de bonificación por capítulo del arancel (consultas, laboratorio, imágenes, día cama, cirugía), ponderada por cuánto se atiende (poco, normal o harto). No se piden diagnósticos.

## Personas sin parentesco

Dos adultos sin matrimonio ni Acuerdo de Unión Civil no pueden juntar sus 7% en un contrato. Cada uno cotiza en el suyo, con sus hijos como cargas legales. Uno puede pedir incluir al otro como carga médica, pero la isapre puede rechazarlo. Los planes grupales los negocia un empleador o una entidad, no un grupo de personas.

La pantalla lo explica. **Pendiente:** confirmar con la Superintendencia o con jurisprudencia (Norma) si existe alguna vía para sumar cotizaciones entre personas sin vínculo legal.

## Límites legales

- Convive compara y explica. No negocia ni suscribe contratos de isapre: eso lo hace un agente de ventas inscrito en la Superintendencia. Tampoco intermedia seguros: eso lo hace un corredor inscrito en la CMF.
- No se guardan los datos que la persona ingresa ni se piden diagnósticos (la salud es un dato sensible).
- El orden de las alternativas es por ahorro y cobertura, nunca por un convenio comercial.

## Pendiente

- Leer la cartola o el FUN (PDF o foto) con el mismo lector de boletas de Cuentas, para llenar el plan y el precio pactado sin escribir.
- Precios reales de seguros complementarios por edad: convenio con aseguradoras o un corredor.
- Red de prestadores por plan: los datos abiertos no la traen. La búsqueda por texto solo encuentra coincidencias en el nombre; no verifica la red.

## Plan que no aparece en el catálogo

En **Compara con tu plan actual → Ingresar datos de mi cartola**, se puede ingresar el valor mensual (CLP o UF) y/o porcentajes ambulatorio y hospitalario. No se solicitan documentos, RUT ni información clínica. El precio usa la comparación y conversión habituales antes de copagos; los porcentajes manuales quedan en la memoria de la página, no se envían y no se guardan.

Los resultados muestran los porcentajes manuales como «informado por ti», junto a las cifras del catálogo. No se usan para inferir mejoras, calcular copagos ni verificar la red de la clínica; la prioridad «Mejorar cobertura» requiere un plan identificado con una base comparable. Las fichas verificadas de las alternativas siguen siendo independientes de los datos de la cartola.
