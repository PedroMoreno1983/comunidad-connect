/**
 * Precios de Convive Connect, netos (+ IVA) por comunidad al mes.
 * Lista aprobada el 22-12-2026: docs/ventas/propuesta-precios.md.
 */
const PLANS = [
  { name: "Esencial", unit: 690, min: 39000, max: 69900 },
  { name: "Comunidad (con CoCo)", unit: 1090, min: 69000, max: 105000 },
];
/** Sobre esta cantidad los topes no valen y el equipo cotiza. */
const MAX_UNITS = 300;

const clp = (value: number) =>
  "$" + String(value).replace(/\B(?=(\d{3})+$)/g, ".");

/** Lo que paga al mes una comunidad. Sin unidades válidas, solo la lista. */
export function convivePrices(units: unknown) {
  const known =
    typeof units === "number" && Number.isInteger(units) && units > 0;
  if (known && units > MAX_UNITS)
    return {
      cotizar: `Sobre ${MAX_UNITS} unidades el equipo cotiza el valor.`,
    };
  return {
    nota: `Valores netos, + IVA, por comunidad al mes. Valen hasta ${MAX_UNITS} unidades.`,
    planes: PLANS.map((plan) => ({
      plan: plan.name,
      porUnidad: clp(plan.unit),
      minimo: clp(plan.min),
      tope: clp(plan.max),
      ...(known && {
        totalMensual: clp(
          Math.min(plan.max, Math.max(plan.min, plan.unit * units)),
        ),
      }),
    })),
  };
}
