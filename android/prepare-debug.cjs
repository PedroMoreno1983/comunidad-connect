/** Run with node android/prepare-debug.cjs [--prepare-only] from a checkout with dependencies. */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.dirname(__dirname);
const app = path.join(__dirname, 'app');
const assets = path.join(app, 'src/main/assets');
const id = 'com.conviveconnect.app';
const url = 'https://conviveconnect.com';
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const config = path.join(app,'google-services.json');
const fcm = fs.existsSync(config);
if (fcm && !read(config).client?.some(c => c.client_info?.android_client_info?.package_name === id))
  throw Error('Firebase no corresponde a Convive Connect.');
const run = (cmd,args,cwd,env=process.env) => execFileSync(cmd,args,{cwd,env,stdio:'inherit'});
run(process.execPath,[path.join(root,'node_modules/@capacitor/cli/bin/capacitor'),'sync','android'],
    root,{...process.env,CAPACITOR_SERVER_URL:url});
const cap = read(path.join(assets,'capacitor.config.json'));
if (cap.appId !== id || cap.server?.url !== url || cap.server.cleartext)
  throw Error('Configuración Android inesperada.');
const registry = path.join(assets,'capacitor.plugins.json');
const plugins = read(registry);
if (!fcm) {
  // Generated, ignored asset. A subsequent cap sync restores discovery.
  fs.writeFileSync(registry,JSON.stringify(plugins.filter(p=>p.pkg!=='@capacitor/push-notifications'),null,2));
  console.warn('Prueba sin Firebase. Notificaciones desactivadas para este APK.');
}
if (!process.argv.includes('--prepare-only')) {
  const tasks = ['--max-workers=3',':app:testDebugUnitTest',':app:assembleDebug'];
  if (process.platform === 'win32') run('cmd.exe',['/d','/c','gradlew.bat',...tasks],__dirname);
  else run('sh',['gradlew',...tasks],__dirname);
}
