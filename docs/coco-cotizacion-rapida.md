# Cotización rápida de la última lista guardada en CoCo

El botón **Compara mi última lista** en el chat web de residentes hace una consulta de precios sin un modelo. También entiende peticiones explícitas como:

- `Compara mi última lista` (subtotal de productos, no supone despacho gratis).
- `Recalcula mi última lista hasta $40.000, con despacho de $3.500 por tienda` (importe **declarado por la persona**, no una tarifa real ni predeterminada). Si los despachos difieren, usar el comparador por tienda.

Busca la última lista del residente autenticado, hasta 25 productos; usa la ventana de frescura del catálogo existente (96 h) sin consultar tiendas para llenar huecos; ejecuta el mismo optimizador del comparador para hasta dos tiendas. Exige canasta completa y respeta los mínimos conocidos. No guarda listas, no actualiza el catálogo, no abre ni carga carros y no compra. Sí conserva el historial de chat y la señal temática que ya existe. Los precios/stock finales se confirman en la tienda. Las peticiones abiertas, adjuntos y resoluciones siguen su flujo anterior; no se reutiliza una cotización previa como fuente.

## Evidencia y medición

Las pruebas de la ruta real `POST /api/coco` sustituyen sesión, catálogo y modelo por dobles controlados; verifican 0 invocaciones al modelo, permisos, presupuesto, ausencia de una lista y recálculo cuando cambia el precio. No son medidas de producción. `Server-Timing` distingue tiempo desde la entrada en el atajo hasta persistir su respuesta, lectura de lista, catálogo y optimizador; no expone lista ni identidad. Para medir el tiempo que espera el usuario, cronometra la petición completa, no solo ese encabezado.

Siguiente ensayo: comparar el chat con y sin el atajo sobre las mismas listas y precios, contabilizar muestras completas, 0 escrituras comerciales, llamadas y costo estimado por éxito, y mediana/p95 de la petición. Medir por separado la proporción de mensajes que entra al atajo: no extrapolar el costo cero de IA de esta ruta al chat completo. Una comparación real con modelos requiere fijar un tope previo a cada llamada; estas pruebas no usan APIs de IA ni pedidos reales.
