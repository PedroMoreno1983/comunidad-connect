import { expect, it } from 'vitest';
import { guideDestination, platformGuide } from '@/lib/coco/platformMap';

it('normaliza enlaces internos de la guía sin aceptar rutas ajenas', () => {
    const guide = platformGuide('pago de sueldos', 'admin');
    const path = '/admin/finanzas/remuneraciones';
    expect(guideDestination(guide, '[Ver]('+path+')', '')).toBe(path);
    expect(guideDestination(guide, '', '[Abrir]('+path+')')).toBe(path);
    expect(guideDestination(guide, '/admin/users', '')).toBeUndefined();
    expect(guideDestination(guide, '', 'No veo una opción para esa operación')).toBeUndefined();
    expect(guideDestination(guide, '', 'Revisa la liquidación mensual.')).toBe(path);
});

it('no confunde un turno con reservas ni sustituye un acceso restringido', () => {
    expect(platformGuide('llévame al turno activo', 'resident').resultados).toEqual([]);
    expect(platformGuide('Soy administrador, abre Mis Gastos', 'admin').resultados).toEqual([]);
    expect(platformGuide('quiero ver la revisión del comité', 'resident').resultados).toEqual([]);
    expect(guideDestination(platformGuide('cartola','resident'),'/expenses','')).toBeUndefined();
});

it('separa el cobro a unidades de remuneraciones, documentos fiscales y conciliación', () => {
    for (const [task, module] of [
        ['cobro individual a varios departamentos','egresos'],
        ['revisar intereses de mora','cobranza'],
        ['egreso de remuneraciones del mes','remuneraciones'],
        ['documentos tributarios y conciliación fiscal','facturacion'],
        ['conciliación de ingresos','conciliacion'],
    ]) expect(platformGuide(task,'admin').resultados[0]?.ruta).toBe('/admin/finanzas/'+module);
});
