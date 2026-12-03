# Contratación de Técnicos con cuenta personal

Una persona sin condominio puede solicitar cotizaciones a los técnicos de la Red Convive que aparezcan como **Reciben cotizaciones**. En **Mis solicitudes personales** revisa precio, alcance, fecha y hora, y confirma si quiere contratar. El pago y la dirección exacta se coordinan con el técnico, fuera del flujo.

Para aparecer disponible el técnico externo debe:

1. Pertenecer a la Red Convive, no a una comunidad particular.
2. Tener el perfil verificado por Convive y un enlace privado de proveedor vigente.
3. Abrir su portal privado y activar **Acepto recibir solicitudes personales**. No se habilita automáticamente ningún perfil.

En el mismo portal recibe las solicitudes, cotiza o declina y revisa si alguien aceptó su cotización. Solo un técnico contratado puede ver el teléfono que la persona autorizó compartir. Sin técnicos habilitados el directorio permanece disponible, pero no presenta perfiles sin habilitación como contratables.

## Verificación sin datos reales

`npx vitest run tests/unit/personal-technician-jobs.test.ts tests/unit/personal-provider-directory.test.ts tests/unit/role-access.test.ts`

La suite usa las rutas reales, las tablas de la migración sobre Postgres local en memoria y actores ficticios. Comprueba alcance del portal, propiedad de la solicitud, consentimiento, cotización, confirmación y que la API directa de datos no otorga acceso a las tablas privadas.
