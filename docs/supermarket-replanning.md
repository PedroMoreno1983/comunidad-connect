# Verificar y recalcular una compra

El comparador personal de Convive permite estimar una compra de hasta dos pedidos. Después de comparar, **Verificar y recalcular** vuelve a pedir la misma lista a la API de comparación de catálogo. No necesita un modelo de lenguaje.

- Mientras consulta, oculta el plan anterior y los controles para usar esa comparación.
- Si obtiene datos de la misma lista, reemplaza la comparación y vuelve a calcular con el presupuesto y los despachos que ingresó la persona. Un cambio de precio, mínimo o disponibilidad informada puede cambiar la tienda, el total o el número de pedidos.
- Una tienda que perdió su cotización no vuelve a entrar como si enviara gratis. Si no hay plan completo y factible, se retira el anterior. Si la consulta falla, no se rescata un plan viejo como si estuviera vigente.
- Editar la lista cancela la revisión anterior. No se cambian carritos de terceros, no se envían pedidos y no se pagan compras.

## Evidencia reproducible

```sh
npx vitest run tests/unit/supermarket-basket-decision.test.ts tests/unit/supermarket-basket-optimizer.test.ts
```

| Cambio controlado | Resultado esperado |
|---|---|
| Sube el precio en la segunda tienda | Se vuelve a una tienda cuando cuesta menos que repartir. |
| Desaparece el equivalente de un producto | No se presenta una canasta parcial como plan completo. |
| El sustituto supera el presupuesto | Se retira el plan; no se modifica el límite. |
| Cambia el despacho ingresado | El costo de entrega puede cambiar la decisión. |
| Desaparece una tienda con despacho explícito | No se inventa el despacho de otra tienda. |
| Todo queda igual | Se informa que el plan no cambió con los datos consultados. |

Esto revalida contra la **comparación de catálogo** (que puede usar datos persistidos), no reserva stock ni certifica el precio, disponibilidad o despacho al pagar. El despacho es manual y no se consulta a una dirección. No es todavía el motor experimental multidominio ni una medición de ahorro del mercado.
