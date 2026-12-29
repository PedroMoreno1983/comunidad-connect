import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCoCoNavigationForRole } from '@/lib/coco/navigation';
import { committeeGuideForMember, PLATFORM_ALIASES, PLATFORM_SCREENS, buildPlatformContext, findScreen, moduleHelp, platformGuide, searchPlatformMap } from '@/lib/coco/platformMap';

const roles = ['admin', 'resident', 'concierge', 'committee'] as const;
describe('CoCo guidance by profile', () => {
    for (const screen of PLATFORM_SCREENS) {
        it(screen.route, () => {
            expect(screen.steps?.length).toBeGreaterThan(0);
            if (screen.route.includes('[')) return;
            for (const role of roles) {
                const visible = screen.roles.some(r => r === role || (role === 'committee' && r === 'resident'));
                const q = '¿Qué es ' + screen.title + '?';
                if (visible) {
                    expect(platformGuide(q, role).resultados[0]?.ruta, role).toBe(screen.route);
                    expect(moduleHelp(q, role)?.navigate, role).toBe(screen.route);
                    expect(getCoCoNavigationForRole(screen.route, role), role).toBe(screen.route);
                } else {
                    expect(getCoCoNavigationForRole(screen.route, role), role).toBeUndefined();
                    expect(moduleHelp(q, role)?.navigate).not.toBe(screen.route);
                }
            }
        });
    }
    it('resolves aliases and sidebar names, including the admin home redirect', () => {
        for (const [alias, dest] of Object.entries(PLATFORM_ALIASES)) expect(findScreen(alias)?.route).toBe(dest);
        const sidebar = readFileSync('src/components/cc/Sidebar.tsx','utf8');
        let checks = 0;
        for (const [,href,label,list] of sidebar.matchAll(/href: "([^"]+)", label: "([^"]+)",.*?roles: (\[.*?\])/g)) {
            if (/superadmin|bienvenida|marketing/.test(href)) continue;
            for (const role of JSON.parse(list)) {
                const expected = role === 'admin' && href === '/home' ? '/admin' : href.split(/[?#]/)[0];
                const q = '¿Dónde está ' + label + '?';
                expect(moduleHelp(q,role)?.navigate, role + ' ' + q).toBe(expected);
                checks++;
            }
        }
        expect(checks).toBeGreaterThan(50);
        expect(moduleHelp('¿Dónde está Comunicaciones?', 'admin')?.navigate).toBe('/comunicaciones');
        expect(moduleHelp('¿Dónde está Comunicaciones y avisos?', 'concierge')?.navigate).toBe('/comunicaciones');
    });
    it('isolates the current page and restricts committee and internal tools', () => {
        for (const role of ['resident','concierge','public','system',null]) {
            expect(buildPlatformContext('/admin/laboratorio-lider',role)).not.toContain('Laboratorio');
            expect(platformGuide('laboratorio lider',role,'/admin/laboratorio-lider')).not.toHaveProperty('pantalla_actual');
            expect(searchPlatformMap('laboratorio lider',role)).toEqual([]);
        }
        expect(moduleHelp('¿Qué es Revisión del comité?', 'resident')?.reply).toContain('designación vigente');
        for (const role of roles) for (const path of ['/datawise/crm','/superadmin','/marketing/reels'])
            expect(getCoCoNavigationForRole(path,role)).toBeUndefined();
    });
    it('uses plain wording and separates verified membership from a resident role', () => {
        expect(moduleHelp('¿Dónde está Supermercado?', 'admin')?.reply).toContain('perfil de residente');
        expect(moduleHelp('¿Dónde está Técnicos?', 'resident')?.reply).toContain('Busca técnicos');
        for (const name of ['Revisión del comité', 'Resumen semanal del comité']) {
            const question = '¿Qué es ' + name + '?';
            expect(committeeGuideForMember(question)?.reply).toContain('«' + name + '»');
            expect(moduleHelp(question, 'resident')?.reply).not.toContain('está vigente');
        }
        expect(committeeGuideForMember('¿Qué es Mis Gastos?')).toBeUndefined();
    });
    it('separates instructions for the same page and never takes action', () => {
        expect(moduleHelp('¿Cómo reservo un quincho?', 'concierge')?.reply).toContain('sin crear reservas');
        expect(moduleHelp('¿Cómo reservo un quincho?', 'resident')?.reply).not.toContain('Crear tipo');
        expect(moduleHelp('¿Cómo creo una votación?', 'admin')?.reply).toContain('antes de publicar');
        expect(moduleHelp('¿Cómo voto?', 'resident')?.reply).toContain('confirma tu voto');
        expect(moduleHelp('¿Dónde está Control Finanzas?', 'resident')?.reply).toContain('no está disponible');
        expect(moduleHelp('Crea una votación de prueba','admin')).toBeUndefined();
        expect(moduleHelp('¿Dónde cargo facturas?', 'admin')?.navigate).toBe('/admin/finanzas/egresos');
        expect(moduleHelp('¿Cómo comparo precios de supermercados?', 'resident')?.navigate).toBe('/resident/supermercado/comparador');
        expect(moduleHelp('¿Dónde apruebo las propuestas de CoCo?', 'admin')?.navigate).toBe('/agent-center');
    });
});