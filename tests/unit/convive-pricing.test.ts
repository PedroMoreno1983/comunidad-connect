import { expect, it } from "vitest";
import { convivePrices } from "@/lib/convivePricing";

const totals = (units: unknown) =>
  convivePrices(units).planes?.map((plan) => plan.totalMensual);

it("calcula igual que la tabla de la lista de precios", () => {
  expect(totals(30)).toEqual(["$39.000", "$69.000"]);
  expect(totals(80)).toEqual(["$55.200", "$87.200"]);
  expect(totals(100)).toEqual(["$69.000", "$105.000"]);
  expect(totals(300)).toEqual(["$69.900", "$105.000"]);
});
it("no calcula sobre 300 unidades ni con datos inválidos", () => {
  expect(convivePrices(301)).toEqual({
    cotizar: expect.stringContaining("cotiza"),
  });
  for (const units of [undefined, 0, -5, 1.5, "80"]) {
    expect(totals(units)).toEqual([undefined, undefined]);
    expect(convivePrices(units).planes?.[0].porUnidad).toBe("$690");
  }
});
