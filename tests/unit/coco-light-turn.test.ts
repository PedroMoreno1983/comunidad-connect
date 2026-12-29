/**
 * 19-11-2026: saludos y preguntas de "dónde está / cómo hago" van a Haiku 5.5;
 * lo que escribe datos, lee adjuntos o retoma una acción pendiente sigue en Sonnet.
 */
import { describe, expect, it } from 'vitest';
import { debtReadTool, isLightTurn } from '@/lib/coco/lightTurn';

const turn = (message: string, extra: Partial<Parameters<typeof isLightTurn>[0]> = {}) =>
    isLightTurn({ message, resuming: false, attachments: 0, requiredTool: null, ...extra });

describe('turno liviano de CoCo', () => {
    it('saludos y preguntas de orientación', () => {
        expect(turn('hola coco buen dia!')).toBe(true);
        expect(turn('Gracias')).toBe(true);
        expect(turn('¿dónde veo mis gastos comunes?')).toBe(true);
        expect(turn('cómo hago una reserva del quincho')).toBe(false); // "reserva" pide acción
        expect(turn('qué puedo hacer aquí')).toBe(true);
        // 21-11-2026: preguntas de cuenta que solo leen.
        expect(turn('¿cuánto debo de gastos comunes y cuándo vence?')).toBe(true);
        expect(turn('estoy al día?')).toBe(true);
        expect(turn('registra el pago de 60.000 de la unidad 101')).toBe(false);
    });

    it('lo que cambia datos o necesita más contexto va al modelo grande', () => {
        expect(turn('sitio 20 Jose ignacio valenzuela')).toBe(false);
        expect(turn('hola, compara mi lista: arroz, leche y pan')).toBe(false);
        expect(turn('crea un aviso para mañana')).toBe(false);
        expect(turn('hola', { resuming: true })).toBe(false);
        expect(turn('hola', { attachments: 1 })).toBe(false);
        expect(turn('hola', { requiredTool: 'set_unit_owner' })).toBe(false);
        expect(turn(`hola ${'x'.repeat(200)}`)).toBe(false);
    });
});

describe('una pregunta de deuda siempre se consulta', () => {
    const admin = { role: 'admin', unit_id: null };
    const resident = { role: 'resident', unit_id: 'u1' };
    it('elige la consulta según quién pregunta', () => {
        for (const message of ['Cuánto debo de gastos comunes?', '¿cuánto se debe de gastos comunes?', '¿Cuánto deben gastos comunes?', 'cuánto nos deben', 'cuánta deuda hay', 'estoy al día?']) {
            expect(debtReadTool(message, admin), message).toBe('get_defaulters_list');
        }
        expect(debtReadTool('Transcripción del audio:\n¿Cuánto deben gastos comunes?', admin)).toBe('get_defaulters_list');
        expect(debtReadTool('cuánto debo?', resident)).toBe('get_payment_status');
        expect(debtReadTool('cuánto debo?', { role: 'admin', unit_id: 'u1' })).toBe('get_payment_status');
        expect(debtReadTool('cuánto se debe?', { role: 'admin', unit_id: 'u1' })).toBe('get_defaulters_list');
        expect(debtReadTool('cuánto debo?', { role: 'resident', unit_id: null })).toBeUndefined();
    });
    it('no se mete en otras preguntas', () => {
        for (const message of ['cuánto debo de luz?', '¿cuánto debe la unidad 101?', 'cuánto debo esperar', 'qué debo hacer', '¿dónde veo mis gastos comunes?', 'registra que me deben 5000', 'hola']) {
            expect(debtReadTool(message, admin), message).toBeUndefined();
        }
    });
});
