import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('production checks the client .env key unless the build environment overrides it', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'browser-build-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const cwd = join(root, 'browser-use');
    mkdirSync(join(cwd, 'extension'), { recursive: true });
    mkdirSync(join(root, 'code-client'));
    for (const file of ['build.mjs', 'development.key.pub', 'extension/manifest.json']) {
        copyFileSync(new URL('../' + file, import.meta.url), join(cwd, file));
    }
    const build = (env = {}) => spawnSync(process.execPath, ['build.mjs', '--production'], {
        cwd, env, encoding: 'utf8',
    });
    assert.match(build().stderr, /Error: Set DEVELATE_BROWSER_STORE_KEY/);
    const devKey = readFileSync(join(cwd, 'development.key.pub'), 'utf8').trim();
    writeFileSync(join(root, 'code-client/.env'), `DEVELATE_BROWSER_STORE_KEY="${devKey}"\n`);
    assert.match(build().stderr, /Error: Production requires the Store identity/);
    assert.match(build({ DEVELATE_BROWSER_STORE_KEY: '' }).stderr, /Error: Set DEVELATE_BROWSER_STORE_KEY/);
});
