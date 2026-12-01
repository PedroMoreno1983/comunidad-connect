# Integración de tapi en Cuentas

Propuesta del 1 de diciembre de 2026. Objetivo: que Cuentas muestre la deuda real de cada cuenta (luz, agua, gas, internet, celular, autopistas), avise sola cuando llega una boleta nueva y permita pagar sin salir de Convive.

La fuente técnica es la documentación oficial de tapi (`@tapi.la/skills` 1.1.0, instalada como skill `tapi` en `.claude/skills/tapi/`). La revisión legal se hizo con Norma.

## Qué cambia para la persona

| Hoy | Con tapi |
|---|---|
| Sube el PDF o la foto de la boleta para saber cuánto debe | Toca «Consultar deuda» y ve el monto y el vencimiento reales, al momento |
| Calcula el vencimiento con el día habitual | Recibe el aviso cuando la empresa emite la boleta (`NEW_BILL`) y antes de que venza (`EXPIRATION`) |
| Paga en el portal de cada empresa, copiando su número | Paga en Convive con tarjeta o transferencia y recibe el comprobante de la empresa |
| Marca «Ya pagué» a mano | El pago queda registrado solo, con comprobante |

Lo actual sigue como respaldo: el portal de la empresa (ahora en el navegador integrado de la app), el PDF y el reenvío por correo, para las empresas que tapi no cubra.

## Cómo funciona tapi

Tapi se conecta con cada empresa. Convive le pregunta cuánto debe un cliente y le ordena pagar. **Tapi paga a la empresa desde una billetera prefondeada de Convive** (base: «Fondeo de Wallet»). Por eso Convive tiene que cobrarle antes a la persona con su propio medio de pago.

```
Persona ──(tarjeta/transferencia)──▶ Medio de pago de Convive ──▶ Cuenta de Convive
                                                                        │ (fondeo periódico)
                                                                        ▼
Convive ──POST /debts──▶ tapi ◀──── billetera prefondeada ── tapi paga a la empresa
Convive ──POST /payment─▶ tapi ──webhook confirmPayment──▶ Convive
```

Piezas de tapi que se usan:

| Módulo | Para qué | Endpoints |
|---|---|---|
| Auth | Token de ~4,3 h, uno por servidor, con reintento ante 401 (nunca en un pago) | `POST /login` |
| Companies | Catálogo de empresas de Chile con su modalidad e identificador | `GET /services` (caché de 1 h) |
| Servicios | Consultar la deuda y pagarla | `POST /debts`, `POST /payment`, `GET /operation/{id}`, webhook `confirmPayment` |
| Agenda | Adherir una cuenta para recibir avisos de boleta nueva y de vencimiento | `POST /adhesions/register`, `PATCH /adhesions`, webhook de recordatorios, `GET /notifications/{externalClientId}` |
| Débito automático | Fase final y opcional: pagar solo al llegar la boleta | `PATCH /automatic-debit`, webhook `debit-incoming`, `POST /automatic-debit/confirm` |

## Riesgo legal y decisión previa

**Hay que resolverlo antes de cobrar un peso.** Según Norma:

- **Ley 21.521 (Fintec), art. 20.** Quien instruye pagos a nombre de un cliente con cargo a su cuenta es *proveedor de servicios de iniciación de pagos*: debe inscribirse en un registro de la CMF. No puede mantener los dineros del cliente, salvo de forma transitoria y cumpliendo normas del Banco Central sobre solvencia y liquidez. En ese caso, el plazo máximo para pagar al tercero es de **72 horas**.
- **RAN 8-41 de la CMF y Compendio de Normas Financieras del Banco Central, capítulo III.J.** Una cuenta con saldo de la persona para pagar después es una tarjeta de pago con provisión de fondos, una actividad regulada.

Los clientes de tapi en Chile que son públicos (Tenpo, Prex) son emisores regulados. Convive no lo es. Hay tres caminos:

1. **Convive como comercio, sin saldo** (modelo Neat). La persona paga a Convive con tarjeta o transferencia por el servicio de pagar su cuenta, y Convive paga en el mismo momento por tapi. No se guarda saldo ni se retiene dinero. Es el modelo más simple, pero **requiere un informe legal** que confirme que no es iniciación de pagos ni provisión de fondos, y cómo se emite el documento tributario por la comisión (mandato).
2. **Convive con socio regulado.** El cobro lo hace un proveedor regulado (por ejemplo Khipu, Fintoc o el mismo socio de tapi) y Convive solo orquesta. Es más lento de armar, pero con menos riesgo.
3. **Primero solo consulta y avisos** (fases 1 y 2, sin cobrar). No mueve dinero y, por lo tanto, no tiene este riesgo. Entrega casi todo el valor visible: deuda real, avisos y pago en el portal.

**Recomendación:** avanzar con las fases 1 y 2 de inmediato, si tapi vende consulta y agenda sin pagos (preguntarlo: Manteca no lo hace). En paralelo, pedir el informe legal del modelo 1 antes de la fase 3.

## Fases

### Fase 0: comercial y técnica, con tapi

Preguntas para tapi:

1. Cobertura en Chile: cruzar `GET /services` con las 56 empresas de Convive (`docs/cobertura-consulta-cuentas.md`). Interesa la modalidad `input` (número de cliente) y si es `isSchedulable`.
2. ¿Venden consulta de deuda y agenda sin pagos? ¿A qué precio?
3. Precio por pago, mínimo mensual, costo de activación y cómo se fondea la billetera en CLP (transferencia, plazos).
4. Plazo de acreditación en la empresa una vez confirmado el pago (importa para no generar recargo por mora).
5. ¿Cómo operan sus clientes chilenos no regulados? ¿Exigen algún registro?
6. Credenciales de sandbox, set de datos de prueba y fecha de homologación.
7. Seguridad del webhook: API key en encabezado o cifrado con clave pública.

