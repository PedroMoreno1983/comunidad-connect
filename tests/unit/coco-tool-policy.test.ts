/**
 * Cada herramienta de CoCo tiene su política en una sola línea de
 * src/lib/coco/toolPolicy.ts (roles, escritura, riesgo, modo vecino, módulo).
 * Los sets que usan tools.ts, cocoRisk.ts, neighborMode.ts y modules.ts se
 * calculan desde ahí, así que lo único que puede desalinearse es la tabla con
 * las definiciones. Este test lo cuida.
 */

import { describe, expect, it } from 'vitest';
import { TOOL_DEFINITIONS, isToolAllowedForRole } from '@/lib/coco/tools';
import { COCO_TOOL_POLICY } from '@/lib/coco/toolPolicy';

const definidas = (TOOL_DEFINITIONS as ReadonlyArray<{ name: string }>).map(tool => tool.name);

describe('política de herramientas de CoCo', () => {
    it('toda herramienta definida tiene su política', () => {
        // Si falla: agrega una línea para la herramienta nueva en toolPolicy.ts.
        expect(definidas.filter(name => !(name in COCO_TOOL_POLICY))).toEqual([]);
    });

    it('no hay políticas de herramientas que ya no existen', () => {
        expect(Object.keys(COCO_TOOL_POLICY).filter(name => !definidas.includes(name))).toEqual([]);
    });

    it('lo que escribe no se declara de solo lectura', () => {
        expect(Object.entries(COCO_TOOL_POLICY).filter(([, policy]) => policy.writes && policy.risk === 'read').map(([name]) => name)).toEqual([]);
    });

    it('los roles se heredan: residente, luego conserjería, luego administración', () => {
        expect(isToolAllowedForRole('book_parking', 'resident')).toBe(true);
        expect(isToolAllowedForRole('book_parking', 'admin')).toBe(true);
        expect(isToolAllowedForRole('register_package', 'resident')).toBe(false);
        expect(isToolAllowedForRole('register_package', 'concierge')).toBe(true);
        expect(isToolAllowedForRole('issue_billing', 'concierge')).toBe(false);
        expect(isToolAllowedForRole('issue_billing', 'admin')).toBe(true);
        // Solo residente, aunque el personal herede el conjunto.
        expect(isToolAllowedForRole('vote_in_poll', 'admin')).toBe(false);
        expect(isToolAllowedForRole('request_service', 'concierge')).toBe(false);
        expect(isToolAllowedForRole('request_service', 'admin')).toBe(true);
    });
});
