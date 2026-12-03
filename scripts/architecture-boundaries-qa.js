const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dashboardRoot = path.join(root, 'src', 'app', '(dashboard)');
const apiRoot = path.join(root, 'src', 'app', 'api');
const failures = [];
const checks = [];

function filesUnder(directory, predicate) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const target = path.join(directory, entry.name);
        return entry.isDirectory() ? filesUnder(target, predicate) : predicate(target) ? [target] : [];
    });
}

const dashboardFiles = filesUnder(dashboardRoot, file => /\.(ts|tsx)$/.test(file));
const directDatabasePages = dashboardFiles.filter(file => {
    const source = fs.readFileSync(file, 'utf8');
    return /from\s+['"]@\/lib\/supabase(?:['"/])/.test(source)
        || /createClient\s*\(/.test(source);
});

checks.push({
    name: 'Dashboard pages do not instantiate or import Supabase clients',
    passed: directDatabasePages.length === 0,
});
if (directDatabasePages.length) {
    failures.push({
        message: 'Direct database access found in dashboard pages',
        files: directDatabasePages.map(file => path.relative(root, file)),
    });
}

const routeFiles = filesUnder(apiRoot, file => file.endsWith(`${path.sep}route.ts`));
const oversizedRoutes = routeFiles
    .map(file => ({ file, lines: fs.readFileSync(file, 'utf8').split(/\r?\n/).length }))
    .filter(item => item.lines > 1_700);

checks.push({
    name: 'No API route exceeds the current 1700-line ceiling',
    passed: oversizedRoutes.length === 0,
});
if (oversizedRoutes.length) {
    failures.push({
        message: 'Oversized API route found',
        files: oversizedRoutes.map(item => ({ file: path.relative(root, item.file), lines: item.lines })),
    });
}

const agentCenter = path.join(apiRoot, 'agent-center', 'route.ts');
const agentCenterLines = fs.readFileSync(agentCenter, 'utf8').split(/\r?\n/).length;
checks.push({
    name: 'Agent Center domain is extracted from the route',
    passed: fs.existsSync(path.join(root, 'src', 'lib', 'agent-center', 'domain.ts')) && agentCenterLines < 1_650,
    details: { lines: agentCenterLines },
});
if (agentCenterLines >= 1_650) failures.push({ message: 'Agent Center route grew past its refactoring baseline.' });

// src/lib/api.ts es solo un barrel; los Services viven en src/lib/api/<dominio>.ts.
const apiBarrel = path.join(root, 'src', 'lib', 'api.ts');
const apiModulesRoot = path.join(root, 'src', 'lib', 'api');
const barrelLines = fs.readFileSync(apiBarrel, 'utf8').split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('//'));
const nonBarrelLines = barrelLines.filter(line => !/^export \* from '\.\/api\/[a-z0-9-]+';$/.test(line.trim()));
const barrelTargets = barrelLines.map(line => /'\.\/api\/([a-z0-9-]+)'/.exec(line)?.[1]).filter(Boolean);
const missingTargets = barrelTargets.filter(name => !fs.existsSync(path.join(apiModulesRoot, `${name}.ts`)));
checks.push({
    name: 'src/lib/api.ts only re-exports domain modules from src/lib/api/',
    passed: nonBarrelLines.length === 0 && missingTargets.length === 0 && !barrelTargets.includes('_shared'),
    details: { modules: barrelTargets.length },
});
if (nonBarrelLines.length || missingTargets.length || barrelTargets.includes('_shared')) {
    failures.push({ message: 'src/lib/api.ts must stay a barrel of src/lib/api/* (without _shared)', nonBarrelLines, missingTargets });
}

const apiModules = filesUnder(apiModulesRoot, file => file.endsWith('.ts'))
    .map(file => ({ file, lines: fs.readFileSync(file, 'utf8').split(/\r?\n/).length }));
const unexported = apiModules
    .map(item => path.basename(item.file, '.ts'))
    .filter(name => name !== '_shared' && !barrelTargets.includes(name));
const oversizedApiModules = apiModules.filter(item => item.lines > 1_500);
checks.push({
    name: 'Every src/lib/api/ module is re-exported and stays under 1500 lines',
    passed: unexported.length === 0 && oversizedApiModules.length === 0,
});
if (unexported.length || oversizedApiModules.length) {
    failures.push({
        message: 'src/lib/api/ module not re-exported or oversized',
        unexported,
        files: oversizedApiModules.map(item => ({ file: path.relative(root, item.file), lines: item.lines })),
    });
}

// 21-11-2026: tipos y herramientas de CoCo divididos por dominio (llegaron a ~4.300
// líneas cada uno, con varios agentes trabajando encima). types.ts queda como barrel
// y ningún archivo de estos dominios pasa de 1500 líneas.
const typesBarrelLines = fs.readFileSync(path.join(root, 'src', 'lib', 'types.ts'), 'utf8').split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('//') && !line.startsWith('/*') && !line.startsWith('*'));
const typesNonBarrel = typesBarrelLines.filter(line => !/^export \* from '\.\/types\/[a-z0-9-]+';$/.test(line));
const domainFiles = [
    path.join(root, 'src', 'lib', 'coco', 'tools.ts'),
    ...filesUnder(path.join(root, 'src', 'lib', 'coco', 'tools'), file => file.endsWith('.ts')),
    ...filesUnder(path.join(root, 'src', 'lib', 'types'), file => file.endsWith('.ts')),
].map(file => ({ file, lines: fs.readFileSync(file, 'utf8').split(/\r?\n/).length }));
const oversizedDomainFiles = domainFiles.filter(item => item.lines > 1_500);
checks.push({
    name: 'types.ts is a barrel and CoCo tools/types modules stay under 1500 lines',
    passed: typesNonBarrel.length === 0 && oversizedDomainFiles.length === 0,
    details: { files: domainFiles.length },
});
if (typesNonBarrel.length || oversizedDomainFiles.length) {
    failures.push({
        message: 'src/lib/types.ts must stay a barrel of src/lib/types/*, and no CoCo tools/types module may pass 1500 lines',
        typesNonBarrel,
        files: oversizedDomainFiles.map(item => ({ file: path.relative(root, item.file), lines: item.lines })),
    });
}

