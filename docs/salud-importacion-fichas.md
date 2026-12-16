# Fichas contractuales y redes por sede

En Salud → **Ver catálogo nacional** → **Ver fichas verificadas por isapre** aparece el avance del mismo corte nacional: planes en venta de red preferente o cerrada con **al menos una sede documentada**, sobre todos los de esas dos modalidades. No cuenta la misma ficha varias veces, no cambia al filtrar la tabla y un 0 no implica que los planes excluyan la clínica. No es un indicador de cuántas sedes ni de cuántas prestaciones cubre cada plan.

## Antes de importar

1. Conserva el ZIP oficial **Planes de Salud** del mismo corte, el índice original (Excel/CSV) y los PDF originales. Verifica el origen, la vigencia contractual, la disponibilidad de un enlace público estable y la autorización para usar los documentos. No importes fichas de afiliados ni enlaces privados o con token.
2. Usa la planilla para vincular cada ficha con su código exacto. Una persona debe confirmar la modalidad, identificar cada sede (no solo el nombre de la cadena), leer los porcentajes del grupo correspondiente y sus condiciones y topes. Las planillas índice, porcentajes «hasta», fichas escaneadas sin texto comprobable, exclusiones dudosas o sedes ambiguas no se publican automáticamente.
3. Prepara un **índice revisado JSON** a partir del índice recibido. El importador no adivina columnas de Excel ni interpreta cláusulas. Repite los elementos de `documents` por ficha; cada elemento puede tener varias sedes. El siguiente es un ejemplo de forma (valores y huella ilustrativos, no datos para publicar):

```json
{
  "version": 1,
  "catalogPeriod": "202609",
  "branches": {
    "sede-comuna-nombre": "Clínica Ejemplo · Comuna"
  },
  "documents": [{
    "isapreCode": 107,
    "planCode": "CODIGO-EXACTO",
    "careMode": "preferente",
    "file": "contrato-ejemplo.pdf",
    "sourceUrl": "https://www.consalud.cl/contrato-ejemplo.pdf",
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "reviewedOn": "2026-12-04",
    "exactSiteReviewed": true,
    "sites": [{
      "clinicId": "sede-comuna-nombre",
      "siteText": "Clínica Ejemplo (Comuna)",
      "page": 2,
      "conditionsPage": 5,
      "hospitalPct": 90,
      "hospitalOnly": true,
      "outpatientPct": null,
      "conditions": ["Bonificación con bono y médico en convenio."],
      "limits": ["Indica aquí la prestación, el tope, la unidad y su alcance, tal como figuran en la ficha."]
    }]
  }]
}
```

- Para una sede existente usa su identificador en `HEALTH_CLINIC_BRANCHES` o en `clinicEvidence/imported.json`, sin declararla de nuevo. Para las nuevas usa `sede-<comuna>-<nombre>` y un nombre que desambigüe la sucursal. La leyenda literal (`siteText`) debe aparecer en la página citada; si el PDF separa el nombre en columnas o líneas, usa un fragmento distintivo que aparezca junto en el texto, y confirma visualmente la sede completa. La coincidencia de texto es un control adicional, no una interpretación de cobertura.
- Usa `null` cuando un porcentaje no está documentado. Usa `hospitalOnly: true` si el porcentaje hospitalario **no** corresponde también a cirugía mayor ambulatoria. Puedes declarar el porcentaje ambulatorio ordinario por separado si consta en la misma página y grupo. Si se trata de páginas diferentes o de un nivel de cobertura que no cabe en el modelo, conserva la lectura para revisión y no extrapoles.
- Si una tasa hospitalaria solo se aplica a un grupo más acotado, usa `hospitalPct: null`, `hospitalOnly: false` y el campo opcional `hospitalPartialPct`, con una nota que delimite las prestaciones. Convive muestra el porcentaje como parcial y no lo trata como una tasa hospitalaria general.
- `conditionsPage`, `conditions` y `limits` son opcionales. No apliques topes generales a un anexo si este no los respalda. Una ficha puede tener muchas condiciones, no todas simplificables en un porcentaje.

## Validar y publicar el lote

En Linux con las dependencias del repositorio instaladas y `pdftotext` de Poppler:

```sh
npm run health:clinic-import -- /ruta/Planes_de_Salud_202609.zip /ruta/indice-revisado.json /ruta/pdfs
npm run health:clinic-import -- /ruta/Planes_de_Salud_202609.zip /ruta/indice-revisado.json /ruta/pdfs --stage /tmp/fichas-validadas.json
```

