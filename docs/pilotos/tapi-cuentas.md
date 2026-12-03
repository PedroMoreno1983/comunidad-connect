# Piloto de Cuentas con Tapi (Chile)

Estado: **preparación local**. Sin acceso de homologación confirmado, sin pagos y sin
cambios en la pantalla de Cuentas. El portal actual y el registro manual siguen
funcionando como antes. Una referencia manual no confirma el pago.

## 1. Validar el acceso y una sola empresa

- Solicitar acceso de **homologación para Chile** por el canal comercial ya abierto.
  Confirmar las claves específicas de cada servicio, una empresa de prueba y el
  identificador sintético que Tapi asigne. Enel es solo el primer término de búsqueda,
  no una empresa habilitada confirmada. No usar una boleta real.
- Fuentes: [login](https://www.tapila.dev/api-reference/login), [catálogo](https://www.tapila.dev/api-reference/companies)
  y [consulta de estado](https://www.tapila.dev/api-reference/status).
- Con secretos en el entorno local privado (nunca en Git, capturas o chat), definir
  `TAPI_HOMO_CLIENT_USERNAME`, `TAPI_HOMO_PASSWORD`, `TAPI_HOMO_LOGIN_API_KEY` y
  `TAPI_HOMO_COMPANIES_API_KEY`, y ejecutar:
  `node scripts/tapi-homologacion.mjs Enel`.
  Si Tapi proporciona una **operación de prueba ya existente**, definir también
  `TAPI_HOMO_SERVICES_API_KEY` y pasar el identificador externo como segundo argumento.
  El script solo autentica y consulta catálogo/estado a dominios fijos de homologación,
  no recibe números de cliente, ni consulta deudas ni inicia pagos. Coincidencias,
  formato real y disponibilidad todavía se deben verificar contra Tapi en homologación.
- Prueba local sin red: `node --test scripts/tapi-homologacion.test.mjs`.

## 2. Antes de iniciar una operación

1. Confirmar modalidad, campos y reglas con la empresa elegida. Precargar solo el
   identificador guardado con autorización y sin publicarlo en URL/subregistros.
   Consultar con una cuenta ficticia; verificar moneda CLP, monto e identidad de la boleta.
2. Tapi documenta [procesamiento por API](https://www.tapila.dev/api-reference/process-payment);
   eso no prueba que exista un checkout alojado ni autorización del pagador cubierta
   por Tapi. Validar mecanismo de consentimiento, cobro y liquidación antes de
   activar el piloto, además de comisiones y si aplica a Convive como SaaS.
3. Crear un identificador externo único y persistir el intento antes de transmitirlo,
   serializando intentos para la misma deuda. La equivalencia entre identificadores
   de reintento y garantías de idempotencia se valida con Tapi; no reenviar un POST
   tras timeout. Consultar el estado por el mismo identificador. Un resultado no
   encontrado o ambiguo no habilita por sí solo un segundo intento.

## 3. Criterios de aceptación del piloto

- Mostrar el saldo de una cuenta de prueba sin volver a pedir su identificador;
  confirmar datos y costo antes de cualquier operación.
- Simular doble clic, timeout, pendiente, éxito y rechazo. No afirmar pago ni
  emitir comprobante de proveedor con estado pendiente o datos incongruentes.
- Obtener la [confirmación de Tapi](https://www.tapila.dev/api-reference/confirm-payment)
  solo con autenticación y verificación acordadas para Chile, incluyendo monto,
  empresa y operación. Un evento repetido o tardío no duplica ni revierte un pago
  confirmado; conciliar por consulta si hay discrepancia. El comprobante oficial
  requiere campos verificados de `additionalData`.
- Lanzar únicamente tras pruebas reales en homologación y aprobación comercial.
  El flujo manual actual permanece disponible si Tapi no responde.
