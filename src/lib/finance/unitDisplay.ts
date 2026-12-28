export function displayUnitNumber(number: string, tower: string) {
    const prefix = tower.trim();
    if (!prefix || prefix === 'A' || number.trim().toUpperCase().startsWith(prefix.toUpperCase() + '-')) return number;
    return prefix + '-' + number;
}
