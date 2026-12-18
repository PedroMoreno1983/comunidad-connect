# Carga de carros de supermercado

Convive ofrece Jumbo, Santa Isabel, Líder, Unimarc, Tottus y aCuenta. Armar
una lista, obtener un precio estimado y cargar el carro oficial son pasos
distintos. La compra, el despacho, las credenciales y el pago siguen en la tienda.

| Tienda | Ruta para cargar | Qué se puede verificar |
| --- | --- | --- |
| Jumbo, Santa Isabel | Enlace público precargado de Cencosud, en el navegador del usuario | SKU, vendedor compatible y cantidad en catálogo antes de abrir; después sólo el usuario puede ver su carro de la tienda |
| Unimarc | Fichas públicas en el visor | SKU y cantidad con el orderForm público de VTEX, o renglones visibles del carro |
| Líder | Fichas públicas en el visor | Producto y cantidad por enlaces accesibles del carro. Puede requerir una intervención humana |
| Tottus | Fichas públicas en el visor, cuando el worker anuncia `tottus-assisted-cart-v1` | Producto/variante y cantidad en el carro visible, si la tienda los muestra |
| aCuenta | Fichas públicas en el visor | Renglones verificables cuando la tienda los muestra. Puede requerir escoger despacho, retiro o ubicación |

No contamos el cambio de un contador o la apertura de una pestaña como
prueba de que los productos llegaron al carro. Si falta cantidad o si no
podemos leer los renglones exactos, el estado es «Revisión pendiente». La
persona puede abrir los enlaces de su lista y agregar cada producto en su
navegador si el visor no puede terminar.

## Límites y seguridad

- Tres navegadores aislados en total; hasta dos carros abiertos por usuario.
  Abrir otro no cierra uno anterior sin avisar. Cierra el visor que ya no uses.
- Seis aperturas por usuario y hora; máximo 200 líneas.
- El worker valida el JWT con Supabase. Solo se aceptan URLs HTTPS de dominios
  oficiales y se requiere una ficha de producto antes de intentar agregar.
- Acceso por enlace de sesión temporal intercambiado por una cookie `HttpOnly`,
  `Secure` y `SameSite=Lax`. NoVNC y WebDriver no publican puertos.
- El visor corre con Chromium oficial, no cambia la identidad del navegador
  ni intenta saltarse protecciones. Si una tienda pide una acción humana
  (verificación, sesión o entrega), pausa. El usuario decide si puede
  completarla en la tienda; si no, se mantiene la opción de los enlaces.
- El worker no coloca pedidos, no completa pagos ni rellena o registra
  contraseñas, teclas o datos bancarios.

## Despliegue sin alterar configuración

Para Líder, la misma cuenta, comunidad y canasta recuperan el visor vigente
incluso después del primer minuto. El visor conserva su posición mientras el
proceso esté activo. Al cerrar o vencer la sesión se pierde el navegador.
Se solicita una sola verificación humana por sesión. Si persiste, el proceso
se detiene y el usuario puede terminar con la lista manual de Convive.

La función `lider-continuity-v1` incluye `GET /v1/lider/metrics` con JWT
de administrador y comunidad obtenida del perfil. Los contadores viven en
memoria desde el último arranque. Una reapertura cuenta una solicitud que
recupera la sesión, sin implicar que la compra se haya completado.

El código web sale por Vercel; el visor se despliega aparte en
`/opt/convive-cart-worker`. Antes de reiniciar, confirmar que `active` sea
cero; de lo contrario esperar a que las personas cierren sus carros. No
copiar, reemplazar ni mostrar `.env`.

1. Preparar una copia autenticada del commit publicado en otro directorio;
   ejecutar `npm test --prefix services/supermarket-cart-worker`.
2. Guardar una copia de los archivos de código y configuración vigentes
   (sin capturar ni publicar variables protegidas). Copiar `src/`,
   `package*.json`, `Dockerfile` y `compose.yaml` de ese commit al directorio
   del servicio.
3. Arrancar los contenedores con la configuración ya presente:

   ```bash
   cd /opt/convive-cart-worker
   docker compose config --quiet
   docker compose up -d --build --remove-orphans
   docker compose ps
   curl -fsS http://127.0.0.1:4387/health
   ```

4. Verificar también `https://cart.conviveconnect.com/health`: debe mostrar
   `features: ["tottus-assisted-cart-v1"]` antes de que Vercel use el visor
   para Tottus. Si la API de salud no lo anuncia, el sitio ofrece la lista
   de fichas y no envía una carga al worker antiguo.
5. Probar con una cuenta QA, una ficha exacta y sin comprar. Abrir cada
   tienda, comprobar cantidades directamente en el carro (no el contador),
   cerrar el visor antes de pasar a la siguiente. Si aparece una verificación
   humana, documentar el estado; no cambiar IP, navegador o huella para
   intentar evadirla.

Un resultado del comparador no es una orden de compra. Los precios pueden
cambiar por ubicación y por promociones, y la tienda puede exigir un monto
mínimo. No comparar un total publicado por la tienda con otro estimado
como si ambos provinieran del mismo tipo de verificación.
