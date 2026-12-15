# Mi ahorro familiar

Desde Supermercado o el menú del residente, abre /resident/ahorro. Elige una lista guardada y un máximo de una a cuatro tiendas. Las marcas son preferencias entre equivalentes por tienda. El costo final y la selección se confirman en cada supermercado.

## Qué mide

- El total incluye despacho. Se avisa si el costo de despacho de alguna alternativa es estimado. Una compra parcial muestra los faltantes y queda fuera de los cálculos de ahorro y suficiencia presupuestaria.
- El ahorro potencial compara la combinación propuesta con la mejor tienda única que cubre la lista completa. No se acumula entre cotizaciones.
- El balance del mes chileno suma referencia menos pago de cada compra registrada por la persona. Puede ser negativo. Ningún dato de salud ni proyección anual entra en el balance.
- El permiso de recordar se aplica al navegador, perfil y comunidad. Sin permiso el registro vive en memoria. Desactivarlo borra la copia del navegador. No hay sincronización entre dispositivos.
- Si se activa la revisión semanal, se compara al entrar al panel una vez transcurridos siete días desde el último resultado completo. La alerta requiere la misma versión de lista y preferencias. No hay mensajes externos ni un proceso en segundo plano.
- En un chat nuevo, el botón de preferencias prepara un borrador para la última lista con marcas y máximo de tiendas. Solo se comparte al enviar. No incluye el balance ni la cartola.

## Salud

En Mi plan de salud, usa el ingreso manual y pega líneas rotuladas o selecciona un PDF de texto sin contraseña, de hasta 8 MB y 20 páginas. El navegador carga el lector desde la propia aplicación y procesa el documento en memoria. Ejemplos admitidos son «Precio mensual 4,85 UF», «Cobertura hospitalaria 90%» y «Cobertura ambulatoria 65%». La persona revisa los valores antes de reemplazar los campos. El cálculo privado usa el precio. Los porcentajes pegados permanecen en el dispositivo. No se interpretan imágenes, tablas complejas ni escaneos. Si un valor tiene varias coincidencias, se solicita revisión manual. El lector no infiere cobertura por clínica.

## Control del catálogo

Ejecutar antes de considerar una actualización, con ambos ZIP oficiales del mismo mes.

    npx jiti scripts/health-catalog-check.ts 202610 planes.zip cobertura.zip

Es una revisión local de claves, período, cobertura procesada e instituciones abiertas. El resultado distinto de cero requiere revisión. Este control no escribe en la base, no se ejecuta automáticamente y no certifica la vigencia de una ficha. Para nuevas sedes, seguir [el procedimiento de verificación](salud-importacion-fichas.md). No reutilizar como vigentes las fichas de otro período.

## Comprobación del 15 de diciembre de 2026

Archivos de octubre de [Planes de Salud](https://datos.superdesalud.gob.cl/archivos/Planes%20de%20Salud/2026/Planes_de_Salud_202610.zip) y [Cobertura Planes](https://datos.superdesalud.gob.cl/archivos/Cobertura%20Planes/2026/Cobertura_Planes_Salud_202610.zip). La revisión local identificó 2.763 planes individuales en comercialización de isapres abiertas y 2.131 con datos de cobertura procesables. El segundo número no mide cobertura por clínica.

| Plan de Consalud | Sedes revisadas | Fuente |
|---|---:|---|
| 13-LF147-26 | 15 | [Ficha y anexo, páginas 2 y 4](https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/13-LF147-26-FULL.pdf) |
| 13-SF267-26 | 18 | [Ficha y anexo, páginas 2 y 4](https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/13-SF267-26-FULL.pdf) |
| 13-EFN47-26 | 12 | [Ficha, página 2](https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/13-EFN47-26-FULL.pdf) |

Las fichas contienen condiciones adicionales en la página 6. Las huellas SHA-256 corresponden a las copias revisadas de los documentos, que pueden regenerarse. Los porcentajes hospitalarios parciales se registran aparte. El explorador indica el último corte revisado de cada plan por sede. La comparación personal solo admite coincidencias exactas de período, código, isapre, modalidad y sede.

Pendientes de recuperar en PDF y revisar para octubre: 13-FCL3307-26, 13-LF187-26, 13-FCL177-26, 13-FCL267-26 y 13-SF127-26. No se actualizó la base de producción. No sustituir el catálogo activo solo porque la revisión local encuentra algunas fichas.