// 03-12-2026: la interfaz llega a los datos solo por @/lib/api. Hasta esta fecha
// convivía una segunda capa, src/lib/services/supabaseServices.ts, con services
// que repetían a los de api/ casi nombre a nombre, y varias pantallas importaban
// otros archivos de src/lib/services directo. Lo que queda en src/lib/services es
// código de servidor (rutas API, componentes de servidor): una pantalla puede
// importarlo solo si el módulo declara `import "server-only"`.
const uiRoots = [path.join(root, 'src', 'app'), path.join(root, 'src', 'components')];
const uiFiles = uiRoots.flatMap(dir => filesUnder(dir, file => /\.(ts|tsx)$/.test(file)))
    .filter(file => !file.startsWith(apiRoot + path.sep));
const servicesRoot = path.join(root, 'src', 'lib', 'services');
const uiServiceImports = uiFiles.flatMap(file => {
    const source = fs.readFileSync(file, 'utf8');
    return [...source.matchAll(/from\s+['"]@\/lib\/services\/([A-Za-z0-9_-]+)['"]/g)]
        .map(match => match[1])
        .filter(name => {
            const target = path.join(servicesRoot, `${name}.ts`);
            if (!fs.existsSync(target)) return true;
            return !/^\s*import\s+['"]server-only['"]/m.test(fs.readFileSync(target, 'utf8'));
        })
        .map(name => ({ file: path.relative(root, file), module: `@/lib/services/${name}` }));
});
checks.push({
    name: 'UI reaches data through @/lib/api (src/lib/services only for server-only modules)',
    passed: uiServiceImports.length === 0,
});
if (uiServiceImports.length) {
    failures.push({
        message: 'UI imports a client-side module from src/lib/services: move it to src/lib/api/<dominio>.ts and import from @/lib/api',
        imports: uiServiceImports,
    });
}

const report = { passed: failures.length === 0, checks, failures };
console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exit(1);
