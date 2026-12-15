// Serialized by chrome.scripting into the top frame's isolated world.
export function page(action, args, expected, grant, deadline, ports) {
    const stale = { error: 'Page changed. Call read_page again.' };
    if (location.href !== expected || Date.now() >= deadline || window !== top) return stale;
    const visible = (el) =>
        el?.isConnected &&
        !el.closest('[inert],[hidden],[aria-hidden=true]') &&
        el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        [...el.getClientRects()].some((r) => r.width > 0 && r.height > 0);
    const label = (el) =>
        (
            el.getAttribute('aria-label') ||
            [...(el.labels || [])]
                .filter(visible)
                .map((l) => l.innerText)
                .join(' ') ||
            (el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA' && el.innerText) ||
            el.placeholder ||
            el.title ||
            el.alt ||
            (['button', 'submit'].includes(el.type) && el.value) ||
            el.name ||
            el.type ||
            el.tagName
        )
            .trim()
            .slice(0, 100);
    const sensitive = (el) =>
        el.matches('input[type=password i],input[type=file i],input[type=hidden i]') ||
        el.control?.matches('input[type=file i],input[type=password i]') ||
        /pass(word|code)|passwd|one.time|otp|verification.code|username|cc-|card.number|security.code|api.key|secret|token/i.test(
            [el.autocomplete, el.id, el.name, label(el)].join(' '),
        ) ||
        (el.form || el.closest('form'))?.querySelector(
            'input[type=password i],input[autocomplete~="one-time-code" i],input[autocomplete~="username" i]',
        ) ||
        el.closest('label')?.control?.matches('input[type=file i],input[type=password i]');
    const allowed = (url) => {
        const u = new URL(url, location.href);
        return (
            ['http:', 'https:'].includes(u.protocol) &&
            !u.username &&
            !u.password &&
            !ports.includes(Number(u.port)) &&
            u.hostname !== 'chromewebstore.google.com' &&
            !(u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'))
        );
    };
    if (!allowed(location.href) || document.visibilityState === 'prerender') return stale;
    if (action === 'scroll') {
        scrollBy({ top: args.pixels, behavior: 'instant' });
        return { ok: true };
    }
    const previous = globalThis.__develateRead;
    if (action === 'read_page') {
        previous?.release();
        const refs = new Map();
        const controls = [];
        const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
        for (const el of document.querySelectorAll(
            'a[href],button,input,textarea,select,[role=button],[role=link],[role=checkbox]',
        )) {
            if (!visible(el) || sensitive(el) || el.matches(':disabled,[aria-disabled=true]')) continue;
            const ref = id + '-' + controls.length;
            refs.set(ref, el);
            const item = { ref, label: label(el), type: (el.getAttribute('role') || el.type || el.localName).slice(0, 48) };
            if (el.localName === 'select')
                item.options = [...el.options].slice(0, 24).map((o) => o.label.slice(0, 64));
            if (el.matches('input[type=checkbox],input[type=radio]')) item.checked = el.checked;
            controls.push(item);
            if (controls.length >= 60 || JSON.stringify(controls).length > 16000) break;
        }
        const release = () => {
            refs.clear();
            observer.disconnect();
            removeEventListener('pagehide', release);
            removeEventListener('hashchange', release);
            removeEventListener('popstate', release);
        };
        const observer = new MutationObserver(release);
        observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
        addEventListener('pagehide', release);
        addEventListener('hashchange', release);
        addEventListener('popstate', release);
        globalThis.__develateRead = { grant, refs, release, expected };
        const text = [];
        let visited = 0;
        let remaining = 12000;
        const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
        for (let node; remaining > 1 && visited++ < 25000 && (node = walker.nextNode()); ) {
            const parent = node.parentElement;
            if (
                !parent ||
                parent.closest('script,style,noscript,textarea,select,[contenteditable]') ||
                !visible(parent)
            )
                continue;
            const value = node.textContent.trim().slice(0, remaining - 1);
            if (value) {
                text.push(value);
                remaining -= value.length + 1;
            }
        }
        return { text: text.join(' '), controls };
    }
    const el = previous?.refs.get(args.ref);
    if (
        !el ||
        previous.grant !== grant ||
        previous.expected !== expected ||
        !visible(el) ||
        sensitive(el) ||
        el.matches(':disabled,[aria-disabled=true]')
    )
        return stale;
    if (action === 'click') {
        if (el.querySelector('input[type=file i],input[type=password i]'))
            return { error: 'This control requires the user.' };
        const link = el.closest('a[href]');
        if (
            (link && !allowed(link.href)) ||
            (el.form && !allowed(el.getAttribute('formaction') || el.form.action))
        )
            return stale;
        el.click();
    } else if (
        action === 'fill' &&
        el.matches('input,textarea') &&
        ['text', 'search', 'email', 'tel', 'url', 'number', 'textarea'].includes(el.type) &&
        !el.readOnly
    ) {
        el.value = args.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (action === 'select' && el.localName === 'select') {
        const option = [...el.options].find((o) => o.label === args.value && !o.matches(':disabled'));
        if (!option) return { error: 'Choose an available option by label.' };
        el.selectedIndex = option.index;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    } else return { error: 'Unsupported control.' };
    return { ok: true };
}
