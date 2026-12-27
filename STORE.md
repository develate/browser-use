# develate Code Browser Use

## Store listing

**Short description**

Share a Chromium profile with a desktop develate Code thread to read pages and use visible website controls.

**Description**

Work with your coding agent in the browser you already use. Ask it to check a local development page, read an open tab, or test a form. It can open tabs, follow links, navigate, scroll, type into ordinary fields and choose options. It works in background tabs, so you can keep browsing in yours. The extension works with the sessions already signed in to your profile.

Requires develate Code desktop on macOS ARM64 or Linux x64, a configured agent provider, and Chrome or Chromium 120 or later. Pair one profile in Settings → Browser Use and allow website access. Browser starts off in every thread. Turn it on for direct desktop messages in Auto or Full access with Plan off. One turn at a time can share the profile.

The selected agent provider receives requested observations, which can include private information on signed-in sites. Replies may quote or summarize that information. The agent can click and edit forms without another prompt. Use a separate profile if you want to keep other tabs private. Handle sign-ins and file selection yourself.

Look for the ON badge or desktop sharing banner. Choose Stop sharing in either place to end access and turn Browser off in that thread. You can also disconnect the profile in Settings.

## Single purpose and permission rationale

The extension gives one authorized desktop agent turn access to ordinary web tabs and their visible controls.

