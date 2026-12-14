import { describe, expect, it } from 'vitest';
import { isAllowedPaymentReturnUrl, paymentReturnOrigins } from '@/lib/payments/returnOrigins';

const PROD = { NODE_ENV: 'production' };

describe('orígenes de retorno del pago', () => {
    it('en producción no acepta localhost en ningún puerto', () => {
        for (const port of [3000, 3001, 3002, 3011, 3018, 8080]) {
            expect(isAllowedPaymentReturnUrl(`http://localhost:${port}/expenses`, PROD)).toBe(false);
        }
        expect(isAllowedPaymentReturnUrl('http://127.0.0.1:3000/expenses', PROD)).toBe(false);
        expect(paymentReturnOrigins(PROD).some(origin => origin.includes('localhost'))).toBe(false);
    });

    it('en producción acepta el sitio público, con y sin www', () => {
        expect(isAllowedPaymentReturnUrl('https://conviveconnect.com/expenses', PROD)).toBe(true);
        expect(isAllowedPaymentReturnUrl('https://www.conviveconnect.com/expenses', PROD)).toBe(true);
    });

    it('rechaza otros dominios, http y credenciales en la URL', () => {
        expect(isAllowedPaymentReturnUrl('https://conviveconnect.com.evil.example/x', PROD)).toBe(false);
        expect(isAllowedPaymentReturnUrl('http://conviveconnect.com/expenses', PROD)).toBe(false);
        expect(isAllowedPaymentReturnUrl('https://user:pass@conviveconnect.com/', PROD)).toBe(false);
        expect(isAllowedPaymentReturnUrl('javascript:alert(1)', PROD)).toBe(false);
        expect(isAllowedPaymentReturnUrl('no es url', PROD)).toBe(false);
    });

    it('suma orígenes https de PAYMENT_RETURN_ORIGINS e ignora los http', () => {
        const env = { ...PROD, PAYMENT_RETURN_ORIGINS: 'https://staging.conviveconnect.com, http://inseguro.example, mal' };
        expect(isAllowedPaymentReturnUrl('https://staging.conviveconnect.com/expenses', env)).toBe(true);
        expect(isAllowedPaymentReturnUrl('http://inseguro.example/expenses', env)).toBe(false);
    });

    it('fuera de producción acepta localhost en cualquier puerto', () => {
        const dev = { NODE_ENV: 'development' };
        expect(isAllowedPaymentReturnUrl('http://localhost:3018/expenses', dev)).toBe(true);
        expect(isAllowedPaymentReturnUrl('http://localhost:4321/expenses', dev)).toBe(true);
        expect(isAllowedPaymentReturnUrl('http://evil.example/expenses', dev)).toBe(false);
    });
});
