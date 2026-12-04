import { HEALTH_VERIFIED_CLINICS, healthClinicLabel, readHealthClinicSelection } from "@/lib/health/clinicCoverage";
import type { HealthClinicSelection, HealthComparisonGoal, HealthComparisonGoalResult } from "@/lib/types/health";

const goals = [
    { value: "balanced", label: "Ver un resumen", note: "Precio y cobertura en un vistazo." },
    { value: "save", label: "Pagar menos", note: "Compara el monto mensual antes de copagos." },
    { value: "clinic", label: "Mantener mi clínica", note: "Solo planes con ficha para esa sede." },
    { value: "coverage", label: "Mejorar cobertura", note: "Busca porcentajes publicados más altos." },
] as const;

export function HealthGoalPicker({ goal, onGoal, clinic, onClinic, manual }: {
    manual?: boolean;
    goal: HealthComparisonGoal; onGoal: (goal: HealthComparisonGoal) => void;
    clinic: HealthClinicSelection; onClinic: (clinic: HealthClinicSelection) => void;
}) {
    return (
        <fieldset id="prioridad-salud" className="scroll-mt-6 space-y-3">
            <legend className="font-semibold cc-text-primary">¿Qué quieres mejorar?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
                {goals.map(item => (
                    <label key={item.value} className="flex min-h-12 cursor-pointer items-start gap-2 rounded-lg border p-3"
                        style={{ borderColor: item.value === goal ? "var(--cc-brand-500)" : "var(--cc-line)" }}>
                        <input type="radio" name="health-comparison-goal" disabled={manual && item.value === "coverage"} checked={item.value === goal} onChange={() => onGoal(item.value)} className="mt-1" />
                        <span><strong className="block text-sm">{item.label}</strong><span className="text-xs cc-text-secondary">{manual && item.value === "coverage" ? "Para filtrar por mejora, necesitamos identificar tu plan en el catálogo." : item.note}</span></span>
                    </label>
                ))}
            </div>
            {goal === "clinic" && <label className="block max-w-md space-y-1 text-sm">
                <span>Clínica o sede que quieres mantener</span>
                <select value={clinic} onChange={event => onClinic(readHealthClinicSelection(event.target.value))}
                    className="block min-h-11 w-full rounded-lg border px-3"
                    style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                    <option value="">Elige una sede con ficha revisada</option>
                    {HEALTH_VERIFIED_CLINICS.map(site => <option key={site.id} value={site.id}>{site.label}</option>)}
                    <option value="other">Mi sede no aparece</option>
                </select>
                {clinic === "other" && <span className="block text-xs cc-text-secondary">Aún no tenemos fichas revisadas para esa sede. Puedes buscar por precio o por cobertura publicada.</span>}
            </label>}
        </fieldset>
    );
}

export function healthGoalResultCopy(result: HealthComparisonGoalResult): { heading: string; description: string } {
    if (result.goal === "clinic") {
        const label = result.clinicId ? healthClinicLabel(result.clinicId) : undefined;
        return {
            heading: result.total === 0 ? "No encontramos una alternativa verificada en esa sede" : result.total === 1
                ? "Una alternativa con ficha de esa sede" : `${result.total.toLocaleString("es-CL")} alternativas con ficha de esa sede`,
            description: `${label ?? "La sede elegida"}. ${result.total ? "Verifica qué prestaciones están documentadas: una ficha puede confirmar solo hospitalización." : "La falta de ficha no significa que ningún plan cubra ahí."}`,
        };
    }
    if (result.goal === "coverage") {
        if (result.status === "no_coverage_baseline") return {
            heading: "Nos falta una base para comprobar una mejora",
            description: "Necesitamos identificar tu plan de isapre y tener ambos porcentajes publicados. Fonasa no se compara por esos porcentajes.",
        };
        return {
            heading: result.total === 0 ? "No encontramos porcentajes publicados más altos sin una baja en el otro"
                : "Alternativas con porcentajes publicados más altos",
            description: "Misma modalidad y corte de datos. Sube al menos uno de los dos porcentajes publicados sin bajar el otro; esto no confirma una mejor red, topes ni copagos.",
        };
    }
    if (result.status === "no_price_baseline") return {
        heading: "Las alternativas de menor precio estimado",
        description: "Sin el monto mensual de tu cobertura actual no podemos calcular una diferencia frente a lo que pagas.",
    };
    return {
        heading: result.total === 0 ? "No encontramos alternativas de menor precio mensual"
            : "Alternativas con menor valor mensual",
        description: "Comparamos con tu monto actual, antes de copagos. Un plan más barato no garantiza la misma cobertura ni un ahorro equivalente en tu liquidación.",
    };
}
