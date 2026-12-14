import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function routeFiles(dir: string): string[] {
    return readdirSync(dir).flatMap(entry => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) return routeFiles(path);
        return entry === 'route.ts' ? [path] : [];
    });
}

describe('rate limiting de las rutas de API', () => {
    it('ninguna ruta usa un cubo en memoria (en serverless es uno por instancia)', () => {
        const offenders = routeFiles(join(process.cwd(), 'src/app/api')).filter(file => {
            const source = readFileSync(file, 'utf8');
            return /\b(enforceRateLimit|checkRateLimit)\s*\(/.test(source)
                || /from ['"]@\/lib\/coco\/session-store['"]/.test(source) && /\bcheckRateLimit\b/.test(source);
        });
        expect(offenders).toEqual([]);
    });

    it('el limitador en memoria no se exporta: solo es respaldo del distribuido', async () => {
        const rateLimit = await import('@/lib/security/rateLimit') as Record<string, unknown>;
        expect(rateLimit.enforceRateLimit).toBeUndefined();
        expect(rateLimit.checkRateLimit).toBeUndefined();
        expect(typeof rateLimit.enforceDistributedRateLimit).toBe('function');
    });
});
