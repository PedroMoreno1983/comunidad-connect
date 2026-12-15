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

En Mi plan de salud, usa el ingreso manual y pega líneas rotuladas. Ejemplos admitidos son «Precio mensual 4,85 UF», «Cobertura hospitalaria 90%» y «Cobertura ambulatoria 65%». La persona revisa los valores antes de reemplazar los campos. El cálculo privado usa el precio. Los porcentajes pegados permanecen en el dispositivo. No se interpretan PDF ni se infiere una cobertura específica de una clínica.

## Control del catálogo

Ejecutar antes de considerar una actualización, con ambos ZIP oficiales del mismo mes.

    npx jiti scripts/health-catalog-check.ts 202610 planes.zip cobertura.zip

Es una revisión local de claves, período, cobertura procesada e instituciones abiertas. El resultado distinto de cero requiere revisión. Este control no escribe en la base, no se ejecuta automáticamente y no certifica la vigencia de una ficha. Para nuevas sedes, seguir [el procedimiento de verificación](salud-importacion-fichas.md). No reutilizar como vigentes las fichas de otro período.
