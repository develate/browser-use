import { page } from './page.js';

export const origins = ['http://*/*', 'https://*/*'];
export const permitted = () => chrome.permissions.contains({ origins });

/** A reason the agent may see. Anything else is reported without details. */
export class Refusal extends Error {}
const refuse = (message) => {
    throw new Refusal(message);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function target(raw, ports) {
    let url;
    try {
        url = new URL(raw);
    } catch {
        refuse('Use a complete HTTP or HTTPS address.');
    }
    if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        ports.includes(Number(url.port)) ||
        url.hostname === 'chromewebstore.google.com' ||
        (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))
    )
        refuse('The agent cannot use this address.');
    return url;
}

const address = (url) => (url.origin + url.pathname).slice(0, 300);

export function session(grant) {
    const tabs = new Map();
    const queues = new Map();
    const kept = new Set();
    let active = true;
    function handle(id) {
        for (const [key, value] of tabs) if (value === id) return key;
        const key = crypto.randomUUID();
        tabs.set(key, id);
        return key;
    }
    // Chromium may unload or freeze tabs the user is not looking at. Those cannot run scripts.
    function keep(id) {
        if (kept.has(id)) return;
        kept.add(id);
        chrome.tabs.update(id, { autoDiscardable: false }).catch(() => kept.delete(id));
    }
    async function run(request) {
        const { args = {} } = request;
        if (!args.tab) return perform(request);
        // Requests run side by side, except that each tab takes one at a time and in order.
        const before = queues.get(args.tab);
        const result = Promise.resolve(before)
            .catch(() => {})
            .then(() => perform(request));
        queues.set(args.tab, result);
        try {
            return await result;
        } finally {
            if (queues.get(args.tab) === result) queues.delete(args.tab);
        }
    }
    async function perform({ action, args, ports, deadline }) {
        function check() {
            if (!active) refuse('Browser sharing ended.');
            if (!Number.isFinite(deadline) || Date.now() >= deadline)
                refuse('The page took too long. Read it again before repeating an action.');
        }
        async function site(raw) {
            const url = target(raw, ports);
            if (!(await chrome.permissions.contains({ origins: [url.protocol + '//' + url.hostname + '/*'] })))
                refuse('The user has not allowed access to this site.');
            check();
            return url;
        }
        const get = (id) => chrome.tabs.get(id).catch(() => refuse('This tab was closed. Call list_tabs or open_tab.'));
        /** Wait for a navigation to finish, leaving time to act afterwards. */
        async function loaded(id, patience = 8000) {
            const limit = Math.min(Date.now() + patience, deadline - 2000);
            for (;;) {
                const tab = await get(id);
                check();
                if ((tab.status !== 'loading' && !tab.pendingUrl) || Date.now() >= limit) return tab;
                await sleep(80);
            }
        }
        /** Where a tab ended up, without its query string. Empty for addresses the agent cannot use. */
        async function place(tab) {
            try {
                return { url: address(await site(tab.url)), title: tab.title?.slice(0, 120) };
            } catch {
                check();
                return {};
            }
        }
        /** Never activate a tab or focus a window. The user keeps working in theirs. */
        async function open(url) {
            const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
            const usable = windows.filter((w) => !w.incognito);
            const win = usable.find((w) => w.focused) ?? usable[0];
            const tab = win
                ? await chrome.tabs.create({ windowId: win.id, url: url.href, active: false })
                : (await chrome.windows.create({ url: url.href, focused: false })).tabs[0];
            keep(tab.id);
            const result = { tab: handle(tab.id) };
            const current = await loaded(tab.id);
            return { ...result, ...(await place(current)), ...(current.status === 'loading' && { loading: true }) };
        }

        if (!(await permitted())) refuse('The user has to allow website access in the extension.');
        check();
        if (action === 'list_tabs') {
            const result = [];
            for (const tab of await chrome.tabs.query({ windowType: 'normal' })) {
                const raw = tab.pendingUrl || tab.url;
                if (tab.incognito || !raw) continue;
                try {
                    const url = await site(raw);
                    result.push({
                        tab: handle(tab.id),
                        title: tab.title?.slice(0, 120),
                        url: address(url),
                        ...(tab.active && { inView: true }),
                    });
                    if (result.length === 60) break;
                } catch {
                    check();
                }
            }
            return { tabs: result };
        }
        if (action === 'open_tab') return open(await site(args.url));

        if (!tabs.has(args.tab)) refuse('Unknown tab. Call list_tabs for the current handles.');
        const id = tabs.get(args.tab);
        if (action === 'navigate') {
            const url = await site(args.url);
            const tab = await get(id);
            // A tab the user moved to a private or internal page is no longer the agent's to change.
            if (tab.incognito) refuse('The agent cannot use this tab.');
            await site(tab.pendingUrl || tab.url);
            keep(id);
            await chrome.tabs.update(id, { url: url.href });
            await sleep(50);
            const current = await loaded(id);
            return { ok: true, ...(await place(current)), ...(current.status === 'loading' && { loading: true }) };
        }
        if (!['click', 'fill', 'select', 'scroll', 'read_page'].includes(action)) refuse('Unknown action.');

        async function inject() {
            let tab = await get(id);
            if (tab.discarded || tab.status === 'unloaded') {
                await chrome.tabs.reload(id);
                await sleep(50);
            }
            tab = await loaded(id);
            if (tab.incognito || !tab.url) refuse('The agent cannot use this tab.');
            if (tab.pendingUrl) refuse('The page is still loading. Try again in a moment.');
            await site(tab.url);
            keep(id);
            let timer;
            const late = new Promise((_, reject) => {
                const message = 'The page did not answer. It may be showing a dialog. Read it again before repeating an action.';
                timer = setTimeout(() => reject(new Refusal(message)), Math.max(0, deadline - Date.now() - 300));
            });
            try {
                const script = chrome.scripting.executeScript({
                    target: { tabId: id, frameIds: [0] },
                    func: page,
                    args: [action, args, tab.url, grant, deadline, ports],
                });
                const [response] = await Promise.race([script, late]);
                check();
                return { tab, result: response?.result };
            } catch (error) {
                check();
                if (error instanceof Refusal) throw error;
                refuse(
                    'The browser could not run on this page. It may be an error page, or it changed meanwhile. Read it again before repeating an action.',
                );
            } finally {
                clearTimeout(timer);
            }
        }

        let { tab, result } = await inject();
        // Looking again is harmless when the address changed underneath. Never repeat an action.
        for (let retry = 0; action === 'read_page' && result?.moved && retry < 3; retry++) {
            await sleep(100);
            ({ tab, result } = await inject());
        }
        if (!result) refuse('The page changed while it was used. Read it again before repeating an action.');
        delete result.moved;
        if (action !== 'click' || result.error) return result;

        const { open: link, ...outcome } = result;
        if (link) return { ...outcome, opened: await open(await site(link)) };
        // Give the click a moment to start a navigation, then wait for the new page.
        await sleep(150);
        const current = await loaded(id, 6000).catch((error) => {
            check();
            return error instanceof Refusal ? { closed: true } : Promise.reject(error);
        });
        if (current.closed) return { ...outcome, closed: true };
        return current.url === tab.url ? outcome : { ...outcome, navigated: true, ...(await place(current)) };
    }
    return {
        grant,
        run,
        end() {
            active = false;
            tabs.clear();
            for (const id of kept) chrome.tabs.update(id, { autoDiscardable: true }).catch(() => {});
            kept.clear();
        },
    };
}