| Permission | Why the extension needs it |
| --- | --- |
| nativeMessaging | Exchange requests and observations with the paired desktop app through the installed [Native Messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging). The host restricts connections to the extension ID. |
| scripting | Run bundled code on demand in the top frame to read rendered text, identify controls and perform the requested interaction. |
| storage | Keep a random pairing credential in local extension storage so the profile can reconnect after a restart. |
| Optional HTTP and HTTPS host access | Read tab titles and addresses and interact with existing and newly opened pages across sites, including local development servers. The popup requests both patterns together from a user click using the [permissions API](https://developer.chrome.com/docs/extensions/reference/api/permissions). Chromium site restrictions still apply. |

No dedicated tabs, history, cookies, downloads, debugger or file access permission is requested. All extension code ships in the ZIP. Agent messages select among eight predefined operations. There is no tool for executing supplied JavaScript.

## Background behaviour

* Opened tabs, and links that ask for a new tab, load behind the current one. The extension never activates a tab or focuses a window.
* Requests to different tabs run side by side, up to eight at once. Each tab handles its requests in order.
* Requests wait for loading pages and reload tabs that Chromium unloaded. Tabs in use are kept from being unloaded until sharing ends.
* Control references survive page updates. A reference is refused once its control, label, link target, surrounding row, dialog or heading, or the page address changed, so a reused button never acts on something else.
* Actions are never repeated automatically. Errors say whether an action may have run.

## Privacy disclosure

Browser Use processes data only to perform the browser work you request and maintain the connection you select. Website access covers normal HTTP and HTTPS tabs in the paired profile, including background tabs. Incognito windows, browser pages and desktop runtime endpoints are excluded. Granting site permission alone does not start sharing.

* When a turn requests the tab list, the extension can send up to 60 tab titles and addresses, omitting address query strings and fragments, and which tab is in front in each window. Reading a page can send up to 12,000 characters of rendered text and up to 60 labeled controls, including choices and check states. Opening, navigating and following links report the title and address of the resulting page in the same form. Visible content can contain personal, financial, health or other sensitive information. The extension skips password and file inputs. It cannot recognize every sensitive item in ordinary page text.
* The extension sends observations through a local relay to develate Code and the agent provider selected for the turn. The provider can receive browsing activity and website content. Actions can send typed or selected values to the site and can change data using the signed-in account. Browser Use has no separate analytics service. Extension data is never sold or used for advertising.
* The extension stores its pairing credential locally. The desktop stores a credential hash, a profile identifier, local thread preferences and temporary authorization data. Browser activity records keep action and outcome metadata. Raw browser tool arguments and results are removed from client activity before logging, sync and hooks. Agent replies may contain information read in the browser and are handled like other thread messages, including configured sync and hooks. Provider sessions and saved conversations follow the selected provider's and desktop app's retention settings.
* Stop sharing ends the current grant and turns off Browser in the thread. It cannot undo completed actions or recall observations already delivered. Completion, cancellation, connection loss, an ineligible mode change and desktop shutdown end the grant. Reconnecting does not resume a turn. Disconnect in desktop Settings to invalidate the pairing and clear its thread choices. An offline extension clears its invalid credential when it reconnects. Remove site access in Chromium's extension settings or uninstall the extension to clear local extension data. Manage saved messages in the desktop app and provider account.

Use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

## Reviewer walkthrough

Use a disposable regular profile, the matching desktop build and a configured test agent account. Keep private tabs closed. The supplied fixture needs no website account and sends no form data to a server.

1. From this repository run `python3 -m http.server 5173 --bind 127.0.0.1 --directory tests`. Open `http://127.0.0.1:5173/form.html` in the test profile.
2. Launch desktop and install the extension in that profile. For unpacked testing use Developer mode → Load unpacked → `dist/extension` with the matching development desktop. For Store review use the Store item and the desktop built for its ID.
3. In desktop Settings → Browser Use choose **Show pairing code**. Enter the eight digits in the extension and choose **Connect**. The code is single-use, lasts two minutes and permits five attempts. A successful new pairing replaces the previous profile. If the host is missing, choose **Repair connection** and reopen the popup. For a version mismatch update both components first.
4. Verify the missing permission status. Click **Allow website access** and accept the browser prompt. Both surfaces should report **Connected**. Confirm that a new thread starts with Browser off.
5. Select Auto, leave Plan off, enable **Browser** and send the following directly from the desktop composer.

   > Use Browser to find the open Browser Use review tab and read the review marker. Open http://127.0.0.1:5173/form.html?new in another tab, navigate that tab to http://127.0.0.1:5173/form.html?test and read it. Enter Robin for Nickname, choose Green, click Preview, read the result and scroll down. Leave the tabs open.

6. Expect marker 4827 and “Robin chose Green”. Verify the active badge and banner during the turn, and that both clear on completion. Start another turn and choose **Stop sharing** while it is active. The thread switch should turn off and subsequent browser operations should fail. Repeat from the other surface.
7. Re-enable Browser and try Plan and Ask. Browser should be paused. A queued or scheduled message also gets no browser tools. Restart the browser during sharing and check that only a fresh eligible send can use it again. Revoke website access and confirm operations stop. Disconnect in Settings and remove the test extension when done.

## Reproducible build and release

Use sibling checkouts of `browser-use` and `code-client`, Node.js 22, Go 1.22 or later, and Info-ZIP. Run from `browser-use`.

```sh
go test ./...
node --test
node build.mjs --stage
unzip -t dist/browser-use-1.1.0.zip
shasum -a 256 dist/browser-use-1.1.0.zip
```

The build archives a sorted allowlist with fixed permissions and UTC timestamps and strips ZIP extra fields. Repeat with the same tools and compare hashes. Only the unpacked copy receives a public key. Its development ID is `obegmficcbjclofpfhpmlmflmledanff`. The Store ZIP contains neither that key nor the native host, reviewer fixture or tests.

The build cross-compiles standard-library relays for macOS ARM64 and Linux x64 with the extension origin and manifest version embedded. Output defaults to `dist/native`. With `--stage`, both binaries and `identity.json` go into `../code-client/resources/native/browser-use`. The client's `composer native:dev` stages development assets. At launch the client installs the relay under `~/.develate-browser` and writes per-user browser manifests outside the app bundle, so AppImage mount paths can change.

1. Create a draft Store item with the ZIP in a separate authorized release step. Copy the [Store-assigned public key](https://developer.chrome.com/docs/extensions/reference/manifest/key) from Package → View public key. Set `DEVELATE_BROWSER_STORE_KEY` to the base64 body without PEM headers. Use only a public key.
2. Run `node build.mjs --stage --production`. Confirm the origin in the staged identity matches the dashboard ID. Production staging rejects a missing key or the development key. Keep that environment variable set for `composer native:build` and the Linux release workflow. The desktop accepts an extension with the same major version, starting with the desktop release that ships 1.1.0. Older desktops accept only their own version, so release the desktop before a new extension.
3. Test the matching packaged desktop builds and Store identity using the walkthrough above. Publish the privacy disclosure at an accessible URL, enter the support contact, review the data-use declarations and attach screenshots, reviewer builds, fixture and any required test account instructions in the dashboard.
4. Submit for review and publish only as separately authorized release steps.
