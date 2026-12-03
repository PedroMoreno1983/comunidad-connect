import { describe, expect, it } from 'vitest';
import { personalActivationStep } from '@/lib/services/personalActivationStep';

const docs = { approvedDocuments: 2, pendingDocuments: 0, hasActiveLink: true, optedIn: false };

describe('activation status for personal technician requests', () => {
    it('does not equate approved documents with a verified profile', () => {
        const step = personalActivationStep({ verified: false, personalActivation: docs });
        expect(step.label).toBe('Falta verificar perfil');
        expect(step.description).toContain('evidencia es suficiente');
    });
    it('directs administration to pending evidence before verification', () => {
        expect(personalActivationStep({ verified: false, personalActivation: { ...docs, pendingDocuments: 1 } }).label).toBe('Revisión pendiente');
    });
    it('directs a verified provider to opt in with their existing link', () => {
        const step = personalActivationStep({ verified: true, personalActivation: docs });
        expect(step.label).toBe('Falta que el maestro active');
        expect(step.description).toContain('No necesita otro enlace');
    });
    it('requires a valid link even if a technician had opted in', () => {
        expect(personalActivationStep({ verified: true, personalActivation: { ...docs, optedIn: true, hasActiveLink: false } }).label).toBe('Falta enlace vigente');
    });
    it('only shows active with verification, a valid link and consent', () => {
        expect(personalActivationStep({ verified: true, personalActivation: { ...docs, optedIn: true } }).label).toBe('Activo');
        expect(personalActivationStep({ verified: false, personalActivation: { ...docs, optedIn: true } }).label).toBe('Falta verificar perfil');
    });
    it('distinguishes data errors from ineligible accounts', () => {
        expect(personalActivationStep({ verified: true, personalActivation: null }).label).toBe('Por confirmar');
        expect(personalActivationStep({ verified: true }).label).toBe('No aplica');
    });
});
