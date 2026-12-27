import { session, permitted, Refusal } from './browser.js';

let port, current, reconnect;
let status = 'Disconnected';
const version = chrome.runtime.getManifest().version;
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

function display(message, grant = null) {
    if (grant !== current?.grant) {
        current?.end();
        current = grant ? session(grant) : null;
    }
    status = message;
    chrome.action.setBadgeBackgroundColor({ color: '#af3327' });
    chrome.action.setBadgeText({ text: current ? 'ON' : '' });
    chrome.action.setTitle({ title: current ? 'Browser sharing active' : 'Browser Use' });
    chrome.runtime.sendMessage({ changed: true }).catch(() => {});
}

async function connect(code) {
    clearTimeout(reconnect);
    if (port && !code) return;
    const { credential } = await chrome.storage.local.get('credential');
    if (!credential && !code) return;
    if (port && !code) return;
    port?.disconnect();
    display('Connecting…');
    const channel = (port = chrome.runtime.connectNative('com.develate.browser'));
    let rejection;
    channel.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (channel !== port) return;
        port = null;
        display(rejection || 'Disconnected. Open desktop Settings to connect or repair.');
        reconnect = setTimeout(() => connect(), 10000);
    });
    channel.onMessage.addListener(async (message) => {
        if (port !== channel) return;
        if (message.v !== 1) return display('Incompatible version');
        if (message.kind === 'forget') {
            rejection = 'Disconnected';
            await chrome.storage.local.remove('credential');
            if (!port || port === channel) display(rejection);
            return;
        }
        if (message.kind === 'state') {
            if (['Invalid or expired code', 'Incompatible version'].includes(message.status))
                rejection = message.status;
            display(message.status, message.grant);
            if (message.credential) await chrome.storage.local.set({ credential: message.credential });
            return;
        }
        const scope = current;
        if (message.kind !== 'call' || !scope || scope.grant !== message.grant) return;
        let result;
        try {
            result = await scope.run(message);
        } catch (error) {
            result = {
                error:
                    error instanceof Refusal
                        ? error.message
                        : 'The browser could not complete this. Read the page before repeating an action.',
            };
        }
        if (port === channel && current === scope && Date.now() < message.deadline) {
            channel.postMessage({ v: 1, kind: 'reply', id: message.id, result });
        }
    });
    const access = await permitted();
    if (channel === port) channel.postMessage({ v: 1, kind: 'hello', version, code, credential, access });
}

async function accessChanged() {
    const access = await permitted();
    if (!access) display('Allow website access');
    port?.postMessage({ v: 1, kind: 'access', access });
}
chrome.permissions.onAdded.addListener(accessChanged);
chrome.permissions.onRemoved.addListener(accessChanged);
chrome.runtime.onStartup.addListener(() => connect());
chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (message.kind === 'connect') connect(message.code);
    if (message.kind === 'stop' && current) {
        port?.postMessage({ v: 1, kind: 'stop', grant: current.grant });
        display('Sharing stopped');
    }
    if (message.kind === 'status') {
        respond({ status, active: Boolean(current) });
    }
});
connect();