El primer comando solo informa los cruces nuevos y los ya publicados. El segundo emite un archivo nuevo para revisión; se niega a sobrescribir uno existente. Ambos validan código, isapre, venta, corte y modalidad contra el catálogo, existencia de la página, texto, huella del documento y duplicados. Si hay errores se rechaza el lote completo. Si un cruce publicado cambia, hay que revisar el cambio en el repositorio, no sobreescribirlo desde el lote. Los registros de cortes anteriores nunca se cuentan como evidencia de un corte nuevo.

Después de revisar el cambio y el permiso de publicación, actualiza `src/lib/health/clinicEvidence/imported.json` con la salida. Ejecuta pruebas, comprueba que solo contiene datos documentales públicos y publica por el proceso normal de Convive. No subas los originales ni la planilla de trabajo a Git. El comando no escribe en producción ni llama a terceros.

## Recopilación de fichas públicas

El flujo 'Fichas públicas de isapres' revisa cada martes a las 09:37 UTC y a pedido el último archivo mensual legible de los seis anteriores. Consulta hasta ocho páginas por isapre del registro, incluidas las cerradas, y rota hasta 40 enlaces por semana por institución. Consalud también permite construir el enlace desde el código. Las otras fuentes dependen de enlaces públicos HTML. Visores con JavaScript, documentos escaneados, enlaces firmados, portales con sesión y errores de origen pueden dejar planes sin ficha. El informe distingue páginas, intentos, fallos, documentos sin código único y respuestas 429. Revisar las advertencias aun con ejecución verde. Un nuevo código de isapre en venta detiene la tarea para actualizar SOURCES.

El artefacto revision-isapres conserva report.json durante 30 días. No se publican los PDF ni se escribe en la base. Para reproducir un lote con copias locales usar Python 3, curl y pdftotext o PyMuPDF.

    python scripts/collect_health.py --out ../revision --local --zip ../planes.zip --period 202610 --batch 0
    python -B scripts/test_collect_health.py

Usar el período y batch del informe. Los enlaces pueden cambiar. Comparar el SHA-256 antes de revisar. Cada entrada de insurers[].documents es una candidata. candidatePages solo señala páginas con porcentajes y posibles prestadores. Revisar visualmente sede, grupo de prestaciones, vigencia, topes, condiciones y páginas. Completar el manifiesto anterior con las filas comprobadas, quitar candidatePages, fechar y marcar exactSiteReviewed solo tras esa revisión. Ejecutar el importador y revisar el cambio en PR. El comparador y get_clinic_coverage cruzan el catálogo activo con las fichas revisadas por período, isapre, código, modalidad y sede.

## Copias comerciales de referencia

El informe mantiene externalCopies separado de las fuentes primarias. Cada semana se consultan hasta ocho códigos preferentes pendientes por isapre y, si hay cupo, se vuelve a comprobar una ficha ya revisada por isapre del índice público de CotizadorSalud para las seis isapres sin fichas directas. Se exige que el PDF contenga el código exacto en la portada. Los documentos candidatos no se publican automáticamente.

En commercial.ts se transcriben solo los grupos de hospitalización y consulta médica de la primera página revisada. Se registra la huella SHA-256 de cada copia, la modalidad y el período del catálogo donde aparece el plan. La vigencia contractual se debe confirmar con la isapre. No se infieren sedes de INDISA ni porcentajes ambulatorios de centros de la misma red. No usar esas filas para ordenar recomendaciones de ahorro ni admitir esos dominios en el importador oficial. Al conseguir una fuente primaria para la misma sede y el mismo corte, retirar el duplicado externo.

El lote 49634874219 contenía 48 códigos distintos. Se cruzaron con los archivos de septiembre y octubre de 2026. Se eligió septiembre para los 42 planes presentes en el catálogo activo y octubre para los otros seis de Vida Tres. Se revisaron además trece documentos de septiembre. Las fichas PPV25 distinguen dos grupos hospitalarios y se muestran como parciales. Un porcentaje ausente queda sin confirmar.

La tarea semanal contrasta las huellas de commercial.ts por isapre y código. Las copias idénticas suman en unchanged y no entran a la cola. Una huella distinta genera un aviso y se conserva la huella anterior en previousSha256. Revisar el nuevo documento antes de actualizar la evidencia. El estado new señala códigos que aún no tienen copia comercial revisada.
