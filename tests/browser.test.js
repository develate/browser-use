import { test } from 'node:test';
import assert from 'node:assert/strict';
import { session, target, Refusal } from '../extension/browser.js';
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
            update: async () => ordinary,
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

/** A browser with one window whose first tab belongs to the user. */
function browser({ respond = () => ({ ok: true }), load = 0 } = {}) {
    const tabs = [{ id: 1, url: 'https://user.test/', status: 'complete', active: true }];
    const calls = [];
    const find = (id) => {
        const tab = tabs.find((t) => t.id === id);
        if (!tab) throw Error('No tab with id');
        return tab;
    };
    const visit = (tab, url) => {
        Object.assign(tab, { url, status: 'loading', title: 'Loading' });
        setTimeout(() => Object.assign(tab, { status: 'complete', title: 'Ready' }), load);
        return tab;
    };
    globalThis.chrome = {
        permissions: { contains: async () => true },
        windows: { getAll: async () => [{ id: 3, focused: false }, { id: 4, focused: true }] },
        tabs: {
            query: async () => tabs,
            get: async (id) => ({ ...find(id) }),
            create: async (options) => {
                calls.push(['create', options]);
                const tab = visit({ id: tabs.length + 1, active: options.active }, options.url);
                tabs.push(tab);
                return { ...tab };
            },
            update: async (id, options) => {
                calls.push(['update', id, options]);
                if (options.url) visit(find(id), options.url);
            },
            reload: async (id) => {
                calls.push(['reload', id]);
                visit(Object.assign(find(id), { discarded: false }), find(id).url);
            },
        },
        scripting: {
            executeScript: async ({ target, args }) => {
                calls.push(['script', target.tabId, args[0]]);
                return [{ result: await respond(find(target.tabId), args) }];
            },
        },
    };
    return { tabs, calls, count: (name) => calls.filter(([call]) => call === name).length };
}

test('agent tabs load in the background and return to normal when sharing ends', async () => {
    const { calls } = browser({ load: 150 });
    const turn = session('one');
    const opened = await turn.run(request('open_tab', { url: 'https://work.test/a?private=1' }));
    assert.equal(opened.title, 'Ready');
    assert.equal(opened.url, 'https://work.test/a');
    assert.deepEqual(calls[0], ['create', { windowId: 4, url: 'https://work.test/a?private=1', active: false }]);
    assert.ok(!calls.some(([, , options]) => options?.active));
    const { tabs } = await turn.run(request('list_tabs'));
    assert.deepEqual(tabs.map((tab) => tab.inView), [true, undefined]);
    turn.end();
    assert.deepEqual(calls.at(-1), ['update', 2, { autoDiscardable: true }]);
});

test('a loading or unloaded tab is waited for instead of refused', async () => {
    const { tabs, calls } = browser({ load: 120, respond: (tab) => ({ text: tab.status }) });
    const turn = session('one');
    const { tab } = await turn.run(request('open_tab', { url: local }));
    tabs[1].status = 'loading';
    setTimeout(() => (tabs[1].status = 'complete'), 120);
    assert.equal((await turn.run(request('read_page', { tab }))).text, 'complete');
    Object.assign(tabs[1], { discarded: true, status: 'unloaded' });
    assert.equal((await turn.run(request('read_page', { tab }))).text, 'complete');
    assert.ok(calls.some(([name, id]) => name === 'reload' && id === 2));
});

test('one tab takes requests in order while other tabs continue', async () => {
    const log = [];
    browser({
        respond: async (tab, [, args]) => {
            log.push('start ' + args.ref);
            await new Promise((resolve) => setTimeout(resolve, args.ref === 'slow' ? 120 : 5));
            log.push('end ' + args.ref);
            return { ok: true };
        },
    });
    const turn = session('one');
    const open = async (url) => (await turn.run(request('open_tab', { url }))).tab;
    const [one, two] = [await open(local), await open('https://two.test/')];
    const fill = (tab, ref) => turn.run(request('fill', { tab, ref, value: '' }));
    await Promise.all([fill(one, 'slow'), fill(one, 'next'), fill(two, 'other')]);
    assert.ok(log.indexOf('end slow') < log.indexOf('start next'));
    assert.ok(log.indexOf('end other') < log.indexOf('end slow'));
});

test('only reading is repeated when the address changes underneath', async () => {
    let moved = 2;
    const { count } = browser({ respond: () => (moved-- > 0 ? { error: 'Page changed.', moved: true } : { text: 'new' }) });
    const turn = session('one');
    const { tab } = await turn.run(request('open_tab', { url: local }));
    assert.deepEqual(await turn.run(request('read_page', { tab })), { text: 'new' });
    assert.equal(count('script'), 3);
    moved = 1;
    assert.deepEqual(await turn.run(request('click', { tab, ref: 'a' })), { error: 'Page changed.' });
    assert.equal(count('script'), 4);
});

