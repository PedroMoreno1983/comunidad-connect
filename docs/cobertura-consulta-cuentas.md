# Cobertura de consulta de deuda para Cuentas

La revisión abarca las 56 opciones del catálogo de Convive en Chile. El catálogo de Manteca sigue pendiente de acceso. Los identificadores indicados son los que pide Convive actualmente. Cada proveedor de datos debe confirmar el formato de entrada que acepta.

## Confirmación de Manteca

Según la respuesta comercial recibida el 30 de noviembre de 2026, Bill Payments opera en Chile en CLP. El catálogo contiene el código, el tipo de producto y los métodos de consulta por convenio. La consulta de facturas pendientes devuelve monto, vencimiento y tipo de factura. Convive puede hacer esta consulta antes del pago sin abrir una billetera por residente.

Para obtener acceso de prueba, Manteca pide una empresa constituida, un acuerdo con Global Api Services y los formularios de alta y de verificación de empresa. El formulario de alta se abre sin sesión de Google y pide razón social, país, ID fiscal, dirección y datos de los firmantes. El formulario de verificación requiere iniciar sesión en Google.

- [Alta de Manteca](https://docs.google.com/forms/d/1nnxm9GyQdz2WusnCYZvfQjZnAFwOJ5vDKSJvzz483WQ/viewform)
- [Verificación de empresa (KYB)](https://docs.google.com/forms/d/e/1FAIpQLSfjtPnYHU4qJJAZHIyaKbOJxm0EU2eg1fRo-MnEP6g3oFC5XA/viewform)
- [Sandbox de Manteca](https://sandbox.manteca.dev)

## Qué verificar con el acceso de prueba

- Exportar el catálogo chileno desde la API y cruzarlo con los 56 identificadores de Convive.
- Registrar el código de empresa, método e identificador aceptado para cada convenio, incluyendo variantes como hogar y móvil.
- Probar con los datos de ejemplo de Manteca cuentas con deuda, cuentas al día e identificadores inválidos. Revisar monto, moneda y vencimiento donde estén disponibles.
- Mantener pendiente la cobertura de convenios sin evidencia en el sandbox. Una coincidencia de nombre en el catálogo solo identifica un candidato para la prueba.
- Confirmar precios por consulta, mínimo mensual, costo de activación y condiciones del sandbox antes de contratar.

## Opciones de Convive

### Luz (12)

| ID en Convive | Opción | Identificador actual | Manteca | Evidencia alternativa |
|---|---|---|---|---|
| `cge` | CGE | N° de cliente | Pendiente | [CGE identifica a Servipag como canal de pago](https://sucursalvirtual.cge.cl/pago-en-linea). Consulta por API pendiente de confirmar. |
| `chilquinta` | Chilquinta | N° de cliente | Pendiente | Pendiente |
| `coopelan` | Coopelan | N° de cliente | Pendiente | Pendiente |
| `copelec` | Copelec | N° de cliente | Pendiente | Pendiente |
| `crell` | CRELL | N° de cliente | Pendiente | Pendiente |
| `edelaysen` | Edelaysen | N° de cliente | Pendiente | Pendiente |
| `edelmag` | EDELMAG | N° de cliente | Pendiente | Pendiente |
| `eepa` | EEPA | N° de cliente | Pendiente | Pendiente |
| `enel` | Enel | N° de cliente | Pendiente | [Consulta documentada por Khipu](https://docs.khipu.com/apis/v1/cl/services/enel.cl/openapi/other/debtstatusbyclientidentifier) |
| `frontel` | Frontel | N° de cliente | Pendiente | Pendiente |
| `luz-osorno` | Luz Osorno | N° de cliente | Pendiente | Pendiente |
| `saesa` | Saesa | N° de cliente | Pendiente | Pendiente |

### Agua (13)

| ID en Convive | Opción | Identificador actual | Manteca | Evidencia alternativa |
|---|---|---|---|---|
| `aguas-andinas` | Aguas Andinas | N° de cuenta | Pendiente | [Consulta documentada por Khipu](https://docs.khipu.com/apis/v1/cl/services/aguasandinas.cl/openapi/other/debtstatusbyclientidentifier) |
| `aguas-antofagasta` | Aguas Antofagasta | N° de cliente | Pendiente | Pendiente |
| `aguas-araucania` | Aguas Araucanía | N° de servicio | Pendiente | Pendiente |
| `aguas-chanar` | Aguas Chañar | N° de cliente | Pendiente | Pendiente |
| `aguas-del-altiplano` | Aguas del Altiplano | N° de servicio | Pendiente | Pendiente |
| `aguas-del-valle` | Aguas del Valle | N° de servicio | Pendiente | Pendiente |
| `aguas-magallanes` | Aguas Magallanes | N° de servicio | Pendiente | Pendiente |
| `aguas-patagonia` | Aguas Patagonia | N° de cliente | Pendiente | Pendiente |
| `essbio` | Essbio | N° de servicio | Pendiente | Pendiente |
| `esval` | Esval | N° de servicio | Pendiente | Pendiente |
| `nuevosur` | Nuevosur | N° de servicio | Pendiente | Pendiente |
| `smapa` | SMAPA | N° de cliente | Pendiente | Pendiente |
| `suralis` | Suralis | N° de servicio | Pendiente | Pendiente |

### Gas (8)

| ID en Convive | Opción | Identificador actual | Manteca | Evidencia alternativa |
|---|---|---|---|---|
| `abastible` | Abastible | N° de cliente | Pendiente | Pendiente |
| `gas-sur` | Gas Sur | N° de cliente | Pendiente | Pendiente |
| `gasco` | Gasco | N° de cliente | Pendiente | Pendiente |
| `gasco-magallanes` | Gasco Magallanes | N° de cliente | Pendiente | Pendiente |
| `gasvalpo` | GasValpo | N° de cliente | Pendiente | Pendiente |
| `intergas` | Intergas | N° de cliente | Pendiente | Pendiente |
| `lipigas` | Lipigas | N° de cliente | Pendiente | Pendiente |
| `metrogas` | Metrogas | N° de cliente | Pendiente | [Consulta documentada por Khipu](https://docs.khipu.com/apis/v1/cl/services/metrogas.cl/openapi/other/debtstatusbyclientidentifier) |

### Internet (8)

| ID en Convive | Opción | Identificador actual | Manteca | Evidencia alternativa |
|---|---|---|---|---|
| `claro-hogar` | Claro Hogar | RUT del titular | Pendiente | Pendiente |
| `entel-internet` | Entel Hogar | RUT del titular | Pendiente | Pendiente |
| `gtd` | GTD | RUT del titular | Pendiente | Pendiente |
| `movistar-internet` | Movistar Hogar | RUT o código de cliente | Pendiente | Pendiente |
| `mundo` | Mundo | RUT del titular | Pendiente | Pendiente |
| `telsur` | Telsur | RUT del titular | Pendiente | Pendiente |
| `vtr-internet` | VTR | RUT del titular | Pendiente | Pendiente |
| `wom-internet` | WOM Fibra | RUT del titular | Pendiente | Pendiente |

### Autopistas y TAG (9)

| ID en Convive | Opción | Identificador actual | Manteca | Evidencia alternativa |
|---|---|---|---|---|
| `autopase` | Autopase | RUT del titular | Pendiente | Pendiente |
| `costanera-norte` | Costanera Norte | RUT del titular | Pendiente | Pendiente |
| `sin-tag` | Pasaste sin TAG | Patente | Pendiente | Pendiente |
| `ruta-del-maipo` | Ruta del Maipo | RUT del titular | Pendiente | Pendiente |
| `rutapass` | RutaPass | RUT del titular | Pendiente | Pendiente |
| `tag-total-unired` | TAG Total (Unired) | RUT del titular | Pendiente | Pendiente |
| `vespucio-norte` | Vespucio Norte | RUT del titular | Pendiente | Pendiente |
| `vespucio-oriente-avo` | Vespucio Oriente (AVO) | RUT del titular | Pendiente | Pendiente |
| `vespucio-sur` | Vespucio Sur | RUT del titular | Pendiente | Pendiente |

### Celular (6)

| ID en Convive | Opción | Identificador actual | Manteca | Evidencia alternativa |
|---|---|---|---|---|
| `claro-movil` | Claro Móvil | RUT del titular | Pendiente | Pendiente |
| `entel-mobile` | Entel Móvil | RUT del titular | Pendiente | Pendiente |
| `movistar-mobile` | Movistar Móvil | RUT o código de cliente | Pendiente | Pendiente |
| `virgin-mobile` | Virgin Mobile | Número de celular | Pendiente | Pendiente |
| `vtr-movil` | VTR Móvil | RUT del titular | Pendiente | Pendiente |
| `wom-mobile` | WOM Móvil | RUT del titular | Pendiente | Pendiente |

## Referencias de integración

- Catálogo por país y tipos de cuentas. [Cobertura de Manteca](https://developers.manteca.dev/docs/bill-payments-coverage)
- Descubrimiento de empresas y consulta de cuentas pendientes. [API de Manteca](https://developers.manteca.dev/docs/bill-payments-overview)
- Consulta de monto y vencimiento por empresa e identificador. [Khipu vía Servipag](https://docs.khipu.com/es/apis/v1/com/services/servipag.com/openapi/other/consultdebt)
