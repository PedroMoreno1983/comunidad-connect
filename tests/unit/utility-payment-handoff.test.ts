import { describe, expect, it } from 'vitest';
import { findUtilityProvider, portalPaymentIdentifier } from '@/lib/utilities/providers';

describe('entrega del dato de pago al usuario', () => {
    it.each(['essbio', 'esval'])('formatea el número de %s sin perder ceros iniciales', provider => {
        expect(portalPaymentIdentifier(provider, '00123456-K')).toBe('00123456');
        expect(portalPaymentIdentifier(provider, '00123456-7')).toBe('00123456');
    });

    it('no trunca números que no tienen un verificador explícito', () => {
        expect(portalPaymentIdentifier('essbio', '00123456')).toBe('00123456');
        expect(portalPaymentIdentifier('esval', '00123456-77')).toBe('00123456-77');
    });

    it('conserva otros identificadores y no los incorpora en enlaces', () => {
        expect(portalPaymentIdentifier('enel', '00123456-7')).toBe('00123456-7');
        expect(portalPaymentIdentifier('vtr-internet', '12345678-K')).toBe('12345678-K');
        expect(portalPaymentIdentifier('sin-tag', 'ABCD12')).toBe('ABCD12');
        expect(findUtilityProvider('enel')?.payUrl).not.toContain('00123456');
    });
});
