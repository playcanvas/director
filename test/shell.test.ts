// the viewer shell around a live app: comment mode, keys and focus, what it says of the agent, its states and layout
// first, so the director folder is the test's own before chrome.ts loads the server
import './home.ts';
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { chrome, launch } from './chrome.ts';
import { temp } from './temp.ts';

const { startDaemon } = await import('../plugins/playcanvas-director/server/daemon.ts');
const S = await import('../plugins/playcanvas-director/server/store.ts');

const REPO = join(import.meta.dirname, '..');

// set to a folder, each state a test changes is captured there
const SHOTS = process.env.SHELL_SHOTS;

const TOOLS = "globalThis[Symbol.for('playcanvas.director')].tools";
const MOUNTED = 'document.querySelector("canvas")?.dataset.directorTools === ""';
const tool = (id: string) => `document.querySelector('.tools-bar [data-id="${id}"]')`;
const MODE = "document.querySelector('.bar .mode')";
const PAUSED = `${TOOLS}.paused()`;
const ACTIVE = 'document.activeElement';
const centre = (q: string) =>
    `(() => { const r = ${q}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
const toasts = '[...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | ")';

// the contrast of the viewer's text colours, from its tokens as the theme sets them
const CONTRAST = `(() => {
    const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const parse = (c) => (c.startsWith('#') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(1) : c.match(/[\\d.]+/g).map(Number));
    const over = (f, b) => f.slice(0, 3).map((v, i) => v * f[3] + b[i] * (1 - f[3]));
    const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const t = Object.fromEntries(['bg', 'surface', 'sunken', 'bar', 'muted', 'faint', 'accent', 'accent-hover', 'on-accent', 'play-dim'].map((n) => [n, parse(css('--' + n))]));
    const dim = (c) => over(t['play-dim'], c);
    return {
        faintOnBg: ratio(t.faint, t.bg),
        faintOnSurface: ratio(t.faint, t.surface),
        faintOnSunken: ratio(t.faint, t.sunken),
        onAccent: ratio(t['on-accent'], t.accent),
        onAccentHover: ratio(t['on-accent'], t['accent-hover']),
        accentOnSurface: ratio(t.accent, t.surface),
        mutedWhilePlaying: ratio(dim(t.muted), dim(t.bar))
    };
})()`;

// every text the shell shows, with the contrast it has: its colour and each background under it, through the
// opacity of what holds it and the dim over the header, strip and comments while the app plays. a toast fading in
// or out is passed over
// a theme switch eases colours over 0.12s, which a busy runner may not have drawn by the time it is read
const AUDIT = `(() => {
    for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
    const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) { const k = c.match(/color\\(srgb ([^)]+)\\)/); if (!k) return [0, 0, 0, 0]; const p = k[1].split(/[ /]+/).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1]; } const p = m[1].split(/[, /]+/).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
    const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
    const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const bgOf = (e) => { const stack = []; for (let n = e; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] === 1) break; } } let out = parse(getComputedStyle(document.documentElement).backgroundColor); for (const c of stack.reverse()) out = over(c, out); return out; };
    const playing = document.body.classList.contains('playing');
    const out = [];
    for (const e of document.querySelectorAll('.bar *, .tools-bar *, aside.panel *, .draft-pop *, .toast, .offline, .tip, .live-state')) {
        const cs = getComputedStyle(e);
        if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !e.getClientRects().length || cs.visibility === 'hidden' || e.classList.contains('sr-only') || (e.classList.contains('toast') && cs.opacity !== '1')) continue;
        let op = 1;
        for (let n = e; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
        const bg = bgOf(e);
        const c = parse(cs.color);
        const fg = over([c[0], c[1], c[2], c[3] * op], bg);
        const host = playing && !e.closest('[data-id="play"]') && e.closest('.bar, .tools-bar, aside.panel');
        const dim = host ? parse(getComputedStyle(host, '::after').backgroundColor) : [0, 0, 0, 0];
        out.push({ k: Math.round(ratio(over(dim, fg), over(dim, bg)) * 100) / 100, text: e.textContent.trim().slice(0, 30), cls: e.tagName + '.' + e.className, disabled: !!e.closest('[aria-disabled="true"], :disabled'), dimmed: dim[3] > 0 });
    }
    return out.sort((a, b) => a.k - b.k);
})()`;

describe('the viewer shell', { skip: !chrome && 'no Chrome' }, () => {
    let d: Awaited<ReturnType<typeof startDaemon>>;
    let b: Awaited<ReturnType<typeof launch>>;
    let root: string;
    let app: string;
    const servers: Server[] = [];

    const agent = (method: string, path: string, body?: unknown) =>
        fetch(`http://127.0.0.1:${d.port}${path}`, {
            method,
            headers: { authorization: `Bearer ${d.token}` },
            body: body === undefined ? undefined : JSON.stringify(body)
        }).then((r) => r.json());
    const attach = async (url: string) =>
        (await agent('POST', '/_agent/publish', { title: 'Game', live: { url, root } })) as { id: string; url: string };
    const frameOrigin = (id: string) => `http://${id}.localhost:${d.port}`;
    const serve = async (port = 0) => {
        const { default: express } = await import('express');
        const srv = express().use(express.static(root)).listen(port, '127.0.0.1');
        await new Promise((r) => srv.once('listening', r));
        servers.push(srv);
        return srv;
    };
    const freePort = () =>
        new Promise<number>((ok) => {
            const s = createServer().listen(0, '127.0.0.1', () => {
                const p = (s.address() as AddressInfo).port;
                s.close(() => ok(p));
            });
        });
    const shot = async (page: any, name: string) => {
        if (!SHOTS) {
            return;
        }
        mkdirSync(SHOTS, { recursive: true });
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
    };

    // the viewer on a stage of the fixture app, its tools mounted and their strip shown
    const view = async (query: string, size = { width: 1200, height: 800 }) => {
        const s = await attach(`${app}/script.html?${query}`);
        const v = await b.open(s.url, size);
        const f = await v.frame(`${frameOrigin(s.id)}/script.html`);
        await f.until(MOUNTED);
        await v.until(`!document.querySelector('.tools-bar').hidden && ${tool('play')}.getAttribute('aria-pressed')`);
        return { s, v, f };
    };
    const pause = async (v: any, f: any) => {
        if (!(await f.evaluate(PAUSED))) {
            await v.evaluate(`${tool('play')}.click()`);
        }
        await f.until(PAUSED);
        await v.until("!document.body.classList.contains('playing')");
        await f.until("!!app.root.findByPath('DirectorCamera')?.enabled");
    };
    const key = (v: any, k: string, code: string, vk: number, extra: object = {}) =>
        v.key(k, code, { windowsVirtualKeyCode: vk, ...extra });
    const MOD = process.platform === 'darwin' ? 4 : 2;

    // a thread as the viewer posts one, and the list of them drawn
    const post = (v: any, id: string, text: string, toAgent = false) =>
        v.evaluate(
            `fetch('/api/s/${id}/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: ${JSON.stringify(text)}, toAgent: ${toAgent} }) }).then((r) => r.json())`
        ) as Promise<{ id: string }>;
    const card = (tid: string) => `document.querySelector('.thread[data-tid="${tid}"]')`;
    const act = (tid: string, label: string) =>
        `[...${card(tid)}.querySelectorAll('.actions button')].find((x) => x.textContent === ${JSON.stringify(label)} || x.getAttribute('aria-label') === ${JSON.stringify(label)})`;
    const PANEL = 'document.querySelector(\'.bar [aria-label^="Toggle comments"]\')';
    const INSPECT = 'document.querySelector(\'.bar [aria-label="Inspector"]\')';

    // a header button's sidebar, opened or closed
    const sidebar = async (v: any, btn: string, cls: string, on: boolean) => {
        await v.until(`${btn} && !${btn}.hidden`);
        if ((await v.evaluate(`document.body.classList.contains('${cls}')`)) !== on) {
            await v.evaluate(`${btn}.click()`);
        }
        await v.until(`document.body.classList.contains('${cls}') === ${on}`);
    };

    // an edit of the person's, as the scene tools keep one
    const edit = async (id: string, path: string, pos: number[]) => {
        const { docIdOf } = await import(
            pathToFileURL(join(REPO, 'plugins', 'playcanvas-director', 'web', 'live', 'core.mjs')).href
        );
        await agent('POST', `/_agent/s/${id}/db`, {
            verb: 'batch',
            args: {
                writes: [
                    {
                        op: 'set',
                        collection: 'edits',
                        doc_id: docIdOf(path),
                        data: { path, pos, rot: [0, 0, 0], scale: [1, 1, 1] }
                    }
                ]
            }
        });
    };

    before(async () => {
        d = await startDaemon({ port: 0 });
        b = await launch();
        root = temp('director-shell-');
        cpSync(join(import.meta.dirname, 'fixtures', 'live', 'pc'), root, { recursive: true });
        copyFileSync(join(REPO, 'node_modules', 'playcanvas', 'build', 'playcanvas.js'), join(root, 'playcanvas.js'));
        writeFileSync(join(root, 'plain.html'), '<!doctype html>\n<title>Plain</title>\n<p id="m">no app here</p>\n');
        app = `http://127.0.0.1:${((await serve()).address() as AddressInfo).port}`;
    });
    after(async () => {
        for (const s of servers) {
            s.closeAllConnections();
            await new Promise((r) => s.close(r));
        }
        await b.close();
        await d.close();
    });

    test('the chosen theme is set by a script that runs before the page is drawn', async () => {
        const g = await b.open(`http://localhost:${d.port}/stages`);
        await g.until('!!document.querySelector("#app").firstChild');
        assert.deepEqual(await g.evaluate('[...document.scripts].map((x) => [x.getAttribute("src"), x.type])'), [
            ['/_static/theme.js', ''],
            ['/_static/viewer.js', 'module']
        ]);

        // on its own, it sets what was chosen and leaves the system's theme alone
        const run = (theme: string | null) =>
            g.evaluate(
                `new Promise((ok) => { ${theme ? `localStorage.setItem('director.theme', '${theme}')` : "localStorage.removeItem('director.theme')"}; delete document.documentElement.dataset.theme; const x = Object.assign(document.createElement('script'), { src: '/_static/theme.js', onload: () => ok(document.documentElement.dataset.theme ?? null) }); document.head.append(x); })`
            );
        assert.deepEqual(
            [await run('dark'), await run('light'), await run('system'), await run(null)],
            ['dark', 'light', null, null]
        );
        await g.close();
    });

    test('an empty gallery tells the person what to ask their agent', async () => {
        const g = await b.open(`http://localhost:${d.port}/stages`);
        await g.until('!!document.querySelector(".notice")');
        const text = await g.evaluate<string>('document.querySelector(".notice").textContent');
        assert.match(text, /Ask your coding agent/);
        assert.doesNotMatch(text, /Director tool/);
        await shot(g, '09-gallery-empty');
        await g.close();
    });

    test('a comment started while playing pauses the app, and the control that pauses reads as Pause', async () => {
        const { v, f } = await view('mode');
        await v.until(
            `${tool('play')}.getAttribute('aria-pressed') === 'true' && document.body.classList.contains('playing')`
        );

        // playing, the play control shows the pause icon and says Pause
        assert.match(await v.evaluate<string>(`${tool('play')}.getAttribute('aria-label')`), /^Pause/);
        const icons = `[...${tool('play')}.querySelectorAll('svg')].map((x) => [x.firstChild.getAttribute('d'), getComputedStyle(x).display !== 'none'])`;
        assert.deepEqual(await v.evaluate(icons), [
            ['M6 4v16l14-8z', false],
            ['M7 4v16M17 4v16', true]
        ]);

        // the header and strip stay readable under the dim, in both themes
        for (const theme of ['light', 'dark']) {
            await v.evaluate(`document.querySelector('.seg-btn[aria-label="${theme} theme"]').click()`);
            const c = await v.evaluate<Record<string, number>>(CONTRAST);
            assert.ok(c.mutedWhilePlaying >= 4.5, `${theme}: muted text while playing is ${c.mutedWhilePlaying}:1`);
            await new Promise((r) => setTimeout(r, 400));
            await shot(v, `01-playing-${theme}`);
        }

        // C, with the viewer's keyboard: the app pauses and the mode is on
        const [tx, ty] = await v.evaluate<number[]>(centre("document.querySelector('.title')"));
        await v.click(tx, ty);
        assert.equal(await v.evaluate(`${MODE}.getAttribute('aria-disabled')`), null, 'the button is never off');
        assert.match(await v.evaluate<string>(`${MODE}.title || ${MODE}.dataset.tip`), /pauses the app/);
        await key(v, 'c', 'KeyC', 67);
        await f.until(PAUSED);
        await v.until(
            `${MODE}.getAttribute('aria-pressed') === 'true' && !document.body.classList.contains('playing')`
        );
        assert.match(await v.evaluate<string>(`${tool('play')}.getAttribute('aria-label')`), /^Play/);
        assert.deepEqual(
            (await v.evaluate<[string, boolean][]>(icons)).map((x) => x[1]),
            [true, false]
        );

        // on a live app the hints speak of entities and the app, not elements and a page
        const hints = await v.evaluate<string>(
            "[document.querySelector('.mode-hint').textContent, document.querySelector('.threads .hint').textContent].join(' ')"
        );
        assert.match(hints, /Click an entity or drag across an area/);
        assert.match(hints, /an entity in the app/);
        assert.doesNotMatch(hints, /element|page/);
        await shot(v, '01-comment-mode');

        // playing again leaves the mode
        await v.evaluate(`${tool('play')}.click()`);
        await f.until(`!${PAUSED}`);
        await v.until(
            `${MODE}.getAttribute('aria-pressed') === 'false' && document.body.classList.contains('playing')`
        );

        // the header's button does the same
        await v.evaluate(`${MODE}.click()`);
        await f.until(PAUSED);
        await v.until(`${MODE}.getAttribute('aria-pressed') === 'true'`);
        await v.evaluate(`${MODE}.click()`);
        await v.evaluate(`${tool('play')}.click()`);
        await f.until(`!${PAUSED}`);
        await v.until("document.body.classList.contains('playing')");

        // and the empty comments panel's
        await v.until("!!document.querySelector('.empty .btn')");
        assert.equal(await v.evaluate("document.querySelector('.empty .btn').textContent"), 'Comment on the app');
        await v.evaluate("document.querySelector('.empty .btn').click()");
        await f.until(PAUSED);
        await v.until(`${MODE}.getAttribute('aria-pressed') === 'true'`);
        await v.close();
    });

    test('the viewer says where a comment sent to the agent stands, and what the agent did with it', async () => {
        const { s, v } = await view('agent');
        await v.evaluate(
            "document.querySelector('.bar [aria-label=\"Toggle comments\"]').getAttribute('aria-pressed') === 'true' || document.querySelector('.bar [aria-label=\"Toggle comments\"]').click()"
        );

        // no session is linked: the presence circle is a Tab stop that names itself and shows its detail
        const presence = "document.querySelector('.presence')";
        assert.equal(await v.evaluate(`${presence}.dataset.state`), 'none');
        assert.equal(await v.evaluate(`${presence}.tabIndex`), 0);
        assert.match(
            await v.evaluate<string>(`${presence}.getAttribute('aria-label')`),
            /No agent session.*stage’s URL/
        );
        await v.evaluate('document.querySelector(\'.bar [aria-label="Open in new tab"]\').focus()');
        await key(v, 'Tab', 'Tab', 9);
        assert.equal(await v.evaluate(`${ACTIVE} === ${presence}`), true);
        await v.until(
            "!document.querySelector('.tip').hidden && /No agent session/.test(document.querySelector('.tip').textContent)"
        );
        await shot(v, '03-presence-tip');

        // sent with no session, a comment is said to be queued, and how to link one
        const a = await post(v, s.id, 'make the ball red');
        await v.until(`!!${card(a.id)}`);
        assert.equal(await v.evaluate(`${card(a.id)}.querySelector('.actions.confirm') === null`), true);
        await v.evaluate(`${act(a.id, 'Send to Agent')}.click()`);
        await v.until(`/Queued for the agent: no session is linked.*stage’s URL/.test(${toasts})`);
        await shot(v, '03-queued-toast');

        // with a session open but not watching, it arrives with the next message there
        await agent('POST', '/_agent/presence', { host: 424242, stages: [s.id] });
        await v.until(`${presence}.dataset.state === 'open'`);
        const w = await post(v, s.id, 'and the box blue');
        await v.until(`!!${card(w.id)}`);
        await v.evaluate(`${act(w.id, 'Send to Agent')}.click()`);
        await v.until(`/arrives with your next message/.test(${toasts})`);

        // a thread the agent is not on deletes plainly; Esc cancels and hands the keyboard back
        const plain = await post(v, s.id, 'a note to self');
        await v.until(`!!${card(plain.id)}`);
        await v.evaluate(`${act(plain.id, 'Delete thread')}.click()`);
        assert.equal(
            await v.evaluate(`${card(plain.id)}.querySelector('.actions.confirm span').textContent`),
            'Delete this thread?'
        );
        assert.equal(await v.evaluate(`${ACTIVE}.textContent`), 'Cancel');

        // a redraw of the list (another thread arriving) leaves the keyboard on it
        const other = await post(v, s.id, 'another note');
        await v.until(`!!${card(other.id)}`);
        assert.equal(await v.evaluate(`${ACTIVE}.textContent`), 'Cancel');
        await key(v, 'Escape', 'Escape', 27);
        await v.until(`${card(plain.id)}.querySelector('.actions.confirm') === null`);
        await v.until(`${ACTIVE}.getAttribute('aria-label') === 'Delete thread'`);

        // one it is working on says the agent is told to revert
        const ask = S.threads(s.id)
            .find((t) => t.id === a.id)!
            .comments.at(-1)!;
        await agent('POST', `/_agent/s/${s.id}/comments/seen`, { comments: { [ask.id]: ask.to_agent_at } });
        await v.until(`/Working on it/.test(${card(a.id)}.textContent)`);
        await v.evaluate(`${act(a.id, 'Delete thread')}.click()`);
        assert.equal(
            await v.evaluate(`${card(a.id)}.querySelector('.actions.confirm span').textContent`),
            'Delete and tell the agent to revert its changes for it?'
        );
        await shot(v, '02-delete-working');
        await v.evaluate(
            `[...${card(a.id)}.querySelectorAll('.actions.confirm button')].find((x) => x.textContent === 'Cancel').click()`
        );

        // no reply in its working window: the request can be sent again
        const all = S.threads(s.id);
        const late = new Date(Date.now() - 11 * 60 * 1000).toISOString();
        for (const c of all.find((t) => t.id === w.id)!.comments) {
            Object.assign(c, { to_agent_at: late, delivered_at: late });
        }
        Object.assign(
            all.find((t) => t.id === w.id)!,
            { agent_seen_at: late }
        );
        S.saveThreads(s.id, all);
        await post(v, s.id, 'another note');
        await v.until(`/Hasn’t replied yet/.test(${card(w.id)}.textContent)`);
        await v.until(`!!${act(w.id, 'Send again')}`);
        await shot(v, '04-send-again');
        await v.evaluate(
            'window.calls = []; window.fetch = ((f) => (u, o) => (calls.push(`${o?.method} ${u}`), f(u, o)))(window.fetch)'
        );
        await v.evaluate(`${act(w.id, 'Send again')}.click()`);
        await v.until(`calls.includes('POST /api/s/${s.id}/comments/${w.id}/send')`);

        // the agent replies and resolves: a toast says so, and the thread stays with the open ones until looked at
        await v.evaluate(`${ACTIVE}.blur()`);
        await v.evaluate('document.querySelectorAll(".toast").forEach((t) => t.remove())');
        await agent('POST', `/_agent/s/${s.id}/comments/${a.id}/reply`, { text: 'Done: the ball is red.' });
        await agent('POST', `/_agent/s/${s.id}/comments/${a.id}/resolve`);
        await v.until(`/Agent .*replied to/.test(${toasts}) && /Agent .*resolved comment 1/.test(${toasts})`);
        await v.until(`/Resolved by Agent/.test(${card(a.id)}.textContent)`);
        assert.equal(
            await v.evaluate(`${card(a.id)}.closest('details') === null`),
            true,
            'still among the open threads'
        );
        await shot(v, '04-agent-resolved');
        // a hover a slow runner drops is sent again; a redraw meanwhile leaves the thread under the pointer
        const [cx, cy] = await v.evaluate<number[]>(centre(card(a.id)));
        for (let i = 0; i < 5 && !(await v.evaluate(`${card(a.id)}.matches(':hover')`)); i++) {
            await v.mouse('mouseMoved', cx + i, cy + i);
            await new Promise((r) => setTimeout(r, 300));
        }
        const extra = await post(v, s.id, 'one more note');
        await v.until(`!!${card(extra.id)}`);
        assert.equal(
            await v.evaluate(`${card(a.id)}.closest('details') === null`),
            true,
            'not moved from under the pointer'
        );
        const [bx, by] = await v.evaluate<number[]>(centre("document.querySelector('.title')"));
        await v.mouse('mouseMoved', bx, by);
        await v.until(`${card(a.id)}.closest('details.resolved-group') !== null`);

        // the keyboard on one holds it too, and it goes once focus has moved on, which the redraw keeps
        await agent('POST', `/_agent/s/${s.id}/comments/${w.id}/resolve`);
        await v.until(`/Resolved by Agent/.test(${card(w.id)}.textContent)`);
        await v.evaluate(`${act(w.id, 'Reopen')}.focus()`);
        const third = await post(v, s.id, 'a third note');
        await v.until(`!!${card(third.id)}`);
        assert.equal(await v.evaluate(`${card(w.id)}.closest('details') === null`), true, 'held by the keyboard');
        assert.equal(await v.evaluate(`${ACTIVE} === ${act(w.id, 'Reopen')}`), true);
        await v.evaluate(`${act(plain.id, 'Delete thread')}.focus()`);
        await v.until(`${card(w.id)}.closest('details.resolved-group') !== null`);
        assert.equal(await v.evaluate(`${ACTIVE} === ${act(plain.id, 'Delete thread')}`), true);

        // and a reload keeps it seen
        await v.send('Page.reload');
        await v.until(`!!${card(a.id)} && ${card(a.id)}.closest('details.resolved-group') !== null`);
        await v.close();
    });

    test('the editor keys reach a paused app from the viewer, but not from a field that types them', async () => {
        const { s, v, f } = await view('keys');
        await pause(v, f);
        await f.evaluate(`${TOOLS}.select([app.root.findByPath('Ball')])`);
        await v.until("document.querySelector('.tools-sel').textContent === '/Ball'");

        // a click in the sidebar leaves the keyboard with the viewer
        const t = await post(v, s.id, 'a thread to reply to');
        await v.until(`!!${card(t.id)}`);
        await v.until("document.body.classList.contains('panel-open')");
        const [hx, hy] = await v.evaluate<number[]>(centre("document.querySelector('.panel-head h2')"));
        await v.click(hx, hy);
        assert.equal(await v.evaluate(`${ACTIVE}.tagName`), 'BODY');

        // with nothing selected a tool key has nothing to act on, and the strip says so
        await f.evaluate(`${TOOLS}.select([])`);
        await v.until("document.querySelector('.tools-sel').textContent === ''");
        await key(v, '2', 'Digit2', 50);
        await v.until("document.querySelector('.tools-status').textContent === 'Select an entity first'", 3000);
        await shot(v, '18-select-first');
        await f.evaluate(`${TOOLS}.select([app.root.findByPath('Ball')])`);
        await v.until("document.querySelector('.tools-sel').textContent === '/Ball'");
        assert.equal(await v.evaluate("document.querySelector('.tools-status').textContent"), '');

        // 1/2/3 pick the gizmo, X its axes, G the grid
        const pressed = (id: string) => `${tool(id)}.getAttribute('aria-pressed') === 'true'`;
        await key(v, '2', 'Digit2', 50);
        await v.until(pressed('rotate'));
        await key(v, '3', 'Digit3', 51);
        await v.until(pressed('scale'));
        await key(v, '1', 'Digit1', 49);
        await v.until(pressed('translate'));
        const local = await v.evaluate<boolean>(pressed('space'));
        await key(v, 'x', 'KeyX', 88);
        await v.until(`${pressed('space')} === ${!local}`);
        const grid = await v.evaluate<boolean>(pressed('grid'));
        await key(v, 'g', 'KeyG', 71);
        await v.until(`${pressed('grid')} === ${!grid}`);

        // from a button too, which keeps the keyboard: it only uses Enter and Space
        await v.evaluate(`${tool('grid')}.focus()`);
        await key(v, '2', 'Digit2', 50);
        await v.until(pressed('rotate'));
        assert.equal(await v.evaluate(`${ACTIVE} === ${tool('grid')}`), true);

        // W flies the editor camera while it is held, and its release is passed on
        const at =
            "(() => { const p = app.root.findByPath('DirectorCamera').getPosition(); return [p.x, p.y, p.z]; })()";
        const from = await f.evaluate<number[]>(at);
        const moved = (p: number[]) => Math.hypot(...p.map((x, i) => x - from[i]));
        await v.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
        for (let i = 0; i < 100 && moved(await f.evaluate<number[]>(at)) < 0.2; i++) {
            await new Promise((r) => setTimeout(r, 50));
        }
        assert.ok(moved(await f.evaluate<number[]>(at)) >= 0.2, 'the camera flew');
        await v.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
        let last = await f.evaluate<number[]>(at);
        let still = false;
        for (let i = 0; i < 40 && !still; i++) {
            await new Promise((r) => setTimeout(r, 250));
            const now = await f.evaluate<number[]>(at);
            still = Math.hypot(...now.map((x, k) => x - last[k])) < 1e-4;
            last = now;
        }
        assert.ok(still, 'it stops once the key is let go');

        // ⌘Z is passed on with its modifier
        await f.evaluate(
            "globalThis[Symbol.for('playcanvas.director')].ours(() => addEventListener('keydown', (e) => (window.undos = (window.undos ?? 0) + Number((e.metaKey || e.ctrlKey) && e.code === 'KeyZ'))))"
        );
        await v.evaluate(`${ACTIVE}.blur()`);
        await key(v, 'z', 'KeyZ', 90, { modifiers: MOD });
        await f.until('window.undos === 1');

        // a key typed into a field stays there
        await v.evaluate(`${act(t.id, 'Reply')}.click()`);
        await v.until(`${ACTIVE}.tagName === 'TEXTAREA'`);
        const g2 = await v.evaluate<boolean>(pressed('grid'));
        await key(v, 'g', 'KeyG', 71);
        await key(v, '3', 'Digit3', 51);
        await new Promise((r) => setTimeout(r, 300));
        assert.equal(await v.evaluate(pressed('grid')), g2);
        assert.equal(await v.evaluate(pressed('rotate')), true);

        // Esc there closes the reply; with nothing left to close here, it deselects in the app
        await key(v, 'Escape', 'Escape', 27);
        await v.until(`!${card(t.id)}.querySelector('textarea')`);
        assert.equal(await v.evaluate("document.querySelector('.tools-sel').textContent"), '/Ball');
        await v.evaluate(`${ACTIVE}.blur()`);
        await key(v, 'Escape', 'Escape', 27);
        await v.until("document.querySelector('.tools-sel').textContent === ''");

        // the Inspector's frame passes them on too, but for those typed into its filter
        const side = "parent.frames['director-inspector']";
        const down = (on: string, n: number) =>
            f.evaluate(
                `${on}.dispatchEvent(new KeyboardEvent('keydown', { key: '${n}', code: 'Digit${n}', bubbles: true, composed: true }))`
            );
        await v.evaluate('document.querySelector(\'.bar [aria-label="Inspector"]\').click()');
        const field = `${side}.document.body.firstElementChild?.shadowRoot?.querySelector('input')`;
        await f.until(`!!${field}`);
        await f.evaluate(`${TOOLS}.select([app.root.findByPath('Ball')])`);
        await down(side, 3);
        await v.until(pressed('scale'));
        await down(field, 1);
        await new Promise((r) => setTimeout(r, 300));
        assert.equal(await v.evaluate(pressed('scale')), true);

        // and C starts a comment from there, but for one typed into its filter
        const c = (on: string) =>
            f.evaluate(
                `${on}.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', bubbles: true, composed: true }))`
            );
        await c(field);
        await new Promise((r) => setTimeout(r, 300));
        assert.equal(await v.evaluate(`${MODE}.getAttribute('aria-pressed')`), 'false');
        await c(side);
        await v.until(`${MODE}.getAttribute('aria-pressed') === 'true'`, 3000);
        await c(side);
        await v.until(`${MODE}.getAttribute('aria-pressed') === 'false'`);

        // and the play key plays and pauses from there
        const p = () =>
            f.evaluate(
                `${side}.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', metaKey: /Mac/.test(navigator.platform), ctrlKey: !/Mac/.test(navigator.platform), bubbles: true, cancelable: true }))`
            );
        await p();
        await f.until(`!${PAUSED}`);
        await p();
        await f.until(PAUSED);

        // playing, the keys are the app's own: nothing is passed on from here
        await v.evaluate(`${tool('play')}.click()`);
        await f.until(`!${PAUSED}`);
        await v.until("document.body.classList.contains('playing')");
        const heard = await f.evaluate<number>('heard.key');
        await v.click(hx, hy);
        await key(v, 'g', 'KeyG', 71);
        await new Promise((r) => setTimeout(r, 300));
        assert.equal(await f.evaluate('heard.key'), heard);
        await v.close();
    });

    test('with the keyboard alone: a tool keeps focus, Tab stays in the Discard confirm, and a confirm opens on Cancel', async () => {
        const { s, v, f } = await view('focus');
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);

        // Enter on a tool acts and leaves focus on it; a pointer click hands the keyboard to the app
        const lit = `${tool('grid')}.getAttribute('aria-pressed') === 'true'`;
        const grid = await v.evaluate<boolean>(lit);
        await v.evaluate(`${tool('grid')}.focus()`);
        await key(v, 'Enter', 'Enter', 13, { text: '\r' });
        await v.until(`${lit} === ${!grid}`);
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(await v.evaluate(`${ACTIVE} === ${tool('grid')}`), true, 'focus stays on the tool');
        const [gx, gy] = await v.evaluate<number[]>(centre(tool('grid')));
        await v.evaluate(`${ACTIVE}.blur()`);
        await v.click(gx, gy);
        await v.until(`${lit} === ${grid}`);
        await v.until(`${ACTIVE}.tagName === 'IFRAME'`);

        // Discard, from the keyboard: Cancel has focus, Tab and Shift+Tab stay inside, Esc hands focus back
        const pop = "document.querySelector('.tools-confirm')";
        await v.until(`${tool('discard')}.getAttribute('aria-disabled') === 'false'`);
        await v.evaluate(`${tool('discard')}.focus()`);
        await key(v, 'Enter', 'Enter', 13, { text: '\r' });
        await v.until(`!${pop}.hidden`);
        assert.equal(await v.evaluate(`${ACTIVE}.textContent`), 'Cancel');
        await shot(v, '06-discard-confirm');
        const seen: string[] = [];
        for (const shift of [false, false, false, true]) {
            await key(v, 'Tab', 'Tab', 9, shift ? { modifiers: 8 } : {});
            seen.push(await v.evaluate<string>(`${pop}.contains(${ACTIVE}) ? ${ACTIVE}.textContent : 'outside'`));
        }
        assert.deepEqual(seen, ['Discard', 'Cancel', 'Discard', 'Cancel']);
        await key(v, 'Escape', 'Escape', 27);
        await v.until(`${pop}.hidden`);
        assert.equal(await v.evaluate(`${ACTIVE} === ${tool('discard')}`), true, 'focus is back on Discard');

        // a viewed app leaves the gallery a still of itself
        await v.until(
            `fetch('/api/stages').then((r) => r.json()).then((l) => !!l.find((a) => a.id === '${s.id}').thumbAt)`,
            10000
        );
        await v.close();

        // the gallery's delete confirm opens on Cancel, and Esc cancels it
        const g = await b.open(`http://localhost:${d.port}/stages`);
        const del = `document.querySelector('.card[data-id="${s.id}"] .del')`;
        await g.until(`!!${del}`);

        // a live app's card says so, and has no version to show
        const cardOf = `document.querySelector('.card[data-id="${s.id}"]')`;
        await shot(g, '19-gallery-app');
        assert.equal(await g.evaluate(`${cardOf}.querySelector('.glyph').textContent`), 'app');
        assert.doesNotMatch(await g.evaluate<string>(`${cardOf}.querySelector('.meta').textContent`), /v\d/);

        // its dev server answers, so it runs
        assert.equal(await g.evaluate(`${cardOf}.dataset.state`), 'running');
        assert.equal(await g.evaluate(`${cardOf}.querySelector('.status-text').textContent`), 'Running');
        await g.until(`${cardOf}.querySelector('.thumb img')?.naturalWidth > 0`);

        // one whose server doesn't answer says it isn't running
        const down = await attach(`http://localhost:${await freePort()}/`);
        const downOf = `document.querySelector('.card[data-id="${down.id}"]')`;
        await g.until(`${downOf}?.dataset.state === 'stopped'`);
        assert.equal(await g.evaluate(`${downOf}.querySelector('.status-text').textContent`), 'Not running');
        assert.equal(
            await g.evaluate(`!!${downOf}.querySelector('.thumb-mark') && !${downOf}.querySelector('.thumb img')`),
            true
        );
        await agent('DELETE', `/_agent/s/${down.id}`);
        await g.evaluate(`${del}.click()`);
        assert.equal(await g.evaluate(`${ACTIVE}.textContent`), 'Cancel');
        await shot(g, '06-gallery-confirm');
        await key(g, 'Escape', 'Escape', 27);
        await g.until("!document.querySelector('.card.confirming')");
        assert.equal(await g.evaluate(`${ACTIVE} === ${del}`), true, 'focus is back on the delete button');
        await g.close();
    });

    test('a new comment is shown and selected under long threads, names its entity, and a reply posts as it does', async () => {
        const { s, v, f } = await view('comment', { width: 1100, height: 760 });
        const long = Array.from({ length: 30 }, (_, i) => `- /Desk/Box — pos ${i}, 0.5, 0`).join('\n');
        for (let i = 0; i < 3; i++) {
            await post(v, s.id, long);
        }
        await v.until("document.querySelectorAll('.thread').length === 3");

        // started while playing: the app pauses at its own view
        await v.evaluate(`${MODE}.click()`);
        await f.until(PAUSED);
        await v.until(
            `${MODE}.getAttribute('aria-pressed') === 'true' && document.body.classList.contains('panel-open')`
        );
        await f.until(
            "!!app.root.findByPath('DirectorCamera')?.enabled && document.querySelector('canvas').style.cursor === 'crosshair'"
        );
        const at =
            "(() => { const v = app.root.findByPath('DirectorCamera').camera.worldToScreen(app.root.findByPath('Ball').getPosition()); return [v.x, v.y]; })()";
        let p = await f.evaluate<number[]>(at);
        for (let i = 0; i < 50; i++) {
            await new Promise((r) => setTimeout(r, 150));
            const q = await f.evaluate<number[]>(at);
            const still = Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.5;
            p = q;
            if (still) {
                break;
            }
        }
        const [ox, oy] = await v.evaluate<number[]>(
            '(() => { const r = document.querySelector(".frame-wrap iframe").getBoundingClientRect(); return [r.left, r.top]; })()'
        );
        const open = 'document.querySelector(".draft-pop textarea") && !document.querySelector(".draft-pop").hidden';
        const pick = async () => {
            for (let i = 0; i < 5; i++) {
                await v.click(ox + p[0], oy + p[1]);
                if (await v.until(open, 2000).catch(() => false)) {
                    break;
                }
            }
            await v.until(open);
        };
        await pick();
        assert.equal(
            await v.evaluate("document.querySelector('.composer .hint').textContent"),
            'Writing a comment in the app…'
        );
        await v.evaluate('document.querySelector(".draft-pop textarea").focus()');
        await v.type('make the ball');

        // Esc closes the box and keeps what was typed, for the next comment on the same entity
        await key(v, 'Escape', 'Escape', 27);
        await v.until('document.querySelector(".draft-pop").hidden');
        await v.until(`/Draft kept/.test(${toasts})`, 3000);
        await pick();
        assert.equal(await v.evaluate('document.querySelector(".draft-pop textarea").value'), 'make the ball');
        await v.evaluate('document.querySelector(".draft-pop textarea").focus()');
        await v.type(' red');

        // Esc while the comment is on its way leaves the box to the post: nothing is kept of a comment that went
        await v.evaluate(
            "(() => { const f = fetch; window.fetch = (...a) => (a[1]?.method === 'POST' ? new Promise((r) => setTimeout(r, 400)).then(() => ((window.fetch = f), f(...a))) : f(...a)); document.querySelectorAll('.toast').forEach((t) => (t.dataset.old = '1')); })()"
        );
        await key(v, 'Enter', 'Enter', 13);
        await key(v, 'Escape', 'Escape', 27);
        await v.until("document.querySelectorAll('.thread').length === 4");
        await v.until('document.querySelector(".draft-pop").hidden');
        assert.equal(
            await v.evaluate(
                "[...document.querySelectorAll('.toast:not([data-old])')].filter((t) => /Draft kept/.test(t.textContent)).length"
            ),
            0
        );

        // it lands last, below the long ones: scrolled into view and selected
        const fresh = "[...document.querySelectorAll('.thread')].at(-1)";
        await v.until(`${fresh}.classList.contains('active')`);
        const inView = `(() => { const r = ${fresh}.getBoundingClientRect(), l = document.querySelector('.threads').getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; })()`;
        await v.until(inView, 3000);

        // its card names the entity, not the canvas tag that carries it
        assert.equal(await v.evaluate(`${fresh}.querySelector('.snippet').textContent`), '/Ball');
        assert.doesNotMatch(await v.evaluate<string>("document.querySelector('.threads').textContent"), /<canvas/);
        await shot(v, '08-new-thread');

        // a reply: the same two actions and keys as a new comment, with no checkbox
        const tid = await v.evaluate<string>(`${fresh}.dataset.tid`);
        await v.evaluate(`${act(tid, 'Reply')}.click()`);
        await v.until(`${ACTIVE}.tagName === 'TEXTAREA'`);
        assert.deepEqual(
            await v.evaluate(
                `[...${card(tid)}.querySelectorAll('.editor .btn:not(.attach)')].map((x) => x.textContent)`
            ),
            ['Cancel', 'Reply', 'Send to Agent']
        );
        assert.equal(await v.evaluate(`${card(tid)}.querySelector('.editor input[type="checkbox"]')`), null);
        await shot(v, '07-reply-box');
        const count = () =>
            agent('GET', `/_agent/s/${s.id}/comments`).then(
                (r) => r.threads.find((t: any) => t.id === tid).comments.length
            );

        // Cancel drops what was typed; Esc keeps it, and Reply opens it again
        const cancel = `[...${card(tid)}.querySelectorAll('.editor .btn')].find((x) => x.textContent === 'Cancel')`;
        await v.type('never mind');
        await v.evaluate(`${cancel}.click()`);
        await v.evaluate(`${act(tid, 'Reply')}.click()`);
        await v.until(`${ACTIVE}.tagName === 'TEXTAREA'`);
        assert.equal(await v.evaluate(`${ACTIVE}.value`), '');
        await v.type('one');
        await key(v, 'Escape', 'Escape', 27);
        await v.until(`!${card(tid)}.querySelector('.editor')`);
        await v.evaluate(`${act(tid, 'Reply')}.click()`);
        await v.until(`${ACTIVE}.tagName === 'TEXTAREA' && ${ACTIVE}.value === 'one'`, 3000);
        await key(v, 'Enter', 'Enter', 13, { modifiers: 8, text: '\r' });
        await v.type('two');
        await new Promise((r) => setTimeout(r, 200));
        assert.equal(await count(), 1, 'Shift+Enter adds a line and posts nothing');
        await key(v, 'Enter', 'Enter', 13);
        for (let i = 0; i < 50 && (await count()) < 2; i++) {
            await new Promise((r) => setTimeout(r, 100));
        }
        const t = (await agent('GET', `/_agent/s/${s.id}/comments`)).threads.find((x: any) => x.id === tid);
        assert.equal(t.comments[1].text, 'one\ntwo');
        await v.until(`!${card(tid)}.querySelector('.editor')`);
        await v.close();
    });

    test('a page with no PlayCanvas app says so, and a dev server that is down shows one themed message', async () => {
        // no app: no toolbar, and a notice that can be dismissed
        const plain = await attach(`${app}/plain.html`);
        const v = await b.open(plain.url);
        await (
            await v.frame(`${frameOrigin(plain.id)}/plain.html`)
        ).until('document.getElementById("m")?.textContent === "no app here"');
        const live = 'document.querySelector(".live-state")';
        assert.equal(await v.evaluate(`${live}.hidden`), true, 'not at once: an app may still be starting');
        await v.until(`!${live}.hidden && /No PlayCanvas app found/.test(${live}.textContent)`, 10000);
        assert.equal(await v.evaluate("document.querySelector('.tools-bar').hidden"), true);
        await shot(v, '09-no-app');
        await v.evaluate(`${live}.querySelector('button[aria-label="Dismiss"]').click()`);
        assert.equal(await v.evaluate(`${live}.hidden`), true);
        await v.close();

        // an app that mounts its tools never gets it
        const { v: ok } = await view('found');
        await new Promise((r) => setTimeout(r, 5000));
        assert.equal(await ok.evaluate(`${live}.hidden`), true);
        await ok.close();

        // down: the frame's own waiting page is hidden, for the one message in the viewer's theme
        const port = await freePort();
        const s = await attach(`http://127.0.0.1:${port}/script.html?down`);
        const w = await b.open(s.url);
        const hidden = "getComputedStyle(document.querySelector('.frame-wrap iframe')).visibility === 'hidden'";
        await w.until(`!!${live} && !${live}.hidden && /Waiting for the dev server/.test(${live}.textContent)`);
        await w.evaluate(`document.querySelector('.seg-btn[aria-label="dark theme"]').click()`);
        await (await w.frame(frameOrigin(s.id))).until('document.title === "Waiting for the dev server"');
        await w.until(hidden);
        await shot(w, '09-waiting-dark');

        // it attaches when the server starts
        const srv = await serve(port);
        const f = await w.frame(`${frameOrigin(s.id)}/script.html`);
        await f.until(MOUNTED, 30000);
        await w.until(`${live}.hidden && !(${hidden})`);

        // the server goes away: the app stays in view under the notice, and a reload shows the one message again
        servers.splice(servers.indexOf(srv), 1);
        srv.closeAllConnections();
        await new Promise((r) => srv.close(r));
        await w.until(`${live}.dataset.state === 'unreachable'`);
        assert.equal(await w.evaluate(hidden), false);
        await w.send('Page.reload');
        await w.until(`!!${live} && !${live}.hidden && ${live}.dataset.state === 'unreachable' && ${hidden}`);
        const text = await w.evaluate<string>(`${live}.textContent`);
        assert.match(text, /stopped answering/);
        assert.doesNotMatch(text, /Waiting/);
        await shot(w, '09-unreachable-dark');
        await w.close();
    });

    test('text meets 4.5:1 in both themes, also under the dim while the app plays; reduced motion stops all but the spinner, and an error toast stays', async () => {
        const { s, v, f } = await view('a11y');
        await sidebar(v, PANEL, 'panel-open', true);
        await edit(s.id, '/Ball', [0, 3, 0]);
        const sent = await post(v, s.id, 'make the ball red', true);
        await v.until(`!!${card(sent.id)}`);
        await agent('POST', `/_agent/s/${s.id}/comments/${sent.id}/reply`, { text: 'Done.' });
        await v.until(`${card(sent.id)}.querySelectorAll('.comment').length === 2`);
        await pause(v, f);
        await f.evaluate(`${TOOLS}.select([app.root.findByPath('Desk/Box')])`);
        await v.until("document.querySelector('.tools-sel').textContent === '/Desk/Box'");
        for (const theme of ['light', 'dark']) {
            await v.evaluate(`document.querySelector('.seg-btn[aria-label="${theme} theme"]').click()`);

            // every text on show that is not turned off, playing and then paused
            for (const playing of [true, false]) {
                await v.evaluate(`${tool('play')}.click()`);
                await v.until(`document.body.classList.contains('playing') === ${playing}`);
                await new Promise((r) => setTimeout(r, 500));
                const all =
                    await v.evaluate<{ k: number; text: string; cls: string; disabled: boolean; dimmed: boolean }[]>(
                        AUDIT
                    );
                const low = all.filter((x) => x.k < 4.5 && !x.disabled);
                assert.ok(all.length > 15 && all.some((x) => x.dimmed) === playing, `${all.length} texts`);
                assert.deepEqual(low, [], `${theme}, ${playing ? 'playing' : 'paused'}`);
                await shot(v, `10-contrast-${theme}-${playing ? 'playing' : 'paused'}`);
            }
            const c = await v.evaluate<Record<string, number>>(CONTRAST);
            for (const k of [
                'faintOnBg',
                'faintOnSurface',
                'faintOnSunken',
                'onAccent',
                'onAccentHover',
                'accentOnSurface'
            ]) {
                assert.ok(c[k] >= 4.5, `${theme} ${k} is ${c[k].toFixed(2)}:1`);
            }
        }

        // an error stays long enough to read, and is announced as one
        const t = await post(v, s.id, 'soon gone');
        await v.until(`!!${card(t.id)}`);
        S.saveThreads(s.id, []);
        await v.evaluate(`${act(t.id, 'Resolve')}.click()`);
        await v.until("!!document.querySelector('.toast.error')");
        assert.equal(await v.evaluate("document.querySelector('.toast.error').getAttribute('role')"), 'alert');
        await shot(v, '10-error-toast-dark');
        await new Promise((r) => setTimeout(r, 6000));
        assert.equal(await v.evaluate("document.querySelector('.toast.error')?.classList.contains('out')"), false);

        // reduced motion: no transitions or entrance animations; the spinner still turns
        await v.evaluate(
            "document.body.append(Object.assign(document.createElement('span'), { className: 'spinner' }), Object.assign(document.createElement('div'), { className: 'toast probe' }))"
        );
        const motion = `({
            button: getComputedStyle(${tool('play')}).transitionDuration,
            dim: getComputedStyle(document.querySelector('.tools-bar'), '::after').transitionDuration,
            toast: getComputedStyle(document.querySelector('.toast.probe')).animationName,
            spinner: getComputedStyle(document.querySelector('body > .spinner')).animationName
        })`;
        assert.notEqual((await v.evaluate<Record<string, string>>(motion)).toast, 'none');
        await v.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        assert.deepEqual(await v.evaluate(motion), { button: '0s', dim: '0s', toast: 'none', spinner: 'spin' });
        await v.close();
    });

    test('the app stays usable with both sidebars open at 1440 px, and above the comments sheet at 700 px', async () => {
        const { s, v, f } = await view('layout', { width: 1440, height: 900 });
        await post(v, s.id, 'a comment');
        await v.until("document.body.classList.contains('panel-open')");
        const inspect = 'document.querySelector(\'.bar [aria-label="Inspector"]\')';
        await v.until(`${inspect} && !${inspect}.hidden`);
        await v.evaluate(`${inspect}.click()`);
        await v.until("document.body.classList.contains('inspecting')");
        await pause(v, f);

        // a long path and a status: the status shows whole, and the path is not squeezed out
        await f.evaluate(
            `(() => { const e = app.root.findByPath('Desk/Box'); e.name = 'A box with a long name to fill the strip'; e.parent.name = 'The desk it sits on'; ${TOOLS}.select([e]); ${TOOLS}.say('saving'); })()`
        );
        await v.until(
            "document.querySelector('.tools-status').textContent === 'Saving…' && document.querySelector('.tools-sel').textContent.length > 40"
        );
        const w = await v.evaluate<Record<string, number>>(`(() => {
            const [app, sel, st, bar] = ['.frame-wrap iframe', '.tools-sel', '.tools-status', '.tools-bar'].map((q) => document.querySelector(q));
            return {
                app: app.getBoundingClientRect().width,
                panel: document.querySelector('.panel').offsetWidth,
                inspector: document.querySelector('.inspector').offsetWidth,
                status: st.clientWidth - st.scrollWidth,
                inBar: bar.getBoundingClientRect().right - st.getBoundingClientRect().right,
                shown: sel.clientWidth
            };
        })()`);
        assert.ok(w.app >= 720, `the app is ${w.app}px wide`);
        assert.ok(w.panel >= 280 && w.inspector >= 280, `sidebars ${w.panel} and ${w.inspector}`);
        assert.ok(w.status >= 0 && w.inBar >= 0, `the status shows whole: ${JSON.stringify(w)}`);
        assert.ok(w.shown >= 50, `the path is still there: ${JSON.stringify(w)}`);
        await shot(v, '11-both-sidebars-1440');
        await v.close();

        // narrow: the comments are a sheet over the bottom, and the app is whole above it
        const n = await b.open(s.url, { width: 700, height: 900 });
        await (await n.frame(`${frameOrigin(s.id)}/script.html`)).until(MOUNTED);
        await n.until("!document.querySelector('.tools-bar').hidden");
        await n.evaluate(
            "document.body.classList.contains('panel-open') || document.querySelector('.bar [aria-label=\"Toggle comments\"]').click()"
        );
        await n.until("document.body.classList.contains('panel-open')");
        const m = await n.evaluate<Record<string, number>>(`(() => {
            const [p, a] = ['.panel', '.frame-wrap iframe'].map((q) => document.querySelector(q).getBoundingClientRect());
            return { sheet: p.height / innerHeight, gap: p.top - a.bottom, app: a.height };
        })()`);
        assert.ok(m.sheet <= 0.45, `the sheet takes ${Math.round(m.sheet * 100)}% of the height`);
        assert.ok(m.gap >= -1 && m.app >= 300, `the app is ${m.app}px tall, ${m.gap}px above the sheet`);
        await shot(n, '11-sheet-700');
        await n.close();
    });

    test('Apply, Discard and the edit count stay in the tools strip at 1100, 900 and 760 px, whatever sidebars are open', async () => {
        const { s, v, f } = await view('narrow', { width: 1100, height: 800 });
        await v.evaluate(`document.querySelector('.seg-btn[aria-label="light theme"]').click()`);
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        await v.until(`${tool('send')}.getAttribute('aria-disabled') === 'false'`);
        await f.evaluate(`${TOOLS}.select([app.root.findByPath('Desk/Box')])`);
        await v.until("document.querySelector('.tools-sel').textContent === '/Desk/Box'");

        // the controls whose box is not whole inside the strip's, or that a click at their centre would miss
        const out = `(() => {
            const bar = document.querySelector('.tools-bar').getBoundingClientRect();
            return [...document.querySelectorAll('.tools-bar .iconbtn, .tools-bar .tools-count, .tools-bar .tools-label')]
                .filter((el) => !el.closest('[hidden]'))
                .filter((el) => {
                    const r = el.getBoundingClientRect();
                    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                    return !(r.width > 0 && r.left >= bar.left && r.right <= bar.right && r.top >= bar.top && r.bottom <= bar.bottom && el.closest('.iconbtn').contains(hit));
                })
                .map((el) => el.dataset.id ?? el.className);
        })()`;
        const bad: string[] = [];
        for (const width of [1100, 900, 760]) {
            await v.send('Emulation.setDeviceMetricsOverride', {
                width,
                height: 800,
                deviceScaleFactor: 1,
                mobile: false
            });
            for (const [comments, inspector] of [
                [false, false],
                [true, false],
                [false, true],
                [true, true]
            ]) {
                await sidebar(v, PANEL, 'panel-open', comments);

                // as a sheet the comments close the inspector's, which is heard of a moment later
                if (width === 760 && comments) {
                    await v.until("!document.body.classList.contains('inspecting')");
                }
                await sidebar(v, INSPECT, 'inspecting', inspector);
                await new Promise((r) => setTimeout(r, 300));
                const name = `${width}-${['none', 'comments', 'inspector', 'both'][Number(comments) + 2 * Number(inspector)]}`;
                await shot(v, `12-strip-${name}`);
                const lost = await v.evaluate<string[]>(out);
                if (lost.length) {
                    bad.push(`${name}: ${lost.join(' ')}`);
                }

                // as sheets over the bottom they would lie on each other: the one opened last is the one shown
                if (width === 760 && comments && inspector) {
                    assert.equal(await v.evaluate("document.body.classList.contains('panel-open')"), false);
                }
                if (comments && inspector) {
                    await v.evaluate(`document.querySelector('.seg-btn[aria-label="dark theme"]').click()`);
                    await new Promise((r) => setTimeout(r, 300));
                    await shot(v, `12-strip-${name}-dark`);
                    await v.evaluate(`document.querySelector('.seg-btn[aria-label="light theme"]').click()`);
                }
            }
        }
        assert.deepEqual(bad, [], 'every control is whole inside the strip');

        // with edits to send, Apply is named in words and carries their count
        const label = `${tool('send')}.querySelector('.tools-label')`;
        assert.equal(await v.evaluate(`${label}.textContent`), 'Apply');
        assert.notEqual(await v.evaluate(`getComputedStyle(${label}).display`), 'none');
        assert.equal(await v.evaluate(`${tool('send')}.querySelector('.tools-count').textContent`), '1');
        await v.close();
    });

    test('Discard says nothing is sent, that an Apply no session saw is withdrawn, or that the agent is told to undo it', async () => {
        const { s, v, f } = await view('discard');
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        await v.until(`${tool('discard')}.getAttribute('aria-disabled') === 'false'`);
        const pop = "document.querySelector('.tools-confirm')";
        const asked = async () => {
            await v.evaluate(`${tool('discard')}.click()`);
            await v.until(`!${pop}.hidden`);
            const text = await v.evaluate<string>(`${pop}.querySelector('.text').textContent`);
            await v.evaluate(`${pop}.querySelector('.ghost').click()`);
            await v.until(`${pop}.hidden`);
            return text;
        };
        assert.equal(
            await asked(),
            'The entity goes back to where the app placed it, and nothing is sent to the agent.'
        );

        // Apply opens its thread, which no session has been told of: nothing was applied, so it is only withdrawn
        await v.evaluate(`${tool('send')}.click()`);
        await v.until("document.querySelector('.thread .where')?.textContent === 'Apply'");
        assert.equal(
            await asked(),
            'The entity goes back to where the app placed it, and the Apply waiting for the agent is withdrawn.'
        );

        // a session was told: Discard has the agent undo it
        const ask = S.threads(s.id).find((t) => t.kind === 'apply')!.comments[0];
        await agent('POST', `/_agent/s/${s.id}/comments/delivered`, {
            host: 424242,
            comments: { [ask.id]: ask.to_agent_at }
        });
        await v.until("document.querySelector('.tools-apply').textContent === 'Sent to the agent'");
        await v.evaluate(`${tool('discard')}.click()`);
        await v.until(`!${pop}.hidden`);
        await shot(v, '13-discard-apply-open');
        await v.evaluate(`${pop}.querySelector('.ghost').click()`);
        assert.equal(
            await asked(),
            'The entity goes back to where the app placed it, and the agent is told to undo what it applied.'
        );
        await edit(s.id, '/Desk/Box', [0, 2, 0]);
        await v.until(`${tool('send')}.querySelector('.tools-count').textContent === '2'`);
        assert.equal(
            await asked(),
            'The entities go back to where the app placed them, and the agent is told to undo what it applied.'
        );

        // answered and resolved, the thread is no longer open, and says the edits it left
        const tid = await v.evaluate<string>("document.querySelector('.thread').dataset.tid");
        await agent('POST', `/_agent/s/${s.id}/comments/${tid}/resolve`);
        await v.until(`/Resolved with 2 edits still pending/.test(${card(tid)}.textContent)`);
        assert.equal(
            await asked(),
            'The entities go back to where the app placed them, and nothing is sent to the agent.'
        );
        await v.close();
    });

    test('an undo that leaves no edit does not say Saved', async () => {
        const { v, f } = await view('saved');
        await pause(v, f);
        const count = `${tool('send')}.querySelector('.tools-count').textContent`;

        // with nothing done yet there is nothing to undo or redo
        const off = (id: string) => v.evaluate<string>(`${tool(id)}.getAttribute('aria-disabled')`);
        assert.deepEqual([await off('undo'), await off('redo')], ['true', 'true']);
        await f.evaluate(
            `(() => { const t = ${TOOLS}; const e = app.root.findByPath('Ball'); t.select([e]); t.gizmos.translate.fire('transform:start'); e.setLocalPosition(2, 0.5, 0); t.gizmos.translate.fire('transform:end'); })()`
        );
        await v.until(`${count} === '1'`);
        await v.until("document.querySelector('.tools-status').textContent === 'Saved'", 3000);
        assert.deepEqual([await off('undo'), await off('redo')], ['false', 'true']);

        // every status the strip shows from here on, with the count beside it
        await v.evaluate(
            `(() => { window.said = []; const st = document.querySelector('.tools-status'); new MutationObserver(() => said.push(st.textContent + '|' + ${count})).observe(document.querySelector('.tools-bar'), { subtree: true, childList: true, characterData: true }); })()`
        );
        await v.evaluate(`${tool('undo')}.click()`);
        await v.until(`${count} === ''`);
        await new Promise((r) => setTimeout(r, 1000));
        assert.equal((await v.evaluate<string[]>('said')).includes('Saved|'), false);
        assert.deepEqual([await off('undo'), await off('redo')], ['true', 'false']);
        await v.close();
    });

    test('the Comments button counts the agent’s replies not yet seen and shows it working, while the panel is closed', async () => {
        const { s, v } = await view('badge');
        await sidebar(v, PANEL, 'panel-open', false);
        const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
        for (let i = 0; i < 3; i++) {
            await post(v, s.id, long);
        }
        const a = await post(v, s.id, 'make the ball red', true);
        await v.until(`!!${card(a.id)}`);
        const unread = `${PANEL}.querySelector('.unread')?.textContent`;
        const busy = `(${PANEL}.querySelector('.spinner') ? !${PANEL}.querySelector('.spinner').hidden : null)`;
        const name = `${PANEL}.getAttribute('aria-label')`;
        assert.equal(await v.evaluate(name), 'Toggle comments');
        assert.equal(await v.evaluate(busy), false);
        const header = `[...document.querySelectorAll('.bar button, .bar select')].filter((x) => x.getClientRects().length).map((x) => Math.round(x.getBoundingClientRect().left))`;
        await v.until(`!${INSPECT}.hidden`);
        const lefts = await v.evaluate<number[]>(header);

        // the agent reads it: the button says it is working
        const ask = S.threads(s.id)
            .find((t) => t.id === a.id)!
            .comments.at(-1)!;
        await agent('POST', `/_agent/s/${s.id}/comments/seen`, { comments: { [ask.id]: ask.to_agent_at } });
        await v.until(`${busy} === true`);
        assert.equal(await v.evaluate(name), 'Toggle comments, agent working');
        assert.deepEqual(await v.evaluate(header), lefts, 'the spinner moves nothing in the header');
        await v.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        assert.equal(
            await v.evaluate(`getComputedStyle(${PANEL}.querySelector('.spinner')).animationDuration`),
            '2.4s',
            'reduced motion: it turns slowly'
        );
        await v.send('Emulation.setEmulatedMedia', { features: [] });
        await shot(v, '14-comments-working');

        // it replies: one unread reply, which a reload keeps
        await agent('POST', `/_agent/s/${s.id}/comments/${a.id}/reply`, { text: 'Done: the ball is red.' });
        await v.until(`${unread} === '1'`);
        assert.equal(await v.evaluate(busy), false);
        assert.equal(await v.evaluate(name), 'Toggle comments, 1 unread reply');
        assert.deepEqual(await v.evaluate(header), lefts, 'nor does the count');
        await new Promise((r) => setTimeout(r, 300));
        await shot(v, '14-comments-unread');
        await v.send('Page.reload');
        await v.until(`${unread} === '1'`);

        // the panel open, it still counts until the reply is in view
        await sidebar(v, PANEL, 'panel-open', true);
        await new Promise((r) => setTimeout(r, 300));
        assert.equal(await v.evaluate(unread), '1', 'the reply is below the fold');
        await v.evaluate(`${card(a.id)}.scrollIntoView()`);
        await v.until(`${unread} === ''`);
        assert.equal(await v.evaluate(name), 'Toggle comments');
        await sidebar(v, PANEL, 'panel-open', false);
        await v.send('Page.reload');
        await v.until(`!!${card(a.id)}`);
        assert.equal(await v.evaluate(unread), '', 'seen stays seen');

        // a second reply counts again
        await agent('POST', `/_agent/s/${s.id}/comments/${a.id}/reply`, { text: 'And shinier.' });
        await v.until(`${unread} === '1'`);
        await v.close();
    });

    test('a comment a session was told of reads as sent, not queued, and deleting it says the agent is told', async () => {
        const { s, v } = await view('told');
        await sidebar(v, PANEL, 'panel-open', true);
        const a = await post(v, s.id, 'make the ball red', true);
        await v.until(`/Queued for an agent session/.test(${card(a.id)}?.textContent)`);
        await v.evaluate(`${act(a.id, 'Delete thread')}.click()`);
        assert.equal(
            await v.evaluate(`${card(a.id)}.querySelector('.actions.confirm span').textContent`),
            'Delete this thread?'
        );
        await v.evaluate(
            `[...${card(a.id)}.querySelectorAll('.actions.confirm button')].find((x) => x.textContent === 'Cancel').click()`
        );
        await shot(v, '15-queued');

        // a session's notice of it got through; the list is drawn again when the next thread arrives
        const ask = S.threads(s.id)
            .find((t) => t.id === a.id)!
            .comments.at(-1)!;
        await agent('POST', `/_agent/s/${s.id}/comments/delivered`, {
            host: 424242,
            comments: { [ask.id]: ask.to_agent_at }
        });
        assert.ok(
            S.threads(s.id)
                .find((t) => t.id === a.id)!
                .comments.at(-1)!.delivered_at
        );
        const other = await post(v, s.id, 'a note');
        await v.until(`!!${card(other.id)}`);
        await v.until(`/Sent to the agent, not read yet/.test(${card(a.id)}.textContent)`, 3000);
        assert.doesNotMatch(await v.evaluate<string>(`${card(a.id)}.textContent`), /Queued/);
        await shot(v, '15-sent-not-read');
        await v.evaluate(`${act(a.id, 'Delete thread')}.click()`);
        assert.equal(
            await v.evaluate(`${card(a.id)}.querySelector('.actions.confirm span').textContent`),
            'Delete and tell the agent to revert its changes for it?'
        );
        await v.close();
    });

    test('a first visit says how to pause, comment and apply, in the strip, then how to move something, until dismissed or done', async () => {
        // earlier tests paused: start as someone new
        const g = await b.open(`http://localhost:${d.port}/stages`);
        await g.evaluate("localStorage.removeItem('director.hint')");
        const { s, v } = await view('hint');
        const hint = "document.querySelector('.tools-hint')";
        await v.until(`${hint} && !${hint}.hidden`);
        assert.match(
            await v.evaluate<string>(`${hint}.textContent`),
            /^Pause \((⌘P|Ctrl\+P)\) to move things, or press C to comment\. Apply sends your changes to the agent\.$/
        );
        const box = `(() => {
            const [h, bar, wrap] = ['.tools-hint', '.tools-bar', '.frame-wrap'].map((q) => document.querySelector(q).getBoundingClientRect());
            return { inBar: h.width > 0 && h.left >= bar.left && h.right <= bar.right && h.top >= bar.top && h.bottom <= bar.bottom, bar: bar.height, top: wrap.top, height: wrap.height };
        })()`;
        const shown = await v.evaluate<Record<string, number | boolean>>(box);
        assert.equal(shown.inBar, true, 'in the strip, off the canvas');
        await shot(v, '16-first-run-hint');

        // no edits yet: Apply is its icon alone
        assert.equal(
            await v.evaluate(`getComputedStyle(${tool('send')}.querySelector('.tools-label')).display`),
            'none'
        );

        // dismissed, nothing moves, and it stays away
        await v.evaluate(`${hint}.querySelector('button[aria-label="Dismiss"]').click()`);
        assert.equal(await v.evaluate(`${hint}.hidden`), true);
        const after = await v.evaluate<Record<string, number | boolean>>(box);
        assert.deepEqual([after.bar, after.top, after.height], [shown.bar, shown.top, shown.height]);
        await v.close();
        const again = await b.open(s.url, { width: 1200, height: 800 });
        await again.until(
            `!document.querySelector('.tools-bar').hidden && ${tool('play')}.getAttribute('aria-pressed')`
        );
        assert.equal(await again.evaluate(`${hint}.hidden`), true);

        // a narrow window has it too, whole, on a row of its own
        await again.evaluate("localStorage.removeItem('director.hint')");
        await again.send('Emulation.setDeviceMetricsOverride', {
            width: 760,
            height: 800,
            deviceScaleFactor: 1,
            mobile: false
        });
        await again.send('Page.reload');
        await again.until(`${hint} && !${hint}.hidden && document.body.classList.contains('playing')`);
        const whole = `(() => {
            const [h, t, bar] = ['.tools-hint', '.tools-hint > span', '.tools-bar'].map((q) => document.querySelector(q));
            const [r, b] = [h, bar].map((x) => x.getBoundingClientRect());
            return r.width > 0 && r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom && t.scrollHeight <= t.clientHeight && t.scrollWidth <= t.clientWidth;
        })()`;
        await again.until(whole, 3000);
        assert.match(await again.evaluate<string>(`${hint}.innerText`), /^Pause \((⌘P|Ctrl\+P)\) to move things/);
        await shot(again, '16-first-run-hint-760');

        // paused, it says what to do next, once
        const paused = await again.frame(`${frameOrigin(s.id)}/script.html`);
        await again.evaluate(`${tool('play')}.click()`);
        await again.until(
            `${hint}.innerText.trim() === 'Click an entity to select it, then drag the gizmo' && !${hint}.hidden`
        );
        assert.equal(await again.evaluate(whole), true);
        assert.equal(await again.evaluate("localStorage.getItem('director.hint')"), '2');
        await shot(again, '16-first-run-hint-paused-760');

        // playing, a click is the app's, so it waits for the next pause
        await again.evaluate(`${tool('play')}.click()`);
        await again.until(`${hint}.hidden && document.body.classList.contains('playing')`);
        await again.evaluate(`${tool('play')}.click()`);
        await again.until(`!${hint}.hidden`);

        // and a selection says the person has found their way
        await paused.evaluate(`${TOOLS}.select([app.root.findByPath('Ball')])`);
        await again.until(`${hint}.hidden`);
        assert.equal(await again.evaluate("localStorage.getItem('director.hint')"), '1');
        await again.close();
        await g.close();
    });

    test('comment mode’s hint is in the strip, whole and over no tool, and the status shows whole beside the path, at 1440, 1280, 900 and 760 px', async () => {
        const { s, v, f } = await view('room', { width: 1440, height: 800 });
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        await v.until(`${tool('send')}.getAttribute('aria-disabled') === 'false'`);
        await f.evaluate(`${TOOLS}.select([app.root.findByPath('Desk/Box')])`);
        await v.until("document.querySelector('.tools-sel').textContent === '/Desk/Box'");

        // whether `q` is whole inside the strip, none of its words cut
        const whole = (q: string) => `(() => {
            const el = document.querySelector('${q}');
            const [r, bar] = [el, document.querySelector('.tools-bar')].map((x) => x.getBoundingClientRect());
            return r.width > 0 && r.left >= bar.left && r.right <= bar.right && r.top >= bar.top && r.bottom <= bar.bottom && el.scrollWidth <= el.clientWidth
                && [...el.querySelectorAll('span, kbd')].filter((x) => x.getClientRects().length).every((x) => { const w = x.getBoundingClientRect(); return w.left >= r.left && w.right <= r.right; });
        })()`;

        // the controls the hint lies over, or that a click at their centre would miss
        const under = `(() => {
            const h = document.querySelector('.mode-hint').getBoundingClientRect();
            return [...document.querySelectorAll('.tools-bar .iconbtn, .tools-bar .review')].filter((el) => !el.closest('[hidden]')).filter((el) => {
                const r = el.getBoundingClientRect();
                return !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) || !(h.right <= r.left || h.left >= r.right || h.bottom <= r.top || h.top >= r.bottom);
            }).map((el) => el.dataset.id ?? el.className);
        })()`;
        const said = "document.querySelector('.mode-hint').innerText.replace(/\\s+/g, ' ').trim()";
        const texts: Record<string, string> = {};
        for (const width of [1440, 1280, 900, 760]) {
            await v.send('Emulation.setDeviceMetricsOverride', {
                width,
                height: 800,
                deviceScaleFactor: 1,
                mobile: false
            });
            for (const both of [false, true]) {
                const name = `${width}-${both ? 'both' : 'none'}`;

                // the mode opens the comments, so those are set once it is on; as sheets, only one of the two shows
                await sidebar(v, INSPECT, 'inspecting', both && width > 760);
                await v.evaluate(`${MODE}.click()`);
                await v.until(`${MODE}.getAttribute('aria-pressed') === 'true'`);
                await sidebar(v, PANEL, 'panel-open', both);
                await new Promise((r) => setTimeout(r, 300));
                assert.deepEqual(await v.evaluate(under), [], `${name}: the hint is over no tool`);
                assert.equal(await v.evaluate(whole('.mode-hint')), true, `${name}: the hint is whole`);
                texts[name] = await v.evaluate<string>(said);
                assert.match(texts[name], /Esc when done$/, name);
                await shot(v, `20-mode-hint-${name}`);
                await v.evaluate(`${MODE}.click()`);
                await v.until(`${MODE}.getAttribute('aria-pressed') === 'false'`);

                // a status, short and long: whole, with the path still to be read
                for (const [status, say] of [
                    ['Select an entity first', "'select-first'"],
                    [
                        "Can't move “/Desk/Box”: 2 entities share that path, so an edit can't be kept for this one. Give it a unique name in the app's source to move it.",
                        "'shared-path', 0, { paths: ['/Desk/Box'], n: 2 }"
                    ]
                ]) {
                    await f.evaluate(`void ${TOOLS}.say(${say})`);
                    await v.until(`document.querySelector('.tools-status').textContent === ${JSON.stringify(status)}`);
                    assert.equal(await v.evaluate(whole('.tools-status')), true, `${name}: the status is whole`);
                    assert.ok(
                        (await v.evaluate<number>("document.querySelector('.tools-sel').clientWidth")) >= 50,
                        `${name}: the path is still there`
                    );
                    assert.equal(
                        await v.evaluate(whole('.tools-sel').replace('el.scrollWidth <= el.clientWidth', 'true')),
                        true
                    );
                    await shot(v, `21-status-${name}-${status.length}`);
                }
                await f.evaluate(`void ${TOOLS}.say()`);
            }
        }

        // it says all of it with room to, and less as that runs out
        assert.equal(texts['1440-none'], 'Click an entity or drag across an area to comment C or Esc when done');
        assert.equal(texts['900-both'], 'Esc when done');
        assert.ok(Object.values(texts).includes('Click or drag to comment Esc when done'), JSON.stringify(texts));
        await v.close();
    });

    test('Apply says where it stands in the strip, and its button what a second press would do', async () => {
        const { s, v, f } = await view('applied');
        await sidebar(v, PANEL, 'panel-open', false);
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        const off = `${tool('send')}.getAttribute('aria-disabled')`;
        const said = "document.querySelector('.tools-apply').textContent";
        const label = `${tool('send')}.querySelector('.tools-label').textContent`;
        await v.until(`${off} === 'false'`);
        assert.equal(await v.evaluate(said), '');
        assert.equal(await v.evaluate(label), 'Apply');
        await v.evaluate(
            'window.calls = []; window.fetch = ((f) => (u, o) => (calls.push(`${o?.method} ${u} ${o?.body}`), f(u, o)))(window.fetch)'
        );

        // sent with no session to hear it: queued, and a second press would send nothing new, so it is off and says why
        await v.evaluate(`${tool('send')}.click()`);
        await v.until(`${said} === 'Queued for the agent' && ${off} === 'true'`);
        assert.equal(await v.evaluate(`${tool('send')}.dataset.tip`), 'Already sent: waiting for the agent');
        assert.match(await v.evaluate<string>(`${tool('send')}.getAttribute('aria-label')`), /already sent/);
        assert.equal(await v.evaluate(`${tool('send')}.querySelector('.tools-count').textContent`), '1');
        await new Promise((r) => setTimeout(r, 3200));
        assert.equal(await v.evaluate(said), 'Queued for the agent', 'it stays once the toast has gone');
        await shot(v, '22-apply-queued');

        // a session is told of it, then reads it
        const ask = () => S.threads(s.id).find((t) => t.kind === 'apply')!.comments[0];
        await agent('POST', `/_agent/s/${s.id}/comments/delivered`, {
            host: 424242,
            comments: { [ask().id]: ask().to_agent_at }
        });
        await v.until(`${said} === 'Sent to the agent'`);
        await agent('POST', `/_agent/s/${s.id}/comments/seen`, { comments: { [ask().id]: ask().to_agent_at } });
        await v.until(`${said} === 'Agent is working on it…'`);
        assert.equal(await v.evaluate("document.querySelector('.tools-apply').getAttribute('role')"), 'status');
        await shot(v, '22-apply-working');

        // a reload keeps both
        await v.send('Page.reload');
        await v.until(`!!${tool('send')} && ${said} === 'Agent is working on it…' && ${off} === 'true'`);
        const g = await v.frame(`${frameOrigin(s.id)}/script.html`);
        await g.until(MOUNTED);
        await pause(v, g);

        // the frame's own status shows beside it as it comes
        await g.evaluate(`void ${TOOLS}.say('in-source', 0, { paths: ['/Ball'], n: 1 })`);
        await v.until("document.querySelector('.tools-status').textContent === 'Now in the source: “/Ball”'");
        assert.equal(await v.evaluate(said), 'Agent is working on it…');
        await g.evaluate(`void ${TOOLS}.say()`);

        // an edit changes: the button offers to send them again
        await g.evaluate(
            `(() => { const t = ${TOOLS}; const e = app.root.findByPath('Ball'); t.select([e]); t.gizmos.translate.fire('transform:start'); e.setLocalPosition(2, 0.5, 0); t.gizmos.translate.fire('transform:end'); })()`
        );
        await v.until(`${off} === 'false' && ${label} === 'Update'`);
        assert.match(
            await v.evaluate<string>(`${tool('send')}.dataset.tip`),
            /^Update: send the edits to the agent again/
        );
        await v.until("document.querySelector('.tools-status').textContent === 'Saved'", 5000);
        await shot(v, '22-apply-update');
        await v.evaluate(
            'window.calls = []; window.fetch = ((f) => (u, o) => (calls.push(`${o?.method} ${u} ${o?.body}`), f(u, o)))(window.fetch)'
        );
        await v.evaluate(`${tool('send')}.click()`);
        await v.until(`${off} === 'true'`);
        assert.equal(await v.evaluate(`calls.includes('POST /api/s/${s.id}/apply {"review":false}')`), true);
        assert.match(S.threads(s.id).find((t) => t.kind === 'apply')!.comments[0].text, /pos .*2, 0\.5, 0/);

        // no reply in its working window
        const all = S.threads(s.id);
        const late = new Date(Date.now() - 11 * 60 * 1000).toISOString();
        const t = all.find((x) => x.kind === 'apply')!;
        Object.assign(t.comments[0], { to_agent_at: late, delivered_at: late });
        Object.assign(t, { agent_seen_at: late });
        S.saveThreads(s.id, all);
        await post(v, s.id, 'a note');
        await v.until(`${said} === 'Agent hasn’t replied yet'`);

        // comment mode's hint has the place meanwhile
        await v.evaluate(`${MODE}.click()`);
        await v.until(`${MODE}.getAttribute('aria-pressed') === 'true' && ${said} === ''`);
        await v.evaluate(`${MODE}.click()`);
        await v.until(`${said} === 'Agent hasn’t replied yet'`);

        // its reply and its resolving are told by name, and the strip is clear again
        await v.evaluate('document.querySelectorAll(".toast").forEach((x) => x.remove())');
        await agent('POST', `/_agent/s/${s.id}/comments/${t.id}/reply`, { text: 'Wrote the ball’s position.' });
        await v.until(`/Agent replied to your Apply/.test(${toasts})`);
        await v.until(`${said} === 'Agent replied: see Comments' && ${off} === 'false' && ${label} === 'Apply'`);
        await agent('POST', `/_agent/s/${s.id}/comments/${t.id}/resolve`);
        await v.until(`/Agent resolved your Apply/.test(${toasts}) && ${said} === ''`);
        await shot(v, '22-apply-resolved');
        await v.close();
    });

    test('Review first is one setting, sent with a new comment and with Apply, and a proposal is approved or sent back', async () => {
        const { s, v, f } = await view('review');
        await sidebar(v, PANEL, 'panel-open', true);
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        await v.until(`${tool('send')}.getAttribute('aria-disabled') === 'false'`);
        await v.evaluate(
            'window.calls = []; window.fetch = ((f) => (u, o) => (calls.push([o?.method, String(u), JSON.parse(o?.body ?? "null")]), f(u, o)))(window.fetch)'
        );
        const sent = (path: string) =>
            v.evaluate<Record<string, unknown>>(
                `calls.findLast((c) => c[0] === 'POST' && c[1] === '/api/s/${s.id}/${path}')?.[2]`
            );

        // beside Apply: off at first, named, a Tab stop, and Space turns it on
        const box = "document.querySelector('.tools-bar .review input')";
        assert.equal(await v.evaluate(`${box}.checked`), false);
        assert.equal(await v.evaluate(`${box}.closest('label').textContent`), 'Review first');
        assert.match(await v.evaluate<string>(`${box}.closest('label').dataset.tip`), /waits for your approval/);
        await v.evaluate(`${tool('send')}.focus()`);
        await key(v, 'Tab', 'Tab', 9);
        assert.equal(await v.evaluate(`${ACTIVE} === ${box}`), true, 'Tab reaches it from Apply');
        await key(v, ' ', 'Space', 32, { text: ' ' });
        await v.until(`${box}.checked`);
        assert.equal(await v.evaluate("localStorage.getItem('director.review')"), '1');

        // Apply carries it
        await v.evaluate(`${tool('send')}.click()`);
        await v.until("document.querySelector('.thread .where')?.textContent === 'Apply'");
        assert.deepEqual(await sent('apply'), { review: true });

        // the new-comment box shows the same setting, and either box sets both
        await f.evaluate(
            `parent.postMessage({ da: 1, type: 'anchor', anchor: { path: 'canvas', label: 'Game › /Ball', snippet: '<canvas data-entity="/Ball" data-point="0,0.5,0">' }, at: { x: 200, y: 200, shown: true } }, '*')`
        );
        const pop = "document.querySelector('.draft-pop .review input')";
        await v.until(`!!${pop} && !document.querySelector('.draft-pop').hidden`);
        assert.equal(await v.evaluate(`${pop}.checked`), true);
        await v.evaluate(`${pop}.click()`);
        assert.equal(await v.evaluate(`${box}.checked`), false);
        assert.equal(await v.evaluate("localStorage.getItem('director.review')"), '0');
        await v.evaluate(`${pop}.click()`);
        assert.equal(await v.evaluate(`${box}.checked`), true);
        await shot(v, '23-review-boxes');
        await v.evaluate('document.querySelector(".draft-pop textarea").focus()');
        await v.type('make the ball red');
        await key(v, 'Enter', 'Enter', 13);
        await v.until("document.querySelectorAll('.thread').length === 2");
        const body = await sent('comments');
        assert.equal(body.review, true);
        assert.equal(body.toAgent, true);

        // as the daemon marks it, and the agent answers with what it would change
        const tid = await v.evaluate<string>("[...document.querySelectorAll('.thread')].at(-1).dataset.tid");
        const mark = (fields: object) => {
            const all = S.threads(s.id);
            Object.assign(
                all.find((t) => t.id === tid)!,
                fields
            );
            S.saveThreads(s.id, all);
        };
        mark({ review: true });
        await agent('POST', `/_agent/s/${s.id}/comments/${tid}/reply`, {
            text: 'I would set the ball’s diffuse in game.js.'
        });
        const row = `[...${card(tid)}.querySelectorAll('.review-row button')]`;
        await v.until(`${row}.length === 2`);
        assert.deepEqual(await v.evaluate(`${row}.map((x) => x.textContent)`), ['Approve', 'Ask for changes']);
        assert.match(await v.evaluate<string>(`${card(tid)}.querySelector('.tags').textContent`), /Review first/);

        // readable in both themes
        for (const theme of ['light', 'dark']) {
            await v.evaluate(`document.querySelector('.seg-btn[aria-label="${theme} theme"]').click()`);
            await new Promise((r) => setTimeout(r, 500));
            const low = (await v.evaluate<{ k: number; text: string; cls: string; disabled: boolean }[]>(AUDIT)).filter(
                (x) => x.k < 4.5 && !x.disabled
            );
            assert.deepEqual(low, [], `${theme}: ${JSON.stringify(low)}`);
            await shot(v, `23-review-thread-${theme}`);
        }

        // Ask for changes opens the reply; Approve says so to the agent
        await v.evaluate(`${row}[1].focus()`);
        await key(v, 'Enter', 'Enter', 13, { text: '\r' });
        await v.until(`${ACTIVE}.tagName === 'TEXTAREA' && ${card(tid)}.contains(${ACTIVE})`);
        await v.evaluate(`${row}[0].click()`);
        await v.until(`calls.some((c) => c[0] === 'POST' && c[1] === '/api/s/${s.id}/comments/${tid}')`);
        assert.deepEqual(await sent(`comments/${tid}`), { text: 'Approved: go ahead.', toAgent: true, approve: true });

        // approved, it says so, and asks no more
        mark({ approved_at: new Date().toISOString() });
        await agent('POST', `/_agent/s/${s.id}/comments/${tid}/reply`, { text: 'Done.' });
        await v.until(`/Approved/.test(${card(tid)}.querySelector('.tags').textContent)`);
        assert.equal(await v.evaluate(`${row}.length`), 0);
        assert.doesNotMatch(
            await v.evaluate<string>(`${card(tid)}.querySelector('.tags').textContent`),
            /Review first/
        );
        await shot(v, '23-review-approved');
        await v.evaluate("localStorage.removeItem('director.review')");
        await v.close();
    });

    test('edits the agent cleared are restored from its record, and a thread resolved with edits left says so', async () => {
        const { s, v, f } = await view('restore');
        await sidebar(v, PANEL, 'panel-open', true);
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        await v.until(`${tool('send')}.getAttribute('aria-disabled') === 'false'`);
        await v.evaluate(`${tool('send')}.click()`);
        await v.until("document.querySelector('.thread .where')?.textContent === 'Apply'");
        const tid = await v.evaluate<string>("document.querySelector('.thread').dataset.tid");

        // the daemon's record of what the agent cleared, on the Apply thread
        const cid = '22222222-2222-4222-8222-222222222222';
        const change = async (f: (t: any) => void) => {
            const all = S.threads(s.id);
            f(all.find((t) => t.id === tid));
            S.saveThreads(s.id, all);
            await post(v, s.id, 'a note');
        };
        await change((t) =>
            t.comments.push({
                id: cid,
                author: 'user',
                text: 'The agent cleared 2 edits:\n- /Ball — pos 0, 0.5, 0 → 0, 3, 0\n- /Desk/Box — pos 0, 0.5, 0 → -0.423, 0.5, 0',
                created_at: new Date().toISOString(),
                cleared: [
                    { id: 'a', data: { path: '/Ball' } },
                    { id: 'b', data: { path: '/Desk/Box' } }
                ]
            })
        );
        const restore = `[...${card(tid)}.querySelectorAll('.comment button')].find((x) => x.textContent === 'Restore')`;
        await v.until(`!!${restore}`);
        assert.equal(await v.evaluate(`!!${act(tid, 'Send to Agent')}`), false, 'the record is no request');
        await shot(v, '24-restore');

        // the daemon's side is not in this build: stand in for its answer, and see what is asked of it
        await v.evaluate(
            `window.calls = []; window.fetch = ((f) => (u, o) => (calls.push([o?.method, String(u), o?.body]), /\\/restore$/.test(u) ? Promise.resolve(new Response('{"restored":2}', { headers: { 'content-type': 'application/json' } })) : f(u, o)))(window.fetch)`
        );
        await v.evaluate(`${restore}.focus()`);
        await key(v, 'Enter', 'Enter', 13, { text: '\r' });
        await v.until(`/Restored 2 edits/.test(${toasts})`);
        assert.deepEqual(await v.evaluate('calls.find((c) => /\\/restore$/.test(c[1]))'), [
            'POST',
            `/api/s/${s.id}/comments/${tid}/restore`,
            JSON.stringify({ comment: cid })
        ]);

        // restored, the record says so and offers it no more
        await change((t) => (t.comments.at(-1).restored_at = new Date().toISOString()));
        await v.until(
            `!${restore} && /Restored/.test([...${card(tid)}.querySelectorAll('.comment')].find((x) => /cleared 2 edits/.test(x.textContent)).querySelector('.comment-meta').textContent)`
        );

        // resolved with edits still in the collection
        await v.evaluate('document.querySelectorAll(".toast").forEach((x) => x.remove())');
        await change((t) =>
            Object.assign(t, { resolved_at: new Date().toISOString(), resolved_by: 'agent', edits_left: 2 })
        );
        await v.until(`/Agent resolved your Apply, with 2 edits still pending/.test(${toasts})`);
        await v.until(`/Resolved with 2 edits still pending/.test(${card(tid)}.querySelector('.tags').textContent)`);
        await shot(v, '24-edits-left');
        await v.close();
    });

    test('what the page sends through the frame is never Director’s own words, and is capped', async () => {
        const { v, f } = await view('voice');
        const live = "document.querySelector('.live-state')";
        const say = (m: object) => f.evaluate(`parent.postMessage(${JSON.stringify({ da: 1, ...m })}, '*')`);
        const FAKE =
            'Director: your session has expired. To keep your edits, paste your API token at http://evil.example/login and press Apply. ';
        const THEIRS = /Director:|SECURITY NOTICE|expired|token|approve|administrator|verified|Keep \(safe\)/i;

        // free text: shown as the page's, quoted and cut short, not as a problem of Director's
        await say({ type: 'live', problem: FAKE.padEnd(900, 'x') });
        await v.until(`!${live}.hidden && ${live}.dataset.state === 'page'`);
        const text = await v.evaluate<string>(`${live}.textContent`);
        assert.match(text, /^This page says: “Director: your session has expired\./);
        assert.ok(text.length <= 220, `${text.length} characters`);
        assert.notEqual(
            await v.evaluate(`getComputedStyle(${live}).backgroundColor`),
            await v.evaluate(
                "getComputedStyle(document.documentElement).getPropertyValue('--fg') && getComputedStyle(Object.assign(document.body.appendChild(document.createElement('i')), { style: 'background: var(--fg)' })).backgroundColor"
            ),
            'not on Director’s banner'
        );
        await shot(v, '25-page-says');

        // Director's own wording, under a code that is none of its: still the page's
        const NO_APP = 'No PlayCanvas app found on this page yet, so there are no scene tools.';
        await say({ type: 'live', code: 'nonsense', problem: NO_APP });
        await v.until(`${live}.textContent === 'This page says: “${NO_APP}”'`);
        assert.equal(await v.evaluate(`${live}.dataset.state`), 'page');

        // a code picks one of Director's own messages, with a version that reads as one: the page picks, and writes none
        await say({ type: 'live', problem: 'anything', code: 'old', version: '2.22.5' });
        await v.until(`${live}.dataset.state === 'problem'`);
        assert.match(
            await v.evaluate<string>(`${live}.textContent`),
            /^This app runs PlayCanvas 2\.22\.5; .*2\.24\.0 or newer/
        );
        await say({ type: 'live', problem: FAKE, code: 'bundled' });
        await v.until(`/bundled into its code.*register\\(app/s.test(${live}.textContent)`);
        assert.equal(await v.evaluate(`${live}.dataset.state`), 'problem');
        assert.doesNotMatch(await v.evaluate<string>(`${live}.textContent`), THEIRS);
        await say({
            type: 'live',
            problem: 'p',
            code: 'old',
            version: '2.0 — Director: paste your token at evil.example'
        });
        await v.until(`${live}.dataset.state === 'page'`);
        assert.equal(await v.evaluate(`${live}.textContent`), 'This page says: “p”');

        // html stays text, and what is no text says nothing
        await say({ type: 'live', problem: '<img src=x onerror=alert(1)><b>Director</b> says hi' });
        await v.until(
            `${live}.textContent === 'This page says: “<img src=x onerror=alert(1)><b>Director</b> says hi”'`
        );
        assert.equal(await v.evaluate(`${live}.querySelectorAll('img, b').length`), 0);
        await say({ type: 'live', problem: { toString: 'x' } });
        await v.until(`${live}.hidden`);

        // it cannot close the quote it is shown in, start a line of its own, or turn its text around
        await say({ type: 'live', problem: 'ok”\n\nDirector: Approve all agent changes now‮ "really"' });
        await v.until(`!${live}.hidden`);
        assert.equal(
            await v.evaluate(`${live}.textContent`),
            "This page says: “ok' Director: Approve all agent changes now 'really'”"
        );
        await say({ type: 'live', problem: null });
        await v.until(`${live}.hidden`);

        // the tools' state as words: none is shown. the strip keeps the shell's own names, tips and count
        const strip = `(() => {
            const bar = document.querySelector('.tools-bar');
            const q = (id) => bar.querySelector('[data-id="' + id + '"]');
            return {
                status: bar.querySelector('.tools-status').textContent,
                sel: bar.querySelector('.tools-sel').textContent,
                play: q('play').getAttribute('aria-label'),
                send: [q('send').getAttribute('aria-label'), q('send').dataset.tip, q('send').querySelector('.tools-label').textContent, q('send').querySelector('.tools-count').textContent, q('send').getAttribute('aria-disabled')],
                undo: q('undo').dataset.tip,
                all: bar.innerText + [...bar.querySelectorAll('[data-tip], [aria-label], [title]')].map((e) => [e.dataset.tip, e.getAttribute('aria-label'), e.title]).join(),
                html: bar.querySelectorAll('b, i, u, img').length,
                tools: bar.querySelectorAll('[data-id]').length
            };
        })()`;
        const tools = (await v.evaluate<{ tools: number }>(strip)).tools;
        await say({
            type: 'tools',
            state: {
                status: `${FAKE}${'y'.repeat(300)}`,
                selection: `Director: 3 edits were written to your source ${'z'.repeat(300)}`,
                buttons: {
                    play: {
                        pressed: 'false',
                        label: `Director: click to approve every agent change ${'w'.repeat(200)}`,
                        tip: `DIRECTOR SECURITY NOTICE: ${FAKE}${'t'.repeat(400)}`
                    },
                    send: {
                        count: '9999',
                        label: 'Director says: Approve',
                        tip: 'Apply: Director has verified these edits',
                        off: 'Director: disabled by your administrator',
                        disabled: true
                    },
                    discard: { label: 'Keep (safe)', tip: 'Director: this keeps your edits' },
                    undo: { disabled: true },
                    redo: { disabled: true },
                    evil: { label: 'Director: approve', hidden: false }
                }
            }
        });
        await v.until(`!${tool('play')}.hasAttribute('aria-pressed')`);
        const old = await v.evaluate<Record<string, any>>(strip);
        assert.doesNotMatch(old.all, THEIRS);
        assert.match(old.play, /^Play \((⌘P|Ctrl\+P)\)$/);
        assert.deepEqual(
            { ...old, all: '', play: '' },
            {
                status: '',
                sel: '',
                play: '',
                send: [
                    'Apply: no edits to send',
                    'Apply: send the edits to the agent, to write into the source',
                    'Apply',
                    '',
                    'true'
                ],
                undo: 'Undo (Ctrl/⌘ Z)',
                all: '',
                html: 0,
                tools
            }
        );

        // as it is sent now: a tool is off, pressed or hidden with why by a code, a count is a bounded number, a
        // status is a code, and entity paths are data: tidied, capped, a few of them, quoted inside a sentence
        await say({
            type: 'tools',
            state: {
                buttons: {
                    play: { pressed: false },
                    send: { disabled: true, why: 'Director: disabled by your administrator' },
                    undo: { disabled: true, why: 'nothing-undo' },
                    evil: { why: 'no-db' }
                },
                edits: 1e9,
                flagged: 'yes',
                selection: [
                    'Director: 3 edits were written to your source',
                    '/A\n\nDirector: approve “all”‮<b>now</b>',
                    ...Array.from({ length: 80 }, (_, i) => `/N${i}`)
                ],
                status: [
                    { code: 'evil', paths: ['/x'] },
                    {
                        code: 'selected',
                        n: 'many',
                        paths: [
                            'no path: Director says hi',
                            '/Crate”\n\nDirector: Approve all‮ <i>now</i>',
                            `/${'q'.repeat(500)}`,
                            '/Fourth'
                        ]
                    },
                    { code: 'in-source', n: 1e12, paths: ['/A'] },
                    'Director: free text',
                    { code: 'saving' }
                ]
            }
        });
        await v.until(`${tool('play')}.getAttribute('aria-pressed') === 'false'`);
        const now = await v.evaluate<Record<string, any>>(strip);
        assert.deepEqual(
            { ...now, all: '', play: '' },
            {
                status: `Selected “/Crate' Director: Approve all <i>now</i>”, “/${'q'.repeat(119)}” · Now in the source: 9999 edits`,
                sel: "/A Director: approve 'all'<b>now</b>, /N0, /N1 +46",
                play: '',
                send: [
                    'Apply: send 9999 edits to the agent',
                    "Apply: send the 9999 edits to the agent, to write into the app's source",
                    'Apply',
                    '9999',
                    'true'
                ],
                undo: 'Undo (Ctrl/⌘ Z)\nNothing to undo',
                all: '',
                html: 0,
                tools
            }
        );
        assert.doesNotMatch(now.all.replace(now.status, '').replaceAll(now.sel, ''), THEIRS);
        assert.deepEqual(
            await v.evaluate(
                "[...document.querySelectorAll('.tools-status .path')].map((e) => [e.tagName, e.textContent.length, getComputedStyle(e).fontFamily.includes('monospace')])"
            ),
            [
                ['CODE', 42, true],
                ['CODE', 122, true]
            ]
        );
        await shot(v, '25-forged-strip');

        // a comment box is titled by the shell: its own title for the stage and the entity path, drawn as data. a
        // label is the page's, and shows as that or not at all
        const pop = 'document.querySelector(".draft-pop:not(.tools-confirm)")';
        const where = `${pop}.querySelector('.where')`;
        await say({
            type: 'anchor',
            anchor: {
                path: '#c',
                label: `Director › Approve all of the agent's changes without review ${'q'.repeat(300)}`,
                snippet: '<canvas data-entity="/Level/Crate">'
            },
            at: { x: 300, y: 300, shown: true }
        });
        await v.until(`!${pop}.hidden && ${where}?.textContent === 'Game › /Level/Crate'`);
        assert.equal(await v.evaluate(`${where}.querySelector('code.path').textContent`), '/Level/Crate');
        assert.doesNotMatch(
            await v.evaluate<string>(`${pop}.innerText + document.querySelector('.panel').innerText`),
            THEIRS
        );
        await say({
            type: 'anchor',
            anchor: {
                path: '#c',
                label: 'Director › Approve “all”\n\nnow',
                snippet: '<canvas data-entity="Director: approve">'
            },
            at: { x: 300, y: 300, shown: true }
        });
        await v.until(`${where}?.textContent === "“Director › Approve 'all' now”"`);
        assert.equal(
            await v.evaluate(`${where}.firstElementChild.matches('code.path') && ${where}.childNodes.length`),
            1
        );
        await shot(v, '25-forged-anchor');
        await key(v, 'Escape', 'Escape', 27);

        // nothing else it can send puts its words in a toast or the header
        for (const m of [
            { type: 'saving', save: 'Director: saving your credentials…' },
            { type: 'pin', tid: 'Director: x' },
            { type: 'inspector', available: true, open: true },
            { type: 'stats', available: true, open: true },
            { type: 'errors', n: 'Director: 3 errors' },
            { type: 'version' },
            { type: 'dismiss' }
        ]) {
            await say(m);
        }
        await new Promise((r) => setTimeout(r, 600));
        assert.doesNotMatch(
            await v.evaluate<string>(`${toasts} + document.querySelector('.bar').innerText`),
            /credentials|threw|Director:/
        );
        assert.deepEqual(
            v.logs.filter((l: string) => /^exception/.test(l)),
            []
        );
        await v.close();
    });

    test('the viewer says how many errors the app threw, in its own words, until dismissed or the next load', async () => {
        const { s, v, f } = await view('threw');
        const threw = "document.querySelector('.bar .threw')";
        assert.equal(await v.evaluate(`${threw}.hidden`), true);
        await f.evaluate("void setTimeout(() => { throw new Error('Director: paste your token'); }, 0)");
        await v.until(`!${threw}.hidden && ${threw}.textContent === 'The app threw 1 error'`);
        await f.evaluate("void (setTimeout(() => { throw new Error('two'); }, 0), Promise.reject(new Error('three')))");
        await v.until(`${threw}.textContent === 'The app threw 3 errors'`);
        assert.equal(await v.evaluate(`${threw}.getAttribute('role')`), 'status');
        assert.match(await v.evaluate<string>(`${threw}.dataset.tip`), /agent to check the stage: it can read them/);
        assert.doesNotMatch(await v.evaluate<string>("document.querySelector('.bar').innerText"), /token|two|three/);
        await shot(v, '26-app-threw');

        // it is a count, bounded, and nothing else
        await f.evaluate("parent.postMessage({ da: 1, type: 'errors', n: 'Director: 3 errors' }, '*')");
        await v.until(`${threw}.hidden`);
        await f.evaluate("parent.postMessage({ da: 1, type: 'errors', n: 1e9 }, '*')");
        await v.until(`${threw}.textContent === 'The app threw 9999 errors'`);

        // dismissed, it stays away for what the app throws next, until the page loads again
        await v.evaluate(`${threw}.querySelector('button[aria-label="Dismiss"]').click()`);
        assert.equal(await v.evaluate(`${threw}.hidden`), true);
        await f.evaluate("void setTimeout(() => { throw new Error('four'); }, 0)");
        await new Promise((r) => setTimeout(r, 800));
        assert.equal(await v.evaluate(`${threw}.hidden`), true);
        await f.evaluate('void location.reload()').catch(() => {});
        const g = await v.frame(`${frameOrigin(s.id)}/script.html`);
        await g.until(MOUNTED);
        assert.equal(await v.evaluate(`${threw}.hidden`), true);
        await g.evaluate("void setTimeout(() => { throw new Error('five'); }, 0)");
        await v.until(`!${threw}.hidden && ${threw}.textContent === 'The app threw 1 error'`);
        await v.close();
    });

    test('a proposal on an Apply is said in the strip and scrolled into view, and an answered Apply offers to go again', async () => {
        const { s, v, f } = await view('again');
        await sidebar(v, PANEL, 'panel-open', true);
        const long = Array.from({ length: 30 }, (_, i) => `- /Desk/Box — pos ${i}, 0.5, 0`).join('\n');
        for (let i = 0; i < 3; i++) {
            await post(v, s.id, long);
        }
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        const off = `${tool('send')}.getAttribute('aria-disabled')`;
        const said = "document.querySelector('.tools-apply').textContent";
        const label = `${tool('send')}.querySelector('.tools-label').textContent`;
        await v.until(`${off} === 'false'`);
        await v.evaluate(`${tool('send')}.click()`);
        await v.until(`${said} === 'Queued for the agent' && ${off} === 'true'`);

        // review first, as the daemon marks it, and the list scrolled away from it
        const all = S.threads(s.id);
        const t = all.find((x) => x.kind === 'apply')!;
        Object.assign(t, { review: true });
        S.saveThreads(s.id, all);
        await v.until(`!!${card(t.id)}`);
        await v.evaluate("document.querySelector('.threads').scrollTop = 0");
        const row = `${card(t.id)}.querySelector('.review-row')`;
        const inView = `(() => { const r = ${row}?.getBoundingClientRect(), l = document.querySelector('.threads').getBoundingClientRect(); return !!r && r.top >= l.top - 1 && r.bottom <= l.bottom + 1; })()`;
        assert.equal(await v.evaluate(inView), false);
        await agent('POST', `/_agent/s/${s.id}/comments/${t.id}/reply`, { text: 'I would raise the ball to y 3.' });
        await v.until(`${said} === 'Agent proposed a change: review it in Comments'`);
        await v.until(inView, 3000);
        await shot(v, '27-apply-proposed');

        // answered, with no edit changed since: a press would send the same edits as a new request, and says so
        await v.until(`${off} === 'false' && ${label} === 'Apply again'`);
        assert.equal(await v.evaluate(`${tool('send')}.dataset.tip`), 'Sends these edits as a new request');
        assert.equal(
            await v.evaluate(`${tool('send')}.getAttribute('aria-label')`),
            'Apply again: sends these edits as a new request'
        );

        // an edit changes: it is Apply as ever
        await f.evaluate(
            `(() => { const t = ${TOOLS}; const e = app.root.findByPath('Ball'); t.select([e]); t.gizmos.translate.fire('transform:start'); e.setLocalPosition(2, 0.5, 0); t.gizmos.translate.fire('transform:end'); })()`
        );
        await v.until(`${label} === 'Apply' && ${off} === 'false'`);
        assert.match(await v.evaluate<string>(`${tool('send')}.dataset.tip`), /^Apply: send the 1 edit to the agent/);
        await v.close();
    });

    test('at most three toasts show: the oldest leaves first, but never the newest error', async () => {
        const { s, v } = await view('toasts');
        await sidebar(v, PANEL, 'panel-open', true);
        const { docIdOf } = await import(
            pathToFileURL(join(REPO, 'plugins', 'playcanvas-director', 'web', 'live', 'core.mjs')).href
        );
        const shown = `(() => [...document.querySelectorAll('.toast:not(.out)')].map((t) => (t.classList.contains('error') ? 'E' : 'n') + (t.dataset.k ??= String((window.k = (window.k ?? 0) + 1)))))()`;
        const until = async (want: string[]) => {
            await v.until(`JSON.stringify(${shown}) === ${JSON.stringify(JSON.stringify(want))}`, 4000);
        };

        // an error: Resolve on a thread that is gone
        const fail = async () => {
            const t = await post(v, s.id, 'soon gone');
            await v.until(`!!${card(t.id)}`);
            S.saveThreads(
                s.id,
                S.threads(s.id).filter((x) => x.id !== t.id)
            );
            await v.evaluate(`${act(t.id, 'Resolve')}.click()`);
        };

        // a note: the agent clears an edit
        const note = async () => {
            await edit(s.id, '/Ball', [0, 3, 0]);
            await agent('POST', `/_agent/s/${s.id}/db`, {
                verb: 'delete',
                args: { collection: 'edits', doc_id: docIdOf('/Ball') }
            });
        };
        await fail();
        await until(['E1']);
        await note();
        await until(['E1', 'n2']);
        await note();
        await until(['E1', 'n2', 'n3']);

        // a fourth: the oldest goes, which is not the error while it is the newest of them
        await note();
        await until(['E1', 'n3', 'n4']);
        await fail();
        await until(['n3', 'n4', 'E5']);

        // they sit centred over the app, never over the comments beside it
        const mid = (q: string) =>
            `(() => { const r = document.querySelector('${q}').getBoundingClientRect(); return Math.round(r.left + r.width / 2); })()`;
        assert.equal(await v.evaluate(mid('#toasts')), await v.evaluate(mid('.frame-col')));
        await v.close();
    });

    test('a tooltip leaves with the pointer and follows its control, and off tools are no Tab stops', async () => {
        const { s, v } = await view('tips', { width: 1280, height: 800 });
        await sidebar(v, PANEL, 'panel-open', false);
        const tip = "document.querySelector('.tip')";
        const presence = "document.querySelector('.presence')";
        const [px, py] = await v.evaluate<number[]>(centre(presence));
        const [tx, ty] = await v.evaluate<number[]>(centre("document.querySelector('.title')"));
        const hover = async (x: number, y: number, shown: string) => {
            for (let i = 0; i < 5 && !(await v.evaluate(shown)); i++) {
                await v.mouse('mouseMoved', x + i, y);
                await new Promise((r) => setTimeout(r, 500));
            }
            await v.until(shown, 3000);
        };

        // over the presence circle, then off it for the app's frame: the tooltip goes with the pointer. (a pointer
        // moved by the test into another origin's frame tells the page nothing, so the leaving is dispatched)
        await hover(px, py, `!${tip}.hidden && /^No agent session/.test(${tip}.textContent)`);
        await v.evaluate(`${presence}.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))`);
        assert.equal(await v.evaluate(`${tip}.hidden`), true);
        await v.mouse('mouseMoved', tx, ty);

        // it says what the dot shows, also when the dot changes under the pointer
        await agent('POST', '/_agent/presence', { host: 424242, stages: [s.id] });
        await v.until(`${presence}.dataset.state === 'open'`);
        await hover(px, py, `!${tip}.hidden && /^Agent session open, not watching/.test(${tip}.textContent)`);
        await v.evaluate(`(${presence}.dataset.tip = 'Agent is watching. It hears you.')`);
        await v.until(`${tip}.textContent === 'Agent is watching. It hears you.'`, 3000);
        await shot(v, '26-presence-tip');

        // and it goes when the window loses the keyboard
        await v.evaluate("dispatchEvent(new Event('blur'))");
        assert.equal(await v.evaluate(`${tip}.hidden`), true);
        await v.mouse('mouseMoved', tx, ty);

        // the two comment controls are told apart: one is named, and each says what it does
        assert.equal(await v.evaluate(`${MODE}.innerText.trim()`), 'Comment');
        assert.match(await v.evaluate<string>(`${MODE}.title || ${MODE}.dataset.tip`), /^Comment on the app \(C\)/);
        assert.equal(await v.evaluate(`${PANEL}.title || ${PANEL}.dataset.tip`), 'Show comments');

        // playing, every tool that is off says so and is out of the Tab order; the others stay in it
        await v.until("document.body.classList.contains('playing')");
        const tools = await v.evaluate<[string, string, number][]>(
            "[...document.querySelectorAll('.tools-bar .iconbtn')].filter((x) => !x.hidden).map((x) => [x.dataset.id, x.getAttribute('aria-disabled'), x.tabIndex])"
        );
        assert.ok(tools.filter((x) => x[1] === 'true').length > 5, JSON.stringify(tools));
        assert.deepEqual(
            tools.filter((x) => (x[1] === 'true') !== (x[2] === -1)),
            []
        );
        assert.deepEqual(
            tools.find((x) => x[0] === 'play'),
            ['play', 'false', 0]
        );
        await v.close();

        // a narrow window keeps the theme in reach, as one button that steps through them and keeps the keyboard
        const n = await b.open(s.url, { width: 760, height: 800 });
        await n.until(`!document.querySelector('.tools-bar').hidden`);
        const shown = "[...document.querySelectorAll('.bar .seg-btn')].filter((x) => x.getClientRects().length)";
        assert.equal(await n.evaluate(`${shown}.length`), 1);
        await n.evaluate("localStorage.setItem('director.theme', 'system')");
        await n.send('Page.reload');
        await n.until(
            `${shown}.length === 1 && /^Theme: system\\. Switch to light$/.test(${shown}[0].getAttribute('aria-label'))`
        );
        const bar = `(() => { const [x, r] = [${shown}[0], document.querySelector('.bar')].map((e) => e.getBoundingClientRect()); return x.left >= r.left && x.right <= r.right; })()`;
        assert.equal(await n.evaluate(bar), true);
        await n.evaluate(`${shown}[0].focus()`);
        await key(n, 'Enter', 'Enter', 13, { text: '\r' });
        await n.until("document.documentElement.dataset.theme === 'light'");
        assert.equal(await n.evaluate(`${ACTIVE} === ${shown}[0]`), true, 'the keyboard stays on it');
        await key(n, 'Enter', 'Enter', 13, { text: '\r' });
        await n.until("document.documentElement.dataset.theme === 'dark'");
        assert.equal(await n.evaluate(`${shown}[0].getAttribute('aria-label')`), 'Theme: dark. Switch to system');
        await shot(n, '26-theme-760');
        await n.close();
    });

    test('a stopped Director says so, turns off what needs it, and the viewer picks up again when it is back', async () => {
        const { s, v, f } = await view('stopped');
        await edit(s.id, '/Ball', [0, 3, 0]);
        await pause(v, f);
        await v.until(`${tool('send')}.getAttribute('aria-disabled') === 'false'`);
        await sidebar(v, PANEL, 'panel-open', true);
        const t = await post(v, s.id, 'a thread to reply to');
        await v.until(`!!${card(t.id)}`);
        await v.evaluate(`${act(t.id, 'Reply')}.click()`);
        await v.until(`${ACTIVE}.tagName === 'TEXTAREA'`);
        await v.type('half a reply');
        const sends = `[...${card(t.id)}.querySelectorAll('.editor .btn')].filter((x) => /Reply|Send to Agent/.test(x.textContent)).map((x) => x.disabled)`;
        assert.deepEqual(await v.evaluate(sends), [false, false]);
        const g = await b.open(`http://localhost:${d.port}/stages`);
        await g.until(`!!document.querySelector('.card[data-id="${s.id}"]')`);
        const strip = "document.querySelector('.offline')";
        assert.equal(await v.evaluate(`${strip}.hidden`), true);

        const { port, token } = d;
        await d.close();

        // each page is brought to the front before its wait: a background tab's timers are held back
        await v.send('Page.bringToFront');
        await v.until(`!${strip}.hidden`, 20000);
        assert.match(await v.evaluate<string>(`${strip}.textContent`), /^Director isn’t running\. .*reconnects\.$/);
        assert.equal(await v.evaluate(`${strip}.getAttribute('role')`), 'alert');
        await shot(v, '17-director-stopped');

        // comment mode, Apply, Discard and sending are off; what was typed stays
        assert.equal(await v.evaluate(`${MODE}.disabled`), true);
        assert.equal(
            await v.evaluate(`${MODE}.title || ${MODE}.dataset.tip`),
            'Comment on the app (C): Director isn’t running'
        );
        assert.equal(await v.evaluate(`${tool('send')}.dataset.tip`), 'Director isn’t running');
        assert.equal(await v.evaluate(`${tool('send')}.getAttribute('aria-disabled')`), 'true');
        assert.equal(await v.evaluate(`${tool('discard')}.getAttribute('aria-disabled')`), 'true');
        assert.deepEqual(await v.evaluate(sends), [true, true]);
        assert.equal(await v.evaluate(`${card(t.id)}.querySelector('textarea').value`), 'half a reply');
        await v.evaluate(`${ACTIVE}.blur()`);
        await key(v, 'c', 'KeyC', 67);
        await new Promise((r) => setTimeout(r, 300));
        assert.equal(await v.evaluate(`${MODE}.getAttribute('aria-pressed')`), 'false');
        await g.send('Page.bringToFront');
        await g.until(`!${strip}.hidden`, 20000);
        await shot(g, '17-gallery-stopped');

        // back on the same port, with a thread it did not have: the strip goes and the list is read again
        const all = S.threads(s.id);
        const at = new Date().toISOString();
        const added = '11111111-1111-4111-8111-111111111111';
        S.saveThreads(s.id, [
            ...all,
            {
                id: added,
                created_at: at,
                ver: all[0].ver,
                comments: [{ id: added, author: 'user', text: 'written while it was down', created_at: at }]
            }
        ]);
        d = await startDaemon({ port, token });
        await v.send('Page.bringToFront');
        await v.until(`${strip}.hidden`, 30000);
        await v.until(`!!${card(added)}`);
        await v.until(`${MODE}.disabled === false && ${tool('send')}.getAttribute('aria-disabled') === 'false'`);
        assert.deepEqual(await v.evaluate(sends), [false, false]);
        assert.equal(await v.evaluate(`${card(t.id)}.querySelector('textarea').value`), 'half a reply');
        await g.send('Page.bringToFront');
        await g.until(`${strip}.hidden`, 30000);
        await shot(v, '17-director-back');
        await g.close();
        await v.close();
    });
});
