import { page } from './page.js';

export const origins = ['http://*/*', 'https://*/*'];
export const permitted = () => chrome.permissions.contains({ origins });

export function target(raw, ports) {
    const url = new URL(raw);
    if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        ports.includes(Number(url.port)) ||
        url.hostname === 'chromewebstore.google.com' ||
        (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))
    )
        throw Error();
    return url;
}

export function session(grant) {
    const tabs = new Map();
    let active = true;
    function handle(id) {
        for (const [key, value] of tabs) if (value === id) return key;
        const key = crypto.randomUUID();
        tabs.set(key, id);
        return key;
    }
    async function run({ action, args, ports, deadline }) {
        function check() {
            if (!active || !Number.isFinite(deadline) || Date.now() >= deadline) throw Error();
        }
        async function site(raw) {
            const url = target(raw, ports);
            if (!(await chrome.permissions.contains({ origins: [url.protocol + '//' + url.hostname + '/*'] })))
                throw Error();
            check();
            return url;
        }
        if (!(await permitted())) throw Error();
        check();
        if (action === 'list_tabs') {
            const result = [];
            for (const tab of await chrome.tabs.query({ windowType: 'normal' })) {
                if (tab.incognito || !tab.url || tab.pendingUrl) continue;
                try {
                    const url = await site(tab.url);
                    result.push({
                        tab: handle(tab.id),
                        title: tab.title?.slice(0, 120),
                        url: (url.origin + url.pathname).slice(0, 300),
                    });
                    if (result.length === 60) break;
                } catch {
                    check();
                }
            }
            return { tabs: result };
        }
        if (action === 'open_tab') {
            const win = (await chrome.windows.getAll({ windowTypes: ['normal'] })).find((w) => !w.incognito);
            if (!win) throw Error();
            const url = await site(args.url);
            const tab = await chrome.tabs.create({ windowId: win.id, url: url.href });
            return { tab: handle(tab.id) };
        }
        if (!tabs.has(args.tab)) throw Error();
        const tab = await chrome.tabs.get(tabs.get(args.tab));
        if (tab.incognito || !tab.url || tab.pendingUrl) throw Error();
        await site(tab.url);
        const inject = (func, args) =>
            chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func, args });
        if (action === 'navigate') {
            const url = await site(args.url);
            const [probe] = await inject((expected) => location.href === expected, [tab.url]);
            if (!probe?.result) throw Error();
            check();
            await chrome.tabs.update(tab.id, { url: url.href });
            return { ok: true };
        }
        if (!['click', 'fill', 'select', 'scroll', 'read_page'].includes(action)) throw Error();
        const [response] = await inject(page, [action, args, tab.url, grant, deadline, ports]);
        check();
        return response.result;
    }
    return {
        grant,
        run,
        end() {
            active = false;
            tabs.clear();
        },
    };
}