test('clicks report where they led and open new tabs behind the user', async () => {
    let next = { ok: true, open: 'https://work.test/new' };
    const { tabs, calls } = browser({
        respond: (tab) => {
            if (!next.open) tab.url = 'https://work.test/next?id=4';
            return next;
        },
    });
    const turn = session('one');
    const { tab } = await turn.run(request('open_tab', { url: local }));
    const popup = await turn.run(request('click', { tab, ref: 'a' }));
    assert.equal(popup.opened.url, 'https://work.test/new');
    assert.equal(calls.filter(([name]) => name === 'create').at(-1)[1].active, false);
    next = { ok: true };
    const link = await turn.run(request('click', { tab, ref: 'a' }));
    assert.deepEqual([link.navigated, link.url], [true, 'https://work.test/next']);
    next = { ok: true, open: 'http://localhost:4000/' };
    await assert.rejects(turn.run(request('click', { tab, ref: 'a' })), Refusal);
    assert.equal(tabs.length, 3);
});

test('refusals say what happened', async () => {
    const { tabs } = browser();
    const turn = session('one');
    const { tab } = await turn.run(request('open_tab', { url: local }));
    await assert.rejects(turn.run(request('read_page', { tab: 'other' })), /Unknown tab/);
    chrome.scripting.executeScript = async () => {
        throw Error('Cannot access contents of the page');
    };
    await assert.rejects(turn.run(request('read_page', { tab })), /error page/);
    chrome.scripting.executeScript = () => new Promise(() => {});
    await assert.rejects(turn.run({ ...request('read_page', { tab }), deadline: Date.now() + 400 }), /dialog/);
    tabs.pop();
    await assert.rejects(turn.run(request('read_page', { tab })), /was closed/);
});

test('references survive page updates but never act on another control, row or address', () => {
    let clicks = 0;
    const events = [];
    const row = { innerText: 'alpha Delete' };
    const control = {
        tagName: 'BUTTON',
        localName: 'button',
        isConnected: true,
        innerText: 'Delete',
        querySelector: () => null,
        closest: (selector) => (selector.startsWith('tr,li') ? row : null),
        matches: () => false,
        getAttribute: () => null,
        hasAttribute: () => false,
        checkVisibility: () => true,
        getClientRects: () => [{ width: 20, height: 20, top: 0, bottom: 20 }],
        getBoundingClientRect: () => ({ x: 0, y: 0, width: 20, height: 20, top: 0, bottom: 20 }),
        dispatchEvent: (event) => events.push(event.type),
        focus: () => {},
        click: () => clicks++,
    };
    class Fake {
        constructor(type, init) {
            Object.assign(this, init, { type });
        }
    }
    Object.assign(globalThis, {
        addEventListener: () => {},
        removeEventListener: () => {},
        window: globalThis,
        top: globalThis,
        innerWidth: 800,
        innerHeight: 600,
        PointerEvent: Fake,
        MouseEvent: Fake,
        location: { href: local },
        NodeFilter: { SHOW_TEXT: 4 },
        document: {
            querySelector: () => null,
            querySelectorAll: () => [control],
            createTreeWalker: () => ({ nextNode: () => null }),
        },
    });
    const act = (action, ref, grant = 'one') => page(action, { ref }, local, grant, Date.now() + 3000, ports);
    const { ref } = act('read_page').controls[0];
    assert.ok(ref.length < 16);
    assert.ok(act('click', ref).ok);
    assert.ok(events.indexOf('pointerdown') < events.indexOf('mouseup'));
    assert.match(act('click', ref, 'two').error, /read_page/);
    assert.equal(act('read_page').controls[0].ref, ref);
    assert.ok(act('click', ref).ok);
    assert.equal(clicks, 2);

    row.innerText = 'beta Delete';
    assert.match(act('click', ref).error, /read_page/);
    row.innerText = 'alpha Delete';
    control.innerText = 'Delete all';
    assert.match(act('click', ref).error, /read_page/);
    control.innerText = 'Delete';
    control.isConnected = false;
    assert.match(act('click', ref).error, /read_page/);
    control.isConnected = true;
    control.form = { querySelector: () => ({ type: 'password' }) };
    assert.match(act('click', ref).error, /requires the user/);
    assert.deepEqual(act('read_page').controls, []);
    delete control.form;
    const next = act('read_page').controls[0].ref;
    location.href = local + 'changed';
    assert.ok(act('click', next).moved);
    assert.equal(clicks, 2);
});
