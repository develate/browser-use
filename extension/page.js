// Serialized by chrome.scripting into the top frame's isolated world.
export function page(action, args, expected, grant, deadline, ports) {
    const stale = { error: 'This control changed or is gone. Call read_page again.' };
    if (location.href !== expected || document.visibilityState === 'prerender')
        return { error: 'Page changed. Call read_page again.', moved: true };
    if (Date.now() >= deadline || window !== top) return stale;
    const visible = (el) =>
        el?.isConnected &&
        !el.closest('[inert],[hidden],[aria-hidden=true]') &&
        el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        [...el.getClientRects()].some((r) => r.width > 0 && r.height > 0);
    const editable = (el) => el.isContentEditable === true;
    const label = (el) =>
        (
            el.getAttribute('aria-label') ||
            [...(el.labels || [])]
                .filter(visible)
                .map((l) => l.innerText)
                .join(' ') ||
            (el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA' && !editable(el) && el.innerText) ||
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
    const kind = (el) => (el.getAttribute('role') || el.type || el.localName).slice(0, 48);
    // What the control does depends on where it is. Pages reuse one Delete button for another row or
    // dialog, so its surroundings have to be the ones the agent read.
    const identity = (el) => {
        const row = el.closest('tr,li,article,[role=row],[role=listitem],[role=option]');
        const box = el.closest('dialog,[role=dialog],[role=alertdialog],form,section,main');
        return JSON.stringify([
            kind(el),
            label(el),
            el.closest('a[href]')?.href,
            row?.innerText?.slice(0, 200),
            box?.getAttribute('aria-label'),
            box?.querySelector('h1,h2,h3,[role=heading]')?.innerText?.slice(0, 200),
        ]);
    };
    if (!allowed(location.href)) return { error: 'The agent cannot use this address.' };
    if (action === 'scroll') {
        const move = (box) => {
            const before = box.scrollTop;
            box.scrollBy({ top: args.pixels, behavior: 'instant' });
            return box.scrollTop !== before;
        };
        let box = document.scrollingElement ?? document.documentElement;
        if (!move(box)) {
            // App layouts often scroll a pane instead of the document.
            const inner = [];
            for (let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); el; el = el.parentElement)
                inner.push(el);
            box = inner.find((el) => el !== box && el.scrollHeight > el.clientHeight + 1 && move(el)) ?? box;
        }
        const top = Math.round(box.scrollTop);
        return { ok: true, top, ...(top + box.clientHeight >= box.scrollHeight - 1 && { end: true }) };
    }
    let read = globalThis.__develateRead;
    if (action === 'read_page') {
        // Ids stay with their elements while the address stays the same, so live pages keep them usable.
        if (read?.grant !== grant || read.expected !== expected) {
            read?.release();
            const release = () => {
                read.refs.clear();
                if (globalThis.__develateRead === read) delete globalThis.__develateRead;
                removeEventListener('pagehide', release);
            };
            const id = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
            read = { grant, expected, release, id, next: 0, refs: new Map(), known: new WeakMap() };
            globalThis.__develateRead = read;
            addEventListener('pagehide', release);
        }
        read.refs.clear();
        const query = args.query?.toLowerCase();
        const found = [
            ...document.querySelectorAll(
                'a[href],button,input,textarea,select,summary,[contenteditable=""],[contenteditable=true],' +
                    ['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'textbox']
                        .map((role) => `[role=${role}]`)
                        .join(),
            ),
        ].slice(0, 4000);
        // Controls on screen come first, so scrolling reaches the rest of a long page.
        const near = new Set(
            found.filter((el) => [...el.getClientRects()].some((r) => r.bottom > 0 && r.top < innerHeight)),
        );
        const controls = [];
        let size = 0;
        let truncated = false;
        for (const el of [...near, ...found.filter((el) => !near.has(el))]) {
            if (!visible(el) || sensitive(el) || el.matches(':disabled,[aria-disabled=true]')) continue;
            const item = { ref: '', label: label(el), type: kind(el) };
            if (query && !(item.label + ' ' + item.type).toLowerCase().includes(query)) continue;
            if (controls.length >= 60 || size > 16000) {
                truncated = true;
                break;
            }
            if (!read.known.has(el)) read.known.set(el, read.id + '-' + read.next++);
            item.ref = read.known.get(el);
            read.refs.set(item.ref, { el, identity: identity(el) });
            if (el.localName === 'select')
                item.options = [...el.options].slice(0, 24).map((o) => o.label.slice(0, 64));
            if (el.matches('input[type=checkbox],input[type=radio]')) item.checked = el.checked;
            else if (el.hasAttribute('aria-checked')) item.checked = el.getAttribute('aria-checked') === 'true';
            if (el.hasAttribute('aria-expanded')) item.expanded = el.getAttribute('aria-expanded') === 'true';
            if (el.getAttribute('aria-selected') === 'true') item.selected = true;
            size += JSON.stringify(item).length;
            controls.push(item);
        }
        const text = [];
        let visited = 0;
        // A query searches further than a plain read returns.
        let remaining = query ? 400000 : 12000;
        const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
            if (remaining <= 1 || visited++ >= 25000) {
                truncated = true;
                break;
            }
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
        let content = text.join(' ');
        if (query) {
            const all = content;
            const lower = all.toLowerCase();
            const parts = [];
            for (let at = lower.indexOf(query); at >= 0 && parts.length < 12; ) {
                const end = Math.min(all.length, at + query.length + 300);
                parts.push(all.slice(Math.max(0, at - 200), end));
                at = lower.indexOf(query, end);
            }
            content = parts.join(' … ');
        }
        return { text: content, controls, ...(truncated && { truncated: true }) };
    }
    const known = read?.grant === grant && read.expected === expected && read.refs.get(args.ref);
    const el = known?.el;
    if (!el || !visible(el) || identity(el) !== known.identity) return stale;
    if (sensitive(el)) return { error: 'This control requires the user.' };
    if (el.matches(':disabled,[aria-disabled=true]')) return { error: 'This control is disabled.' };
    const reveal = () => {
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    if (action === 'click') {
        if (el.querySelector('input[type=file i],input[type=password i]'))
            return { error: 'This control requires the user.' };
        const link = el.closest('a[href]');
        if (
            (link && !allowed(link.href)) ||
            (el.form && !allowed(el.getAttribute('formaction') || el.form.action || location.href))
        )
            return { error: 'The agent cannot use the address behind this control.' };
        reveal();
        const r = el.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, composed: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
        const pointer = (type, buttons = 0) =>
            el.dispatchEvent(new PointerEvent(type, { ...at, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        const mouse = (type, buttons = 0) => el.dispatchEvent(new MouseEvent(type, { ...at, buttons, detail: buttons || type === 'mouseup' ? 1 : 0 }));
        // Menus and custom controls often react to the press rather than to the click.
        pointer('pointerover');
        mouse('mouseover');
        pointer('pointermove');
        mouse('mousemove');
        pointer('pointerdown', 1);
        if (mouse('mousedown', 1)) el.focus({ preventScroll: true });
        pointer('pointerup');
        mouse('mouseup');
        if (!el.isConnected) return { ok: true };
        // The browser would show a new tab to the user. Hand its address back to open it behind theirs.
        let open;
        const intercept = (event) => {
            const anchor = event.composedPath().find((node) => node.localName === 'a' && node.href);
            const name = (anchor?.target || document.querySelector('base[target]')?.target || '').toLowerCase();
            if (event.defaultPrevented || !anchor || ['', '_self', '_top', '_parent'].includes(name)) return;
            event.preventDefault();
            open = anchor.href;
        };
        addEventListener('click', intercept);
        el.click();
        removeEventListener('click', intercept);
        return open ? { ok: true, open } : { ok: true };
    }
    const changed = () => {
        el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const pickers = ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'];
    if (action === 'fill' && editable(el)) {
        reveal();
        el.focus({ preventScroll: true });
        getSelection().selectAllChildren(el);
        // Rich text editors keep their own model and follow this command, not changes to their elements.
        if (!document.execCommand(args.value ? 'insertText' : 'delete', false, args.value))
            return { error: 'This editor did not accept the text.' };
    } else if (
        action === 'fill' &&
        el.matches('input,textarea') &&
        ['text', 'search', 'email', 'tel', 'url', 'number', 'textarea', ...pickers].includes(el.type) &&
        !el.readOnly
    ) {
        reveal();
        el.focus({ preventScroll: true });
        const before = el.value;
        el.value = args.value;
        if (args.value && [...pickers, 'number'].includes(el.type) && !el.value) {
            el.value = before;
            return { error: `Use the format of a ${el.type} input, such as 2026-01-31 for a date.` };
        }
        changed();
    } else if (action === 'select' && el.localName === 'select') {
        const option = [...el.options].find((o) => o.label === args.value && !o.matches(':disabled'));
        if (!option) return { error: 'Choose an available option by label.' };
        el.selectedIndex = option.index;
        changed();
    } else return { error: 'Unsupported control.' };
    return { ok: true };
}
