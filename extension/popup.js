import { origins, permitted } from './browser.js';
const get = (s) => document.querySelector(s);
const send = (kind, code) => chrome.runtime.sendMessage({ kind, code });
async function refresh() {
    const { status, active } = await send('status');
    get('#status').textContent = status;
    get('#stop').hidden = !active;
    get('form').hidden = active || ['Connected', 'Allow website access', 'Sharing stopped'].includes(status);
    get('#allow').hidden = await permitted();
}
get('form').onsubmit = (e) => {
    e.preventDefault();
    send('connect', get('input').value);
    get('input').value = '';
};
get('#allow').onclick = () => chrome.permissions.request({ origins }).then(refresh);
get('#stop').onclick = () => send('stop');
chrome.runtime.onMessage.addListener(refresh);
refresh();