### Fase 1: deuda real (sin mover dinero)

- **Mapeo de empresas:** tabla `tapi_company_map` (empresa de Convive → `companyCode`, `modalityId`, `identifierName`, `isSchedulable`, `minLength`/`maxLength`, `checked_at`). Se llena con un script que cruza el catálogo de tapi por nombre y se revisa a mano. Las empresas sin mapeo siguen como hoy.
- **Botón «Consultar deuda»** en cada tarjeta: `POST /api/resident/utility-accounts/debt` → `POST /debts`.
  - `externalClientId` = seudónimo estable del usuario (HMAC del `user_id`, nunca el RUT ni el correo).
  - `externalRequestId` = UUID v4.
- **Lo que se muestra:**
  - Cada deuda, porque puede haber más de una.
  - `CLOSED`: monto fijo. `OPEN`: rango `[minAmount, maxAmount]`, nunca «$0».
  - `expired: true` aparece como vencida y no se puede pagar.
  - `debts: []` o `SDE04342` significa «Estás al día».
- **Guardado:** el monto y el vencimiento se guardan en `bill_due_date`/`bill_amount` con origen `tapi`, así siguen funcionando el ciclo, el resumen y los avisos. Nunca se guarda el `debtId`, que es efímero.
- **Errores tapi → mensaje:**
  - `SDE04343`: el número no corresponde a la empresa.
  - `SDE05070` o `XCX05060`: la empresa no responde; intenta más tarde.
- **CoCo:** `check_utility_debt` (lectura): «¿cuánto debo de luz?».

### Fase 2: avisos automáticos (agenda)

- Al guardar una cuenta con modalidad `isSchedulable`, se ofrece «Avisarme cuando llegue la boleta» → `POST /adhesions/register` (alias = nombre de la cuenta).
- Webhook `POST /api/integrations/tapi/webhook` (tipo recordatorio): actualiza la boleta de la cuenta y crea el aviso (en la app o por correo, igual que hoy). Responde 200 de inmediato y procesa después. Es idempotente por `notificationId`.
- Al quitar la cuenta o apagar los avisos → `PATCH /adhesions` con `isAdhered: false`.
- En sandbox las notificaciones no salen solas; se prueban con `POST /agenda/adhesions/reprocess` (Tools).

### Fase 3: pagar en Convive (después del informe legal)

1. La persona elige una deuda y ve el total: boleta más la comisión de Convive, si la hay, mostrada antes de pagar.
2. Convive crea `utility_payments` (id = `externalPaymentId`, estado `pending_charge`) y cobra con su medio de pago.
3. Con el cobro aprobado: `POST /debts` de nuevo (`debtId` fresco), se valida que el monto siga igual y se hace `POST /payment` una sola vez. El estado pasa a `processing`.
4. Pantalla «Procesando» por 15 s, esperando el webhook `confirmPayment`. Si no llega, muestra «Pago en proceso» y avisa por notificación o correo al confirmarse.
5. **Respaldo:** cron cada 5 minutos con `GET /operation/{id}` para los pagos en `processing` (backoff 30 s → 5 min, tope de 30 min y alerta a operaciones).
6. **Confirmado:** se marca pagada la cuenta, se guarda el comprobante (`additionalData.ticket`, en fuente monoespaciada) y se agrega al historial.
7. **Fallido:** se devuelve el cobro por el medio de pago. Tapi no revierte pagos.
8. **Timeout en `POST /payment`:** nunca se reintenta. Se consulta `GET /operation/{externalPaymentId}?type=external-payment-id`; si responde 404, recién entonces se puede reintentar.

Controles:
- Idempotencia propia, con un `externalPaymentId` por intento y el botón deshabilitado tras el primer clic.
- Saldo de la billetera vigilado (`POST /wallet/balance` y alerta de saldo bajo).
- Conciliación diaria por SFTP contra `utility_payments`.

**CoCo:** `pay_utility_bill` es una acción que escribe: requiere confirmación y riesgo `write_high`. Devuelve el enlace de pago y nunca cobra por su cuenta.

### Fase 4: débito automático (opcional)

Requiere tarjeta guardada (tokenizada en el medio de pago, por ejemplo Oneclick) y un límite por boleta definido por la persona.

## Datos y privacidad

- **Tablas nuevas:**
  - `tapi_company_map` (pública para lectura).
  - `utility_payments` (privada: solo su dueño, como `resident_utility_accounts`).
  - `tapi_webhook_events` (idempotencia y auditoría; solo el servidor).
- Tapi recibe el número de cliente y un seudónimo del usuario, nada más.
- **Variables de entorno:** `TAPI_ENV`, `TAPI_CLIENT_USERNAME`, `TAPI_PASSWORD`, `TAPI_LOGIN_API_KEY`, `TAPI_COMPANIES_API_KEY`, `TAPI_SERVICES_API_KEY`, `TAPI_AGENDA_API_KEY`, `TAPI_WEBHOOK_SECRET`.
- Código en `src/lib/tapi/` (cliente con caché de token e interceptor de 401) y Service `UtilityPaymentsService`. En `agentCoverage.ts` y `cocoRisk.ts` se declaran las acciones nuevas.

## Orden sugerido

1. Enviar a tapi las preguntas de la fase 0 y, en paralelo, pedir el informe legal (Ley Fintec y tributario).
2. Con credenciales de sandbox: fase 1 completa y homologación de la consulta.
3. Fase 2 (avisos).
4. Fase 3 solo con informe legal favorable, o con un socio regulado para el cobro.
