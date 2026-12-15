import { test } from 'node:test';
import assert from 'node:assert/strict';
import { session, target } from '../extension/browser.js';
import { page } from '../extension/page.js';

const ports = [4000, 8100];
const local = 'http://127.0.0.1:5173/';
const request = (action, args = {}) => ({ action, args, ports, deadline: Date.now() + 10000 });

test('only normal sites outside desktop ports can be targeted', () => {
    for (const url of [
        'chrome://settings',
        'chrome-extension://id/foo',
        'javascript:void(0)',
        'file:///tmp/test',
        'https://user:pass@site.test',
        'http://127.1:4000',
        'http://[::1]:8100',
        'https://chromewebstore.google.com/detail',
    ]) {
        assert.throws(() => target(url, ports));
    }
    assert.equal(target(local, ports).href, local);
    assert.equal(target('https://example.org/', ports).hostname, 'example.org');
});

test('handles are turn scoped and each operation rechecks access and the current tab', async () => {
    let granted = true;
    let blocked = false;
    const ordinary = { id: 42, url: local };
    globalThis.chrome = {
        permissions: { contains: async ({ origins }) => granted && !(blocked && origins.length === 1) },
        tabs: {
            query: async () => [
                ordinary,
                { id: 5, url: 'chrome://settings' },
                { id: 6, url: local, incognito: true },
                { id: 7 },
            ],
            get: async () => ordinary,
        },
    };
    const turn = session('first');
    const { tabs } = await turn.run(request('list_tabs'));
    assert.equal(tabs.length, 1);
    assert.notEqual(tabs[0].tab, 42);
    const read = request('read_page', { tab: tabs[0].tab });
    await assert.rejects(session('second').run(read));
    blocked = true;
    assert.deepEqual((await turn.run(request('list_tabs'))).tabs, []);
    await assert.rejects(turn.run(read));
    blocked = false;
    ordinary.incognito = true;
    await assert.rejects(turn.run(read));
    ordinary.incognito = false;
    granted = false;
    await assert.rejects(turn.run(request('list_tabs')));
    granted = true;
    turn.end();
    await assert.rejects(turn.run(request('list_tabs')));
});

test('navigation and document updates retire references without finding a replacement by selector', () => {
    let clicks = 0;
    const control = {
        tagName: 'BUTTON',
        localName: 'button',
        isConnected: true,
        innerText: 'Save',
        querySelector: () => null,
        closest: () => null,
        matches: () => false,
        getAttribute: () => null,
        checkVisibility: () => true,
        getClientRects: () => [{ width: 20, height: 20 }],
        click: () => clicks++,
    };
    let mutate;
    Object.assign(globalThis, {
        addEventListener: () => {},
        removeEventListener: () => {},
        window: globalThis,
        top: globalThis,
        location: { href: local },
        NodeFilter: { SHOW_TEXT: 4 },
        document: { querySelectorAll: () => [control], createTreeWalker: () => ({ nextNode: () => null }) },
        MutationObserver: class {
            constructor(cb) {
                mutate = cb;
            }
            observe() {}
            disconnect() {}
        },
    });
    const act = (action, ref, grant = 'one') => page(action, { ref }, local, grant, Date.now() + 3000, ports);
    const { ref } = act('read_page').controls[0];
    assert.ok(act('click', ref).ok);
    assert.match(act('click', ref, 'two').error, /read_page/);
    control.form = { querySelector: () => ({ type: 'password' }) };
    assert.match(act('click', ref).error, /read_page/);
    assert.deepEqual(act('read_page').controls, []);
    delete control.form;
    const refreshed = act('read_page').controls[0].ref;
    mutate();
    assert.match(act('click', refreshed).error, /read_page/);
    const next = act('read_page').controls[0].ref;
    location.href = local + 'changed';
    assert.match(act('click', next).error, /read_page/);
    assert.equal(clicks, 1);
});
