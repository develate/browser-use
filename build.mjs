import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, utimesSync, chmodSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const production = process.argv.includes('--production');
const manifest = JSON.parse(readFileSync('extension/manifest.json'));

function storeKey() {
    const envFile = '../code-client/.env';
    // Keep unrelated client settings out of the ZIP and Go subprocess environments.
    return process.env.DEVELATE_BROWSER_STORE_KEY ??
        (existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')).DEVELATE_BROWSER_STORE_KEY : undefined);
}

const key = (
    production ? storeKey() : readFileSync('development.key.pub', 'utf8')
)?.replace(/\s/g, '');
if (!key) throw Error('Set DEVELATE_BROWSER_STORE_KEY to the Web Store public key');
const der = Buffer.from(key, 'base64');
createPublicKey({ key: der, format: 'der', type: 'spki' });
if (production && key === readFileSync('development.key.pub', 'utf8').trim())
    throw Error('Production requires the Store identity');
const id = createHash('sha256')
    .update(der)
    .digest('hex')
    .slice(0, 32)
    .replace(/./g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
const origin = 'chrome-extension://' + id + '/';
const { version } = manifest;
const dir = 'dist/extension';
mkdirSync(dir, { recursive: true });
const files = ['manifest.json', 'icon.png', 'popup.html', 'popup.js', 'worker.js', 'browser.js', 'page.js'].sort();
for (const file of files) {
    copyFileSync('extension/' + file, dir + '/' + file);
    chmodSync(dir + '/' + file, 0o644);
    utimesSync(dir + '/' + file, 946684800, 946684800);
}
// The upload contains no development key. The Store assigns the signed ID.
const zip = 'browser-use-' + version + '.zip';
rmSync('dist/' + zip, { force: true });
execFileSync('zip', ['-Xq', '../' + zip, ...files], { cwd: dir, env: { ...process.env, TZ: 'UTC' } });
writeFileSync(dir + '/manifest.json', JSON.stringify({ ...manifest, key }, null, 2));
const stage = process.argv.includes('--stage') ? '../code-client/resources/native/browser-use' : 'dist/native';
mkdirSync(stage, { recursive: true });
for (const [os, arch, name] of [
    ['darwin', 'arm64', 'darwin-arm64'],
    ['linux', 'amd64', 'linux-x64'],
]) {
    execFileSync(
        'go',
        [
            'build',
            '-trimpath',
            '-buildvcs=false',
            '-ldflags',
            '-s -w -buildid= -X main.origin=' + origin + ' -X main.version=' + version,
            '-o',
            stage + '/' + name,
            './relay',
        ],
        { env: { ...process.env, CGO_ENABLED: '0', GOOS: os, GOARCH: arch }, stdio: 'inherit' },
    );
}
writeFileSync(stage + '/identity.json', JSON.stringify({ origin, version, production }));
console.log(zip, origin, stage);
