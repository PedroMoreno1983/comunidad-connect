/**
 * Aviso de lista cortada (01-01-2027). Varias consultas traían solo las primeras
 * filas sin decirlo, y CoCo presentaba ese pedazo como si fuera todo.
 */
export function partialListNote(shown: number, total: number | null | undefined): string | undefined {
    return typeof total === 'number' && total > shown
        ? `Lista parcial: se muestran ${shown} de ${total}. Dilo, y no presentes ${shown} como el total.`
        : undefined;
}
