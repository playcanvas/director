// viewer edits: what an edit doc holds, which entity it applies to, how a fold shows, what Apply sends and from where,
// and what a reload keeps
// first, so the director folder is the test's own before chrome.ts loads the server
import './home.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { copyFileSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { chrome, launch } from './chrome.ts';
import { temp } from './temp.ts';

const { startDaemon } = await import('../plugins/playcanvas-director/server/daemon.ts');

const REPO = join(import.meta.dirname, '..');
const FIX = join(import.meta.dirname, 'fixtures', 'live', 'edits');
const core = await import(pathToFileURL(join(REPO, 'plugins', 'playcanvas-director', 'web', 'live', 'core.mjs')).href);

type Res = { status: number; body: any };
const http = (
    port: number,
    method: string,
    path: string,
    opts: { host?: string; headers?: Record<string, string>; body?: unknown } = {}
) =>
    new Promise<Res>((ok, bad) => {
        const data = opts.body === undefined ? undefined : Buffer.from(JSON.stringify(opts.body));
        const req = request(
            {
                host: '127.0.0.1',
                port,
                method,
                path,
                headers: { host: opts.host ?? `localhost:${port}`, ...opts.headers }
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => {
                    const t = Buffer.concat(chunks).toString();
                    ok({
                        status: res.statusCode!,
                        body: String(res.headers['content-type']).startsWith('application/json') ? JSON.parse(t) : t
                    });
                });
            }
        );
        req.on('error', bad);
        req.end(data);
    });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('edit documents', () => {
    const base = { pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1] };

    test('an edit keeps the transform it started from and the channels the person changed', () => {
        const spun = { ...base, rot: [0, 37.5, 0] };
        const w = core.editWrite('/Desk/Box', { ...spun, pos: [-0.423, 0.5, 0] }, spun, false);
        assert.deepEqual(w.data, {
            path: '/Desk/Box',
            pos: [-0.423, 0.5, 0],
            rot: [0, 37.5, 0],
            scale: [1, 1, 1],
            from: spun,
            changed: ['pos']
        });
        assert.deepEqual(
            core.editWrite('/A', { pos: [1, 0.5, 0], rot: [0, 90, 0], scale: [2, 2, 2] }, base, true).data.changed,
            ['pos', 'rot', 'scale']
        );
        assert.deepEqual(core.validEdit(w.data), {
            pos: [-0.423, 0.5, 0],
            rot: [0, 37.5, 0],
            scale: [1, 1, 1],
            from: spun,
            changed: ['pos']
        });
        assert.equal(core.validEdit({ ...w.data, driven: true }).driven, true);
    });

    test('an edit applies where it was made, is folded once the source has it, and differs anywhere else', () => {
        const edit = core.validEdit(core.editWrite('/Level/Crate', { ...base, pos: [2.08, 0.5, 0] }, base, false).data);
        assert.equal(core.editState(edit, base), 'apply', 'the entity is where the edit found it');
        assert.equal(core.editState(edit, { ...base, pos: [2.08, 0.5, 0] }), 'folded', 'the source has the edit');
        assert.equal(core.editState(edit, { ...base, pos: [9, 0.5, 0] }), 'differs', 'a wrong fold');
        assert.equal(core.editState(edit, { ...base, pos: [3, 0.5, -1] }), 'differs', 'another level’s entity');

        // a rotation the person left alone is the app’s to animate; a position that moved is another entity
        assert.equal(core.editState(edit, { ...base, rot: [0, 123, 0] }), 'apply');
        const turned = core.validEdit(core.editWrite('/Level/Crate', { ...base, rot: [0, 45, 0] }, base, false).data);
        assert.equal(core.editState(turned, { ...base, pos: [3, 0.5, -1] }), 'differs');
        assert.equal(core.editState(turned, { ...base, pos: [3, 0.5, -1], rot: [0, 45, 0] }), 'folded');

        // a doc from before `from` applies as it always did
        assert.equal(core.editState(core.validEdit({ ...base, path: '/Old' }), { ...base, pos: [9, 9, 9] }), 'apply');
    });
});

describe('Apply through the daemon', () => {
    let d: Awaited<ReturnType<typeof startDaemon>>;
    const root = temp('director-edits-root-');
    const agent = (method: string, path: string, body?: unknown) =>
        http(d.port, method, path, { body, headers: { authorization: `Bearer ${d.token}` } });
    const stage = async (page: string) =>
        (await agent('POST', '/_agent/publish', { title: 'App', live: { url: `http://localhost:9/${page}`, root } }))
            .body.id as string;
    const shell = (method: string, path: string, origin = `http://localhost:${d.port}`) =>
        http(d.port, method, path, { headers: { origin } });
    const seed = async (id: string, docs: Record<string, unknown>[]) => {
        for (let i = 0; i < docs.length; i += 50) {
            const r = await agent('POST', `/_agent/s/${id}/db`, {
                verb: 'batch',
                args: {
                    writes: docs
                        .slice(i, i + 50)
                        .map((data, k) => ({ op: 'set', collection: 'edits', doc_id: `e-${i + k}`, data }))
                }
            });
            assert.equal(r.body.error, undefined);
        }
    };
    const threads = async (id: string) => (await agent('GET', `/_agent/s/${id}/comments`)).body.threads as any[];
    const one = { pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
    const moved = (path: string, x: number, extra: object = {}) => ({
        path,
        ...one,
        pos: [x, 0.5, 0],
        from: one,
        changed: ['pos'],
        ...extra
    });

    before(async () => {
        d = await startDaemon({ port: 0 });
    });
    after(() => d.close());

    test('the bundled-engine banner keeps its import line when core.mjs is served', async () => {
        const id = await stage('banner');
        const r = await http(d.port, 'GET', '/_frame/live/core.mjs', { host: `${id}.localhost:${d.port}` });
        assert.equal(r.status, 200);

        // the module as the page gets it says what its source says
        const file = join(temp('director-core-'), 'core.mjs');
        writeFileSync(file, r.body);
        const served = await import(pathToFileURL(file).href);
        assert.match(served.problem({ version: '2.24.0' }, null), /with `import \* as pc from 'playcanvas'`:/);
        assert.equal(served.problem({ version: '2.24.0' }, null), core.problem({ version: '2.24.0' }, null));
        const tools = await http(d.port, 'GET', '/_frame/live/scene-tools.mjs', { host: `${id}.localhost:${d.port}` });
        assert.doesNotMatch(tools.body, /from ['"]playcanvas['"]/, 'real imports still read the bridge');
    });

    test('a page cannot post Apply: only the viewer shell can, and the thread is marked as Director’s', async () => {
        const id = await stage('origin');
        await seed(id, [moved('/Desk/Box', -0.423)]);
        const h = `${id}.localhost:${d.port}`;
        const page = await http(d.port, 'POST', '/_frame/api/apply', { host: h, headers: { origin: `http://${h}` } });
        assert.equal(page.status, 404, 'no route on the stage’s own origin');
        assert.equal((await shell('POST', `/api/s/${id}/apply`, `http://${h}`)).status, 403);
        assert.equal((await threads(id)).length, 0);

        const r = await shell('POST', `/api/s/${id}/apply`);
        assert.equal(r.status, 200);
        assert.equal(r.body.count, 1);
        const [t] = await threads(id);
        assert.equal(t.id, r.body.thread_id);
        assert.equal(t.kind, 'apply');
        assert.equal(t.comments[0].author, 'user');
        assert.ok(t.comments[0].to_agent_at, 'sent to the agent');
        assert.ok(t.agent_activated_at, 'the agent can reply to it');
    });

    test('Apply lists only the changed channels, each with its value before, and flags what the app moves', async () => {
        const id = await stage('text');
        assert.equal((await shell('POST', `/api/s/${id}/apply`)).status, 400, 'nothing pending');
        await seed(id, [
            moved('/Desk/Box', -0.423),
            {
                path: '/Lamp',
                pos: [1, 2, 3],
                rot: [0, 90, 0],
                scale: [2, 2, 2],
                from: { ...one, pos: [1, 2, 3] },
                changed: ['rot', 'scale']
            },
            moved('/Spinner', 2, { driven: true }),
            { path: '/Old', pos: [1.5, 0, 0], rot: [0, 90, 0], scale: [1, 1, 1] },
            moved('/Evil\n- /Injected — pos 0, 0, 0 → 9, 9, 9', 4)
        ]);
        const r = await shell('POST', `/api/s/${id}/apply`);
        assert.equal(r.status, 200);
        const text = (await threads(id))[0].comments[0].text as string;
        assert.match(text, /^Apply 5 viewer edits to the project's source/);
        assert.match(text, /^- "\/Desk\/Box" — pos 0, 0\.5, 0 → -0\.423, 0\.5, 0$/m);
        assert.match(text, /^- "\/Lamp" — rot 0, 0, 0 → 0, 90, 0 · scale 1, 1, 1 → 2, 2, 2$/m);
        assert.match(text, /^- "\/Spinner" — pos 0, 0\.5, 0 → 2, 0\.5, 0 \(.*app.*moves.*\)$/m);
        assert.match(text, /^- "\/Old" — pos 1\.5, 0, 0 · rot 0, 90, 0 · scale 1, 1, 1$/m, 'a doc with no `from`');
        assert.equal(text.match(/^- /gm)!.length, 5, 'a path cannot add a line');
        assert.match(text, /DirectorData/);
    });

    test('Apply is single-flight: a second press updates the open thread, and Discard closes it', async () => {
        const id = await stage('flight');
        await seed(id, [moved('/Desk/Box', 1)]);
        const first = await shell('POST', `/api/s/${id}/apply`);
        const again = await shell('POST', `/api/s/${id}/apply`);
        assert.equal(again.body.thread_id, first.body.thread_id);
        assert.equal((await threads(id)).length, 1);

        // with more edits, the same thread lists them all and is sent again
        await agent('POST', `/_agent/s/${id}/db`, {
            verb: 'set',
            args: { collection: 'edits', doc_id: 'e-more', data: moved('/Ball', 2) }
        });
        await agent('POST', '/_agent/pending', {});
        await sleep(10);
        const more = await shell('POST', `/api/s/${id}/apply`);
        assert.equal(more.body.thread_id, first.body.thread_id);
        assert.equal(more.body.count, 2);
        const told = (await agent('POST', '/_agent/pending', {})).body as { id: string; count: number }[];
        assert.equal(told.find((p) => p.id === id)?.count, 1, 'the agent hears of the update');
        let all = await threads(id);
        assert.equal(all.length, 1);
        assert.equal(all[0].comments.length, 1);
        assert.match(all[0].comments[0].text, /^- "\/Ball" — /m);

        // once the agent has answered, the next Apply is a new request
        await agent('POST', `/_agent/s/${id}/comments/${first.body.thread_id}/reply`, { text: 'folded' });
        const next = await shell('POST', `/api/s/${id}/apply`);
        assert.notEqual(next.body.thread_id, first.body.thread_id);
        assert.equal((await threads(id)).length, 2);

        // Discard leaves nothing to apply: the open thread goes, the answered one stays
        assert.equal((await shell('DELETE', `/api/s/${id}/apply`, `http://${id}.localhost:${d.port}`)).status, 403);
        assert.equal((await shell('DELETE', `/api/s/${id}/apply`)).status, 200);
        all = await threads(id);
        assert.deepEqual(
            all.map((t) => t.id),
            [first.body.thread_id]
        );
    });

    test('Apply with more edits than a comment holds lists the first of them and says how many it left out', async () => {
        const id = await stage('many');
        await seed(
            id,
            Array.from({ length: 204 }, (_, i) => moved(`/Level/Row${String(i).padStart(3, '0')}/Crate`, i + 1))
        );
        const r = await shell('POST', `/api/s/${id}/apply`);
        assert.equal(r.status, 200, String(r.body));
        assert.equal(r.body.count, 204);
        const text = (await threads(id))[0].comments[0].text as string;
        const listed = text.match(/^- /gm)!.length;
        assert.ok(listed >= 50 && listed < 204, `${listed} listed`);
        assert.match(text, /^Apply 204 viewer edits/);
        assert.match(text, new RegExp(`\\b${204 - listed} more\\b`));
    });
});

describe('edits in the browser', { skip: !chrome && 'no Chrome' }, () => {
    let d: Awaited<ReturnType<typeof startDaemon>>;
    let b: Awaited<ReturnType<typeof launch>>;
    const procs: ChildProcess[] = [];
    const TOOLS = "globalThis[Symbol.for('playcanvas.director')].tools";
    const ready = `document.querySelector("canvas")?.dataset.directorTools === "" && !!${TOOLS}`;
    const hud = (cls: string) =>
        `document.querySelector('director-tools').shadowRoot.querySelector('.${cls}').textContent`;
    const posOf = (path: string) =>
        `(() => { const p = app.root.findByPath(${JSON.stringify(path.slice(1))}).getLocalPosition(); return [p.x, p.y, p.z].map((n) => Math.round(n * 1000) / 1000); })()`;

    // the person's edit, as a gizmo drag makes it: paused, selected, and moved between the gizmo's start and end
    const edit = (path: string, change: string) =>
        `(() => { const t = ${TOOLS}; const e = t.app.root.findByPath(${JSON.stringify(path.slice(1))}); t.pause(); t.select([e]); t.gizmos.translate.fire('transform:start'); ${change}; t.gizmos.translate.fire('transform:end'); })()`;

    const agent = (method: string, path: string, body?: unknown) =>
        http(d.port, method, path, { body, headers: { authorization: `Bearer ${d.token}` } });
    const edits = async (id: string) =>
        ((await agent('POST', `/_agent/s/${id}/db`, { verb: 'list', args: { collection: 'edits' } })).body.docs ??
            []) as { data: any }[];
    const docOf = async (id: string, path: string, ok: (data: any) => boolean = () => true, tries = 80) => {
        for (let i = 0; i < tries; i++) {
            const doc = (await edits(id)).find((x) => x.data.path === path && ok(x.data));
            if (doc) {
                return doc.data;
            }
            await sleep(100);
        }
        return assert.fail(`no edit kept for ${path}: ${JSON.stringify(await edits(id))}`);
    };
    const gone = async (id: string) => {
        for (let i = 0; i < 80 && (await edits(id)).length; i++) {
            await sleep(100);
        }
        assert.deepEqual(await edits(id), []);
    };

    // the game on its own static server (no hot reload: director reloads the view when a file changes), attached
    const serve = async (page = '') => {
        const root = temp('director-edits-');
        cpSync(FIX, root, { recursive: true });
        copyFileSync(join(REPO, 'node_modules', 'playcanvas', 'build', 'playcanvas.js'), join(root, 'playcanvas.js'));
        const port = await new Promise<number>((ok) => {
            const s = createServer().listen(0, '127.0.0.1', () => {
                const p = (s.address() as AddressInfo).port;
                s.close(() => ok(p));
            });
        });
        procs.push(
            spawn(
                join(REPO, 'node_modules', '.bin', 'http-server'),
                [root, '-p', String(port), '-a', '127.0.0.1', '-c-1'],
                { stdio: 'ignore' }
            )
        );
        for (let i = 0; i < 100; i++) {
            if (
                await http(port, 'GET', '/').then(
                    (r) => r.status === 200,
                    () => false
                )
            ) {
                break;
            }
            await sleep(100);
        }
        const s = (
            await agent('POST', '/_agent/publish', {
                title: 'Game',
                live: { url: `http://localhost:${port}/${page}`, root }
            })
        ).body as { id: string; url: string };
        return { ...s, root, frame: `http://${s.id}.localhost:${d.port}/${page}` };
    };
    const rewrite = (root: string, crate: string) => {
        const file = join(root, 'game.js');
        writeFileSync(file, readFileSync(file, 'utf8').replace(/const CRATE = .*;/, `const CRATE = ${crate};`));
    };
    const errors = (page: { logs: string[] }) => page.logs.filter((l) => /^(error|exception)/.test(l));

    before(async () => {
        d = await startDaemon({ port: 0 });
        b = await launch();
    });
    after(async () => {
        for (const p of procs) {
            p.kill();
        }
        await b.close();
        await d.close();
    });

    test('a game that replaces its camera, or has none for a while, keeps running under the tools', async () => {
        const s = await serve();
        const page = await b.open(s.frame);
        await page.until(ready);
        const runs = async (n = 10) => {
            const from = await page.evaluate<number>('window.frames');
            await page.until(`window.frames >= ${from + n}`, 8000);
        };
        await runs();

        // destroyed and recreated in one go, as a level load does
        await page.evaluate("app.root.findByName('Camera').destroy(); window.camera()");
        await runs();

        // the camera the game finds from its root is its own, not one of the tools', which stay last under the root
        const found = "app.root.findComponent('camera').entity.name";
        const order = "app.root.children.map((c) => c.name).join(' ').replace(/^.* Camera /, '')";
        assert.equal(await page.evaluate(found), 'Camera');
        assert.match(await page.evaluate<string>(order), /^OutlineCamera DirectorGrid gizmo:/);

        // none at all for some frames, then a new one
        await page.evaluate("app.root.findByName('Camera').destroy()");
        await runs();
        await page.evaluate('window.camera()');
        await runs();

        // disabled, with another taking over
        await page.evaluate("app.root.findByName('Camera').enabled = false; window.camera()");
        await runs();

        // and the tools look through the new one: a pause starts from its view, and play goes back to it
        await page.evaluate(`${TOOLS}.pause()`);
        assert.equal(await page.evaluate(`${TOOLS}.paused()`), true);
        await runs();

        // one the app makes while paused is held off, so the editor's view stays
        await page.evaluate('window.camera()');
        await runs();
        assert.equal(
            await page.evaluate("app.root.find((n) => n.name === 'Camera').some((c) => c.enabled && c.camera.enabled)"),
            false
        );
        await page.evaluate("app.root.find((n) => n.name === 'Camera').forEach((c) => c.destroy()); window.camera()");
        assert.equal(await page.evaluate(found), 'Camera');
        assert.match(await page.evaluate<string>(order), /^OutlineCamera DirectorGrid gizmo:.* DirectorCamera$/);
        await page.evaluate(`${TOOLS}.resume()`);
        await runs();
        assert.deepEqual(errors(page), []);
        await page.close();
    });

    test('an edit stays with the entity it was made on: another level’s, a respawn elsewhere and a twin keep theirs', async () => {
        const s = await serve('?levels');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        const doc = await docOf(s.id, '/Level/Crate');
        assert.deepEqual(doc.from, { pos: [-1, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
        assert.deepEqual(doc.changed, ['pos']);
        await page.evaluate(`${TOOLS}.resume()`);

        // level 2 puts its own crate at the same path
        await page.evaluate('window.level(2)');
        await sleep(1500);
        assert.deepEqual(await page.evaluate(posOf('/Level/Crate')), [3, 0.5, -1]);
        await page.until(`/Not where the edit found it: \\/Level\\/Crate/.test(${hud('status')})`);
        assert.equal(await page.evaluate(hud('count')), '1!');
        await page.evaluate('window.level(1)');
        await page.until(`${posOf('/Level/Crate')}[2] === 2`);
        await page.until(`${hud('status')} === '' && ${hud('count')} === '1'`);

        // a pickup that respawns somewhere else is not the one that was moved; one back at its spot is
        await page.evaluate('window.spawn(0)');
        await page.evaluate(edit('/Pickup', 'e.setLocalPosition(0, 0.5, 4)'));
        await docOf(s.id, '/Pickup');
        await page.evaluate(`${TOOLS}.resume()`);
        await page.evaluate('window.spawn(2)');
        await sleep(1500);
        assert.deepEqual(await page.evaluate(posOf('/Pickup')), [2, 0.5, 2]);
        await page.evaluate('window.spawn(0)');
        await page.until(`${posOf('/Pickup')}[2] === 4`);

        // an edit whose entity is gone, or whose path a second entity now shares, says so
        await page.evaluate("app.root.findByName('Pickup').destroy()");
        await page.until(`/Not in the scene: \\/Pickup/.test(${hud('status')})`);
        await page.evaluate('void window.boss(0)');
        await page.evaluate(edit('/Boss', 'e.setLocalPosition(0, 0.5, -4)'));
        await docOf(s.id, '/Boss');
        await page.evaluate(`${TOOLS}.resume()`);
        await page.evaluate('void window.boss(2)');
        await page.until(`/Path shared by several entities: \\/Boss/.test(${hud('status')})`);
        assert.equal(await page.evaluate(hud('count')), '3!');
        assert.deepEqual(errors(page), []);
        await page.close();
    });

    test('an entity the app destroys while paused leaves the selection, and no edit is kept for it', async () => {
        const s = await serve('?ghost');
        const page = await b.open(s.frame);
        await page.until(ready);
        const runs = async (n = 10) => {
            const from = await page.evaluate<number>('window.frames');
            await page.until(`window.frames >= ${from + n}`, 8000);
        };
        await page.evaluate('window.spawn(0)');
        await page.evaluate(
            `(() => { const t = ${TOOLS}; window.ghost = app.root.findByName('Pickup'); t.pause(); t.select([window.ghost]); })()`
        );
        await page.until(`${hud('selection')} === '/Pickup'`);
        await runs();

        // a drag is under way as the game's timer respawns the pickup
        await page.evaluate(`void ${TOOLS}.gizmos.translate.fire('transform:start')`);
        await page.evaluate('void window.respawn(0)');
        await page.until("app.root.findByName('Pickup') !== window.ghost");
        await page.until(`${hud('selection')} === ''`);
        assert.deepEqual(await page.evaluate(`${TOOLS}.gizmos.translate.nodes.length`), 0, 'the gizmo let go of it');
        await runs();
        await page.evaluate(
            `(() => { window.ghost.setLocalPosition(0, 0.5, 4); ${TOOLS}.gizmos.translate.fire('transform:end'); })()`
        );

        // what is gone cannot be selected or moved again, and a pin on it stays where it was put
        await page.evaluate(
            `(() => { const t = ${TOOLS}; t.select([window.ghost]); t.gizmos.translate.fire('transform:start'); window.ghost.setLocalPosition(0, 0.5, 5); t.gizmos.translate.fire('transform:end'); })()`
        );
        assert.equal(await page.evaluate(hud('selection')), '');
        const pin = await page.evaluate<{ x: number; hidden: boolean }>(
            `(() => { const detail = { snippet: '<canvas data-entity="/Gone" data-point="0,0.5,2">', inside: ['<canvas data-entity="/Gone">'] }; document.querySelector('canvas').dispatchEvent(new CustomEvent('agent:pin', { detail })); return detail; })()`
        );
        assert.ok(Number.isFinite(pin.x) && !pin.hidden, JSON.stringify(pin));
        await runs();
        await sleep(500);
        assert.deepEqual(await edits(s.id), []);
        assert.deepEqual(errors(page), []);

        // the same for what an open comment outlines
        await page.evaluate(
            `(() => { const detail = { snippet: '<canvas data-entity="/Pickup">', inside: [] }; document.querySelector('canvas').dispatchEvent(new CustomEvent('agent:focus', { detail, cancelable: true })); window.respawn(0); })()`
        );
        await runs();
        assert.deepEqual(errors(page), []);

        // the one that took its place is selected and moved as any other
        await page.evaluate(edit('/Pickup', 'e.setLocalPosition(0, 0.5, 3)'));
        assert.deepEqual((await docOf(s.id, '/Pickup')).pos, [0, 0.5, 3]);

        // a camera the app destroys while View from camera is on offer, and a part of the selection it destroys
        await page.evaluate(
            `(() => { const t = ${TOOLS}; t.select([app.root.findByName('Camera'), app.root.findByName('Chair')]); })()`
        );
        const view = "document.querySelector('director-tools').shadowRoot.querySelector('[data-action=\"view\"]')";
        await page.until(`!${view}.disabled`);
        await runs();
        await page.evaluate(
            "void setTimeout(() => { app.root.findByName('Camera').destroy(); app.root.findByName('Seat').destroy(); }, 0)"
        );
        await page.until(`${hud('selection')} === '/Chair' && ${view}.disabled`);
        await runs();

        // it is gone from the selection and the gizmo by the time the destroy returns, not a frame later
        assert.deepEqual(
            await page.evaluate(
                `(() => { const t = ${TOOLS}; const e = app.root.findByName('Mover'); t.select([e]); e.destroy(); return [${hud('selection')}, t.gizmos.translate.nodes.length]; })()`
            ),
            ['', 0]
        );
        await runs();
        assert.deepEqual(errors(page), []);
        await page.close();
    });

    test('the agent’s scene calls show the app alone: none of the tools’ own objects, and a screenshot without their overlays that says what it is', async () => {
        const s = await serve('?agent');
        const viewer = await b.open(s.url, { width: 1200, height: 800 });
        const f = await viewer.frame(`http://${s.id}.localhost:${d.port}`);
        await f.until(ready);
        const scene = async (tool: string, args: object = {}) => {
            const r = (await agent('POST', `/_agent/s/${s.id}/scene`, { tool, args })).body;
            assert.equal(r.by, 'viewer', JSON.stringify(r).slice(0, 300));
            return { ...r, data: r.text ? JSON.parse(r.text) : null };
        };
        const names = async (kind: string) =>
            (await scene('playcanvas_list', { kind, limit: 500 })).data.entries.map((e: any) => String(e.name));

        // playing: the screenshot is the game's view, and says the page's html is not in it
        const playing = await scene('playcanvas_screenshot', { maxSize: 512 });
        assert.match(playing.data.note, /^The image is the WebGL canvas only/);
        assert.doesNotMatch(playing.data.note, /paused/);

        // paused with the grid on, a selection outlined and under the gizmo, and something picked
        const dress = `(() => { const t = ${TOOLS}; t.pause(); t.select([app.root.findByName('Cube'), app.root.findByName('Sun')]); })()`;
        await f.evaluate(dress);
        await viewer.click(600, 450);
        await f.until(`${TOOLS}.hud.selection.textContent !== '/Cube, /Sun'`);
        await f.evaluate(dress);
        await f.until(`${TOOLS}.grid() && ${TOOLS}.gizmos.translate.enabled`);
        await sleep(300);
        const dressed = await scene('playcanvas_screenshot', { maxSize: 512 });
        assert.match(dressed.data.note, /paused.*editor camera.*not of the game's camera/);
        assert.match(dressed.data.note, /HTML drawn over it.*is not in it/);
        await f.until(`${TOOLS}.grid() && ${TOOLS}.gizmos.translate.enabled`);

        // the same view with nothing selected and no grid is the same image
        await f.evaluate(
            `(() => { ${TOOLS}.select([]); document.dispatchEvent(new CustomEvent('agent:tool', { detail: { id: 'grid' } })); })()`
        );
        await f.until(`!${TOOLS}.grid()`);
        await sleep(300);
        const plain = await scene('playcanvas_screenshot', { maxSize: 512 });
        assert.equal(dressed.image, plain.image, 'the overlays are not in the capture');

        // the lists hold the app's own: the game camera, the engine's layers, the boxes' mesh and material
        await f.evaluate(dress);
        assert.deepEqual(await names('cameras'), ['Camera']);
        const layers = await names('layers');
        assert.ok(layers.includes('World') && !layers.some((n: string) => /Director/.test(n)), String(layers));
        const meshes = await names('meshes');
        assert.ok(
            meshes.length > 0 && !meshes.some((n: string) => /gizmo|Director|arrow|plane:|boxLine|mesh-/.test(n)),
            String(meshes)
        );
        assert.deepEqual(await names('materials'), ['Default Material']);
        const textures = await names('textures');
        assert.ok(!textures.some((n: string) => /^(Outline|pick)/.test(n)), String(textures));
        const targets = await names('renderTargets');
        assert.ok(!targets.some((n: string) => /^(Outline|pick)/.test(n)), String(targets));

        // a page of a list counts what is left, and an id of the tools' own is not the app's to read
        const page = (await scene('playcanvas_list', { kind: 'layers', offset: 1, limit: 2 })).data;
        assert.equal(page.total, layers.length);
        assert.deepEqual([page.offset, page.entries.length, page.truncated], [1, 2, true]);
        const found = (await scene('playcanvas_find_entities', { component: 'camera' })).data;
        assert.deepEqual(
            found.entities.map((e: any) => e.path),
            ['Camera']
        );
        const world = (await scene('playcanvas_list', { kind: 'layers' })).data.entries.find(
            (e: any) => e.name === 'World'
        );
        const linked = /"DirectorCamera":\{[^{}]*"\$id":"([^"]+)"/.exec(
            (await scene('playcanvas_get', { id: world.$id, depth: 1 })).text
        );
        assert.ok(linked, 'the layer names the camera that draws it');
        assert.match((await scene('playcanvas_get', { id: linked[1] })).error, /Director's own/);
        assert.deepEqual(errors(viewer), []);
        await viewer.close();
    });

    test('a scene call on a page with no PlayCanvas app is told so at once', async () => {
        const s = await serve('plain.html');
        const from = Date.now();
        const r = (await agent('POST', `/_agent/s/${s.id}/scene`, { tool: 'playcanvas_app_summary', args: {} })).body;
        assert.match(r.error, /no PlayCanvas application on this page/);
        assert.ok(Date.now() - from < 15000, `${Date.now() - from} ms`);
    });

    test('a fold shows at once: a wrong one differs from its edit, a right one clears it', async () => {
        const s = await serve('?fold');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(2.08, 0.5, 0)'));
        await docOf(s.id, '/Level/Crate');

        // the "agent" writes 9 where the edit said 2.08: the view shows what the source has, and says it differs
        await page.evaluate('window.before = true');
        rewrite(s.root, '[9, 0.5, 0]');
        await page.until(`!window.before && ${ready}`);
        await page.until(`/Not where the edit found it: \\/Level\\/Crate/.test(${hud('status')})`);
        assert.deepEqual(await page.evaluate(posOf('/Level/Crate')), [9, 0.5, 0]);
        assert.equal(await page.evaluate(hud('count')), '1!');
        assert.equal((await edits(s.id)).length, 1, 'the edit is still pending');

        // the right value: the source has the edit, so it is no longer pending
        await page.evaluate('window.before = true');
        rewrite(s.root, '[2.08, 0.5, 0]');
        await page.until(`!window.before && ${ready}`);
        await page.until(`${hud('status')} === 'Now in the source: /Level/Crate'`);
        await gone(s.id);
        assert.deepEqual(await page.evaluate(posOf('/Level/Crate')), [2.08, 0.5, 0]);
        await page.until(`${hud('count')} === ''`);
        await page.close();
    });

    test('another level’s entity that holds an edit’s values does not clear it, with or without a reload between', async () => {
        const s = await serve('?wrong');
        const page = await b.open(s.frame);
        await page.until(ready);

        // the agent wrote the value into level 2 by mistake: its crate comes at the same path with the edit's values,
        // first right after the edit, before the edit is back from the database, then after a reload in level 1
        const wrong = 'window.level(2, [-1, 0.5, 2])';
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        await page.evaluate(`(() => { ${TOOLS}.resume(); ${wrong}; })()`);
        await docOf(s.id, '/Level/Crate');
        for (const reload of [false, true]) {
            if (reload) {
                await page.evaluate('window.before = true');
                await page.send('Page.reload');
                await page.until(`!window.before && ${ready}`);
                await page.until(`${posOf('/Level/Crate')}[2] === 2`);
                await page.evaluate(wrong);
            }
            await sleep(1500);
            assert.equal((await edits(s.id)).length, 1, 'the edit is still pending');

            // past the save's own Saved, nothing is said of it: no fold, no note
            await page.until(`${hud('status')} !== 'Saved'`);
            assert.equal(await page.evaluate(hud('status')), '');
            assert.equal(await page.evaluate(hud('count')), '1');

            // and level 1's crate, which the edit was made on, still takes it
            await page.evaluate('window.level(1)');
            await page.until(`${posOf('/Level/Crate')}[2] === 2`);
        }
        assert.equal((await edits(s.id)).length, 1);
        await page.close();
    });

    test('a fold is said in the status line, also for an entity that first appears after a menu, and several are counted', async () => {
        const s = await serve('?menu');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate('window.level(1)');
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(2.08, 0.5, 0)'));
        await docOf(s.id, '/Level/Crate');
        await page.evaluate(`${TOOLS}.resume()`);

        // the source has the edit, and the page comes back at its menu: no crate yet
        await page.evaluate('window.before = true');
        rewrite(s.root, '[2.08, 0.5, 0]');
        await page.until(`!window.before && ${ready}`);
        await page.until(`/Not in the scene: \\/Level\\/Crate/.test(${hud('status')})`);
        assert.equal((await edits(s.id)).length, 1);

        // Start: the crate is seen for the first time on this load, holding the edit
        await page.evaluate('window.level(1)');
        await page.until(`${hud('status')} === 'Now in the source: /Level/Crate'`);
        await gone(s.id);
        await page.until(`${hud('count')} === ''`);

        // two that the source has at once
        const at = { rot: [0, 0, 0], scale: [1, 1, 1] };
        const r = await agent('POST', `/_agent/s/${s.id}/db`, {
            verb: 'batch',
            args: {
                writes: [
                    ['Chair', [-3, 0, 0]],
                    ['Sun', [0, 5, 0]]
                ].map(([name, pos]) => ({
                    op: 'set',
                    collection: 'edits',
                    doc_id: `agent-${name}`,
                    data: { path: `/${name}`, ...at, pos, from: { ...at, pos: [9, 9, 9] }, changed: ['pos'] }
                }))
            }
        });
        assert.equal(r.body.error, undefined);
        await page.until(`${hud('status')} === 'Now in the source: 2 edits'`);
        await gone(s.id);
        assert.deepEqual(errors(page), []);
        await page.close();
    });

    test('an edit made while Director is stopped is kept, and the newest is saved once it is back', async (t) => {
        let down = false;
        const { port, token } = d;

        // whatever fails here, the tests after it have their daemon
        t.after(async () => {
            if (down) {
                d = await startDaemon({ port, token });
            }
        });
        const s = await serve('?stopped');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        await docOf(s.id, '/Level/Crate');
        await page.until(`${hud('count')} === '1'`);
        await page.evaluate(
            `(() => { window.said = []; const st = document.querySelector('director-tools').shadowRoot.querySelector('.status'); new MutationObserver(() => said.at(-1) !== st.textContent && said.push(st.textContent)).observe(st, { childList: true, characterData: true, subtree: true }); })()`
        );

        down = true;
        await d.close();
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 3)'));
        await page.until(`${hud('status')} === 'Not saved yet: retrying'`);
        await page.evaluate(edit('/Cube', 'e.setLocalPosition(1, 2, 0)'));
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 4)'));
        await sleep(2500);
        assert.equal(await page.evaluate(hud('status')), 'Not saved yet: retrying');
        assert.equal(
            (await page.evaluate<string[]>('said')).some((x) => /Failed to fetch/.test(x)),
            false,
            'no raw error in the status line'
        );

        // back on the same port: what was moved last is what the database gets
        d = await startDaemon({ port, token });
        down = false;
        const crate = await docOf(s.id, '/Level/Crate', (x) => x.pos[2] !== 2, 300);
        assert.deepEqual(crate.pos, [-1, 0.5, 4]);
        assert.deepEqual(crate.from.pos, [-1, 0.5, 0]);
        assert.deepEqual((await docOf(s.id, '/Cube')).pos, [1, 2, 0]);
        await page.until("said.at(-1) === 'Saved' || said.at(-2) === 'Saved'");
        await sleep(1500);
        assert.deepEqual((await docOf(s.id, '/Level/Crate')).pos, [-1, 0.5, 4], 'no older retry lands after it');

        // and a reload shows it
        await page.evaluate(`${TOOLS}.resume()`);
        await page.evaluate('window.before = true');
        await page.send('Page.reload');
        await page.until(`!window.before && ${ready}`);
        await page.until(`${posOf('/Level/Crate')}[2] === 4`);
        await page.close();
    });

    test('an entity that tweens into place as it spawns is not left marked as moved by the app', async () => {
        const s = await serve('?drop');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.until(`${posOf('/Level/Crate')}[1] === 0.5`);
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(1, 0.5, 0)'));
        await docOf(s.id, '/Level/Crate');
        await page.evaluate(`${TOOLS}.resume()`);

        // a reload: the crate drops in again, and comes to rest where the source has it
        await page.evaluate('window.before = true');
        await page.send('Page.reload');
        await page.until(`!window.before && ${ready}`);
        await page.until(`(() => { const p = ${posOf('/Level/Crate')}; return p[0] === 1 && p[1] === 0.5; })()`);
        await docOf(s.id, '/Level/Crate', (x) => x.driven !== true);
        await sleep(2000);
        assert.notEqual((await docOf(s.id, '/Level/Crate')).driven, true);
        assert.equal(await page.evaluate(hud('status')), '');
        assert.equal(await page.evaluate(hud('count')), '1');
        assert.deepEqual(await page.evaluate(posOf('/Level/Crate')), [1, 0.5, 0]);
        const r = await http(d.port, 'POST', `/api/s/${s.id}/apply`, {
            headers: { origin: `http://localhost:${d.port}` }
        });
        assert.equal(r.status, 200, String(r.body));
        const text = (await agent('GET', `/_agent/s/${s.id}/comments`)).body.threads[0].comments[0].text as string;
        assert.match(text, /^- "\/Level\/Crate" — pos -1, 0\.5, 0 → 1, 0\.5, 0$/m);
        await page.close();
    });

    test('a move on something the app spins keeps only the move; something the app places every frame is flagged', async () => {
        const s = await serve('?driven');
        const page = await b.open(s.frame);
        await page.until(ready);
        await sleep(300);
        await page.evaluate(edit('/Cube', 'e.setLocalPosition(1, 2, 0)'));
        await page.evaluate(edit('/Mover', 'e.setLocalPosition(0, 4, 0)'));
        const cube = await docOf(s.id, '/Cube');
        assert.deepEqual(cube.changed, ['pos']);
        assert.deepEqual(cube.from.pos, [0, 2, 0]);
        await docOf(s.id, '/Mover');

        // playing, the app writes the mover's position over the edit
        await page.evaluate(`${TOOLS}.resume()`);
        await docOf(s.id, '/Mover', (x) => x.driven === true);
        await page.until(`/Moved by the app: \\/Mover/.test(${hud('status')})`);
        assert.equal((await docOf(s.id, '/Cube')).driven, undefined);

        // a reload puts the cube where it was moved to, still spinning
        await page.evaluate('window.before = true');
        await page.send('Page.reload');
        await page.until(`!window.before && ${ready}`);
        await page.until(`${posOf('/Cube')}[0] === 1`);
        const turn = "app.root.findByName('Cube').getLocalRotation().w";
        const w = await page.evaluate<number>(turn);
        await page.until(`${turn} !== ${w}`);

        const r = await http(d.port, 'POST', `/api/s/${s.id}/apply`, {
            headers: { origin: `http://localhost:${d.port}` }
        });
        assert.equal(r.status, 200, String(r.body));
        const text = (await agent('GET', `/_agent/s/${s.id}/comments`)).body.threads[0].comments[0].text as string;
        assert.match(text, /^- "\/Cube" — pos 0, 2, 0 → 1, 2, 0$/m);
        assert.match(text, /^- "\/Mover" — pos [-\d.]+, 3, 0 → 0, 4, 0 \(.*app.*moves.*\)$/m);
        await page.close();
    });

    test('in the viewer, Apply posts from the shell, a second press updates its thread, and Discard closes it', async () => {
        const s = await serve('?viewer');
        const viewer = await b.open(s.url, { width: 1200, height: 800 });
        const f = await viewer.frame(`http://${s.id}.localhost:${d.port}`);
        await f.until(ready);
        const tool = (id: string) => `document.querySelector('.tools-bar [data-id="${id}"]')`;
        const threads = async () => (await agent('GET', `/_agent/s/${s.id}/comments`)).body.threads as any[];
        const sent = async (n: number, text: RegExp) => {
            for (let i = 0; i < 80; i++) {
                const all = await threads();
                if (all.length === n && text.test(all[0]?.comments[0].text ?? '')) {
                    return all;
                }
                await sleep(100);
            }
            return assert.fail(`threads: ${JSON.stringify(await threads())}`);
        };

        // the game's own code has no route to it
        assert.equal(await f.evaluate("fetch('/_frame/api/apply', { method: 'POST' }).then((r) => r.status)"), 404);

        await f.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        await viewer.until(`${tool('send')}.getAttribute('aria-disabled') === 'false'`);
        await viewer.until(`${tool('send')}.querySelector('.tools-count').textContent === '1'`);
        await viewer.evaluate(`${tool('send')}.click()`);
        const [t] = await sent(1, /^- "\/Level\/Crate" — pos -1, 0\.5, 0 → -1, 0\.5, 2$/m);
        assert.equal(t.kind, 'apply');

        // with no session linked it says queued, and the thread is Director's, not typed by the person
        await viewer.until(
            "[...document.querySelectorAll('.toast')].some((x) => /^Queued for the agent/.test(x.textContent))"
        );
        await viewer.until(`document.querySelector('.thread[data-tid="${t.id}"] .author')?.textContent === 'Director'`);

        await f.evaluate(edit('/Cube', 'e.setLocalPosition(1, 2, 0)'));
        await viewer.until(`${tool('send')}.querySelector('.tools-count').textContent === '2'`);
        await viewer.evaluate(`${tool('send')}.click()`);
        const [u] = await sent(1, /^- "\/Cube" — /m);
        assert.equal(u.id, t.id, 'the same thread, updated');

        // Discard says what it does to an Apply already sent, asks, then drops the edits and the thread that asked
        assert.match(
            await f.evaluate<string>(`${TOOLS}.hud.btn.discard.dataset.tip`),
            /If you already pressed Apply, the agent is told to undo it\.$/
        );
        await viewer.evaluate(`${tool('discard')}.click()`);
        const pop = "document.querySelector('.tools-confirm')";
        await viewer.until(`!${pop}.hidden && ${pop}.textContent.includes('Discard 2 edits?')`);
        await viewer.evaluate(
            `[...${pop}.querySelectorAll('button')].find((b) => b.textContent === 'Discard').click()`
        );
        await gone(s.id);
        for (let i = 0; i < 50 && (await threads()).length; i++) {
            await sleep(100);
        }
        assert.deepEqual(await threads(), []);
        await viewer.close();
    });

    test('Discard clears every edit of the stage, whoever wrote it and under whatever id', async () => {
        const s = await serve('?discard');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        await docOf(s.id, '/Level/Crate');

        // the agent's own: one on an entity of the scene, more than one batch of them on nothing, and one with no path
        const at = { rot: [0, 0, 0], scale: [1, 1, 1] };
        const plant = (id: string, data: object) =>
            agent('POST', `/_agent/s/${s.id}/db`, { verb: 'set', args: { collection: 'edits', doc_id: id, data } });
        await plant('agent-cube', {
            path: '/Cube',
            ...at,
            pos: [4, 2, 0],
            from: { ...at, pos: [0, 2, 0] },
            changed: ['pos']
        });
        for (let i = 0; i < 60; i++) {
            await plant(`agent-${i}`, { path: `/Nowhere${i}`, ...at, pos: [i, 0, 0] });
        }
        await plant('agent-odd', { note: 'no path' });
        await page.until(`${posOf('/Cube')}[0] === 4`);
        await page.until(`${hud('count')} === '62!'`);

        // an edit kept under an id of the agent's is changed there, not copied to one of ours
        await page.evaluate(edit('/Cube', 'e.setLocalPosition(5, 2, 0)'));
        await docOf(s.id, '/Cube', (x) => x.pos[0] === 5);
        assert.equal((await edits(s.id)).filter((x) => x.data.path === '/Cube').length, 1);

        // in the stage's own tab the confirm says what Discard can't do there
        const root = "document.querySelector('director-tools').shadowRoot";
        await page.evaluate(`${root}.querySelector('[data-action="discard"]').click()`);
        assert.equal(
            await page.evaluate(`${root}.querySelector('.confirm span').textContent`),
            'The entities go back to where the app placed them. An Apply already sent is not withdrawn from this tab: discard in the Director viewer to withdraw it too.'
        );
        await page.evaluate(`${root}.querySelector('[data-confirm="discard"]').click()`);
        await gone(s.id);
        assert.deepEqual(await page.evaluate(posOf('/Cube')), [0, 2, 0]);
        assert.deepEqual(await page.evaluate(posOf('/Level/Crate')), [-1, 0.5, 0]);
        await page.until(`${hud('count')} === ''`);
        assert.deepEqual(errors(page), []);
        await page.close();
    });

    test('paused, an edit is given to its entity when the app makes it again, and says so when the app takes it away', async () => {
        const s = await serve('?paused');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        await docOf(s.id, '/Level/Crate');
        await page.until(`${hud('count')} === '1'`);

        // the game's own timer, which runs on while paused, builds the level again: its new crate takes the edit
        await page.evaluate(
            "void (window.old = app.root.findByPath('Level/Crate'), setTimeout(() => window.level(1), 0))"
        );
        await page.until(
            `app.root.findByPath('Level/Crate') !== window.old && ${posOf('/Level/Crate')}[2] === 2`,
            5000
        );
        assert.equal(await page.evaluate(hud('count')), '1');

        // and takes the level away: the edit has nothing to be on
        await page.evaluate("void setTimeout(() => app.root.findByName('Level').destroy(), 0)");
        await page.until(`${hud('status')} === 'Not in the scene: /Level/Crate' && ${hud('count')} === '1!'`, 5000);
        assert.equal(await page.evaluate(`${TOOLS}.paused()`), true);
        assert.deepEqual(errors(page), []);
        await page.close();
    });

    test('an edit the agent clears puts its entity back and says so; an undo and Discard of the person’s own do not', async (t) => {
        const s = await serve('?cleared');
        const viewer = await b.open(s.url, { width: 1200, height: 800 });
        const f = await viewer.frame(`http://${s.id}.localhost:${d.port}/?cleared`);
        await f.until(ready);
        const tool = (id: string) => `document.querySelector('.tools-bar [data-id="${id}"]')`;
        const status = "document.querySelector('.tools-status').textContent";
        const count = `${tool('send')}.querySelector('.tools-count').textContent`;
        const clear = async (path: string) => {
            const doc = (await edits(s.id)).find((x) => x.data.path === path) as unknown as { id: string };
            return agent('POST', `/_agent/s/${s.id}/db`, {
                verb: 'delete',
                args: { collection: 'edits', doc_id: doc.id }
            });
        };
        await f.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        await docOf(s.id, '/Level/Crate');
        await viewer.until(`${count} === '1' && ${status} === ''`);

        // the agent deletes the edit, with the page as it was: the crate is back where the edit found it, still paused
        await clear('/Level/Crate');
        await f.until(`${posOf('/Level/Crate')}[2] === 0`, 5000);
        await viewer.until(`${status} === 'Edit cleared by the agent: “/Level/Crate”' && ${count} === ''`, 5000);
        assert.equal(
            await viewer.evaluate("document.querySelector('.tools-status .path').textContent"),
            '“/Level/Crate”'
        );
        assert.match(
            await viewer.evaluate('[...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | ")'),
            /Agent cleared 1 edit/
        );
        assert.equal(await f.evaluate(`${TOOLS}.paused()`), true);

        // moved again, it is edited from there as any other
        await f.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 3)'));
        assert.deepEqual((await docOf(s.id, '/Level/Crate')).from.pos, [-1, 0.5, 0]);

        // one the person has moved on from since the agent read it stays where they put it
        await f.evaluate(
            `(() => { const t = ${TOOLS}; t.gizmos.translate.fire('transform:start'); app.root.findByPath('Level/Crate').setLocalPosition(-1, 0.5, 4); })()`
        );
        await clear('/Level/Crate');
        await sleep(1500);
        assert.deepEqual(await f.evaluate(posOf('/Level/Crate')), [-1, 0.5, 4]);
        await f.evaluate(`void ${TOOLS}.gizmos.translate.fire('transform:end')`);
        await docOf(s.id, '/Level/Crate', (x) => x.pos[2] === 4);
        await viewer.until(`${count} === '1' && ${status} === ''`, 8000);

        // the person's own Discard, and their undo back to the start, are theirs: nothing is said to be cleared
        const said: string[] = [];
        const watch = setInterval(
            () =>
                viewer.evaluate<string>(status).then(
                    (x) => said.push(x),
                    () => {}
                ),
            100
        );
        t.after(() => clearInterval(watch));
        await viewer.evaluate(`${tool('discard')}.click()`);
        await viewer.evaluate("document.querySelector('.tools-confirm .btn.danger').click()");
        await gone(s.id);
        await viewer.until(`${status} === 'Discarded 1 edit'`, 5000);
        await f.until(`${posOf('/Level/Crate')}[2] === 0`, 5000);
        await viewer.until(`${status} === ''`, 5000);
        await f.evaluate(edit('/Level/Crate', 'e.setLocalPosition(-1, 0.5, 2)'));
        await docOf(s.id, '/Level/Crate');
        await viewer.until(`${count} === '1'`);
        await viewer.evaluate(`${tool('undo')}.click()`);
        await gone(s.id);
        await f.until(`${posOf('/Level/Crate')}[2] === 0`, 5000);
        await sleep(1200);
        clearInterval(watch);
        assert.deepEqual(
            said.filter((x) => /cleared/.test(x)),
            []
        );
        assert.deepEqual(await f.evaluate(posOf('/Level/Crate')), [-1, 0.5, 0]);
        assert.deepEqual(errors(viewer), []);
        await viewer.close();
    });

    test('a tool’s key with nothing selected says to select first, while paused', async () => {
        const s = await serve('?keys');
        const page = await b.open(s.frame);
        await page.until(ready);
        const two = () => page.key('2', 'Digit2', { windowsVirtualKeyCode: 50 });
        const pressed = `document.querySelector('director-tools').shadowRoot.querySelector('[data-tool="rotate"]').getAttribute('aria-pressed')`;

        // playing, the key is the app's
        await two();
        await sleep(200);
        assert.equal(await page.evaluate(hud('status')), '');
        await page.evaluate(`${TOOLS}.pause()`);
        await two();
        await page.until(`${hud('status')} === 'Select an entity first'`);
        assert.equal(await page.evaluate(pressed), 'false');
        await page.key('x', 'KeyX', { windowsVirtualKeyCode: 88 });
        await page.until(`${hud('status')} === 'Select an entity first'`);

        // with a selection the key is the tool's
        await page.evaluate(`${TOOLS}.select([app.root.findByName('Cube')])`);
        await two();
        await page.until(`${pressed} === 'true'`);
        await page.close();
    });

    test('a source change while paused keeps the pause, the selection and the editor camera', async () => {
        const s = await serve('?keep');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate(
            `(() => { const t = ${TOOLS}; t.pause(); t.select([app.root.findByName('Cube')]); app.root.findByName('DirectorCamera').setPosition(5, 6, 7); })()`
        );
        await page.evaluate('window.before = true');
        await sleep(300);
        rewrite(s.root, '[-1, 0.5, 1]');
        await page.until(`!window.before && ${ready}`);
        assert.equal(await page.evaluate(`${TOOLS}.paused()`), true, 'still paused');
        assert.equal(await page.evaluate(hud('selection')), '/Cube');
        assert.deepEqual(
            await page.evaluate(
                "(() => { const p = app.root.findByName('DirectorCamera').getPosition(); return [p.x, p.y, p.z].map(Math.round); })()"
            ),
            [5, 6, 7]
        );

        // playing when it reloads, it plays on, and the next pause is where the editor camera was left
        await page.evaluate(`${TOOLS}.resume()`);
        await page.evaluate('window.before = true');
        await page.send('Page.reload');
        await page.until(`!window.before && ${ready}`);
        assert.equal(await page.evaluate(`${TOOLS}.paused()`), false);
        await page.evaluate(`${TOOLS}.pause()`);
        assert.deepEqual(
            await page.evaluate(
                "(() => { const p = app.root.findByName('DirectorCamera').getPosition(); return [p.x, p.y, p.z].map(Math.round); })()"
            ),
            [5, 6, 7]
        );
        await page.close();
    });

    test('P moves the selection from a model’s mesh node up to its parents', async () => {
        const s = await serve('?parent');
        const page = await b.open(s.frame);
        await page.until(ready);
        assert.match(
            await page.evaluate<string>(
                "document.querySelector('director-tools').shadowRoot.querySelector('[data-action=\"play\"]').dataset.tip"
            ),
            /P to select the parent/
        );
        await page.evaluate(
            `(() => { const t = ${TOOLS}; t.pause(); t.select([app.root.findByPath('Chair/RootNode/Seat')]); })()`
        );
        const up = () => page.key('p', 'KeyP', { windowsVirtualKeyCode: 80 });
        await up();
        await page.until(`${hud('selection')} === '/Chair/RootNode'`);
        await up();
        await page.until(`${hud('selection')} === '/Chair'`);
        await up();
        await sleep(200);
        assert.equal(await page.evaluate(hud('selection')), '/Chair');
        await page.close();
    });

    test('[ and ] step the selection through what a click could select, paused and not while typing', async () => {
        const s = await serve('?step');
        const page = await b.open(s.frame);
        await page.until(ready);
        const next = () => page.key(']', 'BracketRight', { windowsVirtualKeyCode: 221 });
        const prev = () => page.key('[', 'BracketLeft', { windowsVirtualKeyCode: 219 });
        assert.match(
            await page.evaluate<string>(
                "document.querySelector('director-tools').shadowRoot.querySelector('[data-action=\"play\"]').dataset.tip"
            ),
            /\[ and \] to select the previous or next entity/
        );

        // playing, the keys are the app's
        await next();
        await sleep(300);
        assert.equal(await page.evaluate(hud('selection')), '');
        assert.equal(await page.evaluate(hud('status')), '');

        // paused: in hierarchy order, the meshes and what shows as an icon, none of the tools' own, round and back
        await page.evaluate(`${TOOLS}.pause()`);
        const order = ['/Camera', '/Level/Crate', '/Sun', '/Chair/RootNode/Seat', '/Cube', '/Mover', '/Camera'];
        for (const path of order) {
            await next();
            await page.until(`${hud('selection')} === '${path}' && ${hud('status')} === 'Selected ${path}'`, 3000);
        }
        await prev();
        await page.until(`${hud('selection')} === '/Mover'`, 3000);
        await page.evaluate(`${TOOLS}.select([])`);
        await prev();
        await page.until(`${hud('selection')} === '/Mover'`, 3000);

        // typed into a field of the app, they are its text
        await page.key('u', 'KeyU', { windowsVirtualKeyCode: 85 });
        await page.evaluate(
            "(() => { const i = Object.assign(document.createElement('input'), { id: 'name' }); i.style.cssText = 'position: fixed; left: 0; bottom: 0'; document.body.append(i); i.focus(); })()"
        );
        assert.equal(await page.evaluate('document.activeElement.id'), 'name');
        await page.key(']', 'BracketRight', { windowsVirtualKeyCode: 221, text: ']' });
        await sleep(300);
        assert.equal(await page.evaluate(hud('selection')), '/Mover');
        assert.equal(await page.evaluate("document.getElementById('name').value"), ']');
        assert.deepEqual(errors(page), []);
        await page.close();
    });

    test('with the keyboard in the viewer: ] selects, and Enter in comment mode comments on the selection or on the whole app', async () => {
        const s = await serve('?enter');
        const viewer = await b.open(s.url, { width: 1200, height: 800 });
        const f = await viewer.frame(`http://${s.id}.localhost:${d.port}/?enter`);
        await f.until(ready);
        const tool = (id: string) => `document.querySelector('.tools-bar [data-id="${id}"]')`;
        const mode = "document.querySelector('.bar .mode')";
        const open = 'document.querySelector(".draft-pop textarea") && !document.querySelector(".draft-pop").hidden';
        const threads = async () => (await agent('GET', `/_agent/s/${s.id}/comments`)).body.threads as any[];
        const posted = async (n: number) => {
            for (let i = 0; i < 80 && (await threads()).length < n; i++) {
                await sleep(100);
            }
            return JSON.stringify((await threads()).at(-1));
        };
        const enter = () => viewer.key('Enter', 'Enter', { windowsVirtualKeyCode: 13, text: '\r' });
        await viewer.until(`!document.querySelector('.tools-bar').hidden && !!${tool('play')}`);
        await viewer.evaluate(`${tool('play')}.click()`);
        await f.until(`${TOOLS}.paused()`);
        await viewer.until("!document.body.classList.contains('playing')");
        await viewer.evaluate('document.activeElement.blur()');

        // the viewer has the keyboard: ] reaches the paused app, and the strip says what is selected
        await viewer.key(']', 'BracketRight', { windowsVirtualKeyCode: 221 });
        await viewer.key(']', 'BracketRight', { windowsVirtualKeyCode: 221 });
        await viewer.until(
            "document.querySelector('.tools-sel').textContent === '/Level/Crate' && document.querySelector('.tools-status').textContent === 'Selected “/Level/Crate”'"
        );

        // C, then Enter: a comment on it, pinned at the middle of it
        await viewer.key('c', 'KeyC', { windowsVirtualKeyCode: 67 });
        await viewer.until(`${mode}.getAttribute('aria-pressed') === 'true'`);
        await f.until("document.querySelector('canvas').style.cursor === 'crosshair'");
        await enter();
        await viewer.until(open);
        await viewer.type('lower this crate');
        await enter();
        const first = await posted(1);
        assert.match(first, /data-entity=\\"\/Level\/Crate\\" data-point=\\"-1,0\.5,0\\"/);
        assert.match(first, /lower this crate/);

        // the same with the keyboard in the app, and nothing selected: a comment on all of it
        await viewer.until('document.querySelector(".draft-pop").hidden');
        await f.evaluate(`${TOOLS}.select([])`);
        await viewer.evaluate("document.querySelector('.frame-wrap iframe').focus()");
        await enter();
        await viewer.until(open);
        await viewer.type('too dark overall');
        await enter();
        const second = await posted(2);
        assert.match(second, /too dark overall/);
        assert.match(second, /data-camera=/);
        assert.match(second, /"region":\{"x0":0,"y0":0,"x1":1,"y1":1\}/);
        assert.deepEqual(errors(viewer), []);
        await viewer.close();
    });

    test('Enter right after C pins the entity where it is, and on a selection outside the view opens a box that shows and has the keyboard', async () => {
        const s = await serve('?far');
        const viewer = await b.open(s.url, { width: 1200, height: 800 });
        const f = await viewer.frame(`http://${s.id}.localhost:${d.port}/?far`);
        await f.until(ready);
        const tool = (id: string) => `document.querySelector('.tools-bar [data-id="${id}"]')`;
        const pop = 'document.querySelector(".draft-pop:not(.tools-confirm)")';
        const open = `${pop}.querySelector("textarea") && !${pop}.hidden`;
        const threads = async () => (await agent('GET', `/_agent/s/${s.id}/comments`)).body.threads as any[];
        const posted = async (n: number) => {
            for (let i = 0; i < 80 && (await threads()).length < n; i++) {
                await sleep(100);
            }
            return (await threads()).at(-1);
        };
        const enter = () => viewer.key('Enter', 'Enter', { windowsVirtualKeyCode: 13, text: '\r' });
        const box = `(() => {
            const p = ${pop};
            const [r, w] = [p.getBoundingClientRect(), document.querySelector('.frame-wrap').getBoundingClientRect()];
            return {
                shows: getComputedStyle(p).visibility === 'visible' && r.width > 0 && r.left >= w.left && r.top >= w.top && r.right <= w.right && r.bottom <= w.bottom,
                mark: p.querySelector('.off-view')?.checkVisibility() ? p.querySelector('.off-view').textContent : '',
                typing: document.activeElement === p.querySelector('textarea')
            };
        })()`;
        await viewer.until(`!document.querySelector('.tools-bar').hidden && !!${tool('play')}`);
        await viewer.evaluate(`${tool('play')}.click()`);
        await f.until(`${TOOLS}.paused()`);
        await viewer.until("!document.body.classList.contains('playing')");
        await f.evaluate(`${TOOLS}.select([app.root.findByPath('Level/Crate')])`);
        await viewer.until("document.querySelector('.tools-sel').textContent === '/Level/Crate'");

        // the comments panel is closed, whatever an earlier stage left it as
        await viewer.evaluate(
            "document.body.classList.contains('panel-open') && document.querySelector('.bar [aria-label^=\"Toggle comments\"]').click()"
        );
        await viewer.until("!document.body.classList.contains('panel-open')");
        await sleep(300);
        await viewer.evaluate('document.activeElement.blur()');

        // C opens the comments panel, which narrows the app: Enter at once still pins the crate where it then is
        await viewer.key('c', 'KeyC', { windowsVirtualKeyCode: 67 });
        await enter();
        await viewer.until(open);
        assert.deepEqual(await viewer.evaluate(box), { shows: true, mark: '', typing: true });
        await viewer.type('lower this crate');
        await enter();
        const first = await posted(1);
        assert.match(first.anchor.snippet, /data-entity="\/Level\/Crate"/);
        await viewer.until(`${pop}.hidden`);
        const [x, y] = await f.evaluate<number[]>(
            "(() => { const c = document.querySelector('canvas'); const v = app.root.findByPath('DirectorCamera').camera.worldToScreen(app.root.findByPath('Level/Crate').getPosition()); return [v.x / c.clientWidth, v.y / c.clientHeight]; })()"
        );
        assert.ok(
            Math.abs(first.anchor.at.x - x) < 0.01 && Math.abs(first.anchor.at.y - y) < 0.01,
            `pinned at ${first.anchor.at.x}, ${first.anchor.at.y}; the crate is at ${x}, ${y}`
        );

        // an entity above the view: its box waits at the top edge, says so, and takes what is typed
        await f.evaluate(
            `(() => { const e = new app.root.constructor('Far'); app.root.addChild(e); e.setPosition(0, 300, 0); ${TOOLS}.select([e]); })()`
        );
        await viewer.until("document.querySelector('.tools-sel').textContent === '/Far'");
        await viewer.evaluate("document.querySelector('.frame-wrap iframe').focus()");
        await enter();
        await viewer.until(open);
        assert.deepEqual(await viewer.evaluate(box), { shows: true, mark: 'Off screen', typing: true });
        const top = await viewer.evaluate<number>(
            `${pop}.getBoundingClientRect().top - document.querySelector('.frame-wrap').getBoundingClientRect().top`
        );
        assert.ok(top < 20, `the box is ${top}px down`);
        await viewer.type('make it warmer');
        assert.equal(await viewer.evaluate(`${pop}.querySelector('textarea').value`), 'make it warmer');
        await enter();
        const second = await posted(2);
        assert.match(second.anchor.snippet, /data-entity="\/Far"/);
        assert.equal(second.comments[0].text, 'make it warmer');
        assert.deepEqual(errors(viewer), []);
        await viewer.close();
    });

    test('the shortcuts work after a click on an Inspector tab, and a key typed into its filter stays there', async () => {
        const s = await serve('?panel');
        const viewer = await b.open(s.url, { width: 1400, height: 800 });
        const f = await viewer.frame(`http://${s.id}.localhost:${d.port}/?panel`);
        await f.until(ready);
        const tool = (id: string) => `document.querySelector('.tools-bar [data-id="${id}"]')`;
        const mode = "document.querySelector('.bar .mode')";
        const inspect = 'document.querySelector(\'.bar [aria-label="Inspector"]\')';
        const side = "parent.frames['director-inspector']";
        const panel = `${side}.document.body.firstElementChild?.shadowRoot`;
        const MOD = process.platform === 'darwin' ? 4 : 2;
        await f.evaluate(`(() => { const t = ${TOOLS}; t.pause(); t.select([app.root.findByName('Cube')]); })()`);
        await viewer.until(`!!${inspect} && !${inspect}.hidden`);
        await viewer.evaluate(`${inspect}.click()`);
        await f.until(`!!${panel}?.querySelector('.pci-tab') && !!${panel}.querySelector('input')`);
        await viewer.until("document.body.classList.contains('inspecting')");

        // a real click on something of the panel's, which then has the keyboard. it waits for the layout to hold
        // still over two drawn frames, as the browser routes a click into the frame by what it last drew
        const at = async (q: string) => {
            const [x, y] = await f.evaluate<number[]>(
                `(() => { const r = ${q}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`
            );
            const [ox, oy] = await viewer.evaluate<number[]>(
                '(() => { const r = document.querySelector(\'iframe[name="director-inspector"]\').getBoundingClientRect(); return [r.left, r.top]; })()'
            );
            return [ox + x, oy + y];
        };
        const press = async (q: string) => {
            let p = await at(q);
            for (;;) {
                await viewer.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
                const n = await at(q);
                if (n[0] === p[0] && n[1] === p[1]) {
                    break;
                }
                p = n;
            }
            await viewer.click(p[0], p[1]);
        };
        await press(`[...${panel}.querySelectorAll('.pci-tab')].find((x) => x.textContent.trim() === 'Hierarchy')`);
        await f.until(`${panel}.activeElement?.classList.contains('pci-tab')`, 3000);

        // C comments, a tool key picks its tool, and the play key plays and is kept from the browser's print
        await viewer.key('c', 'KeyC', { windowsVirtualKeyCode: 67 });
        await viewer.until(`${mode}.getAttribute('aria-pressed') === 'true'`, 3000);
        await viewer.key('c', 'KeyC', { windowsVirtualKeyCode: 67 });
        await viewer.until(`${mode}.getAttribute('aria-pressed') === 'false'`, 3000);

        // pressed twice before the page hears back, it ends where it began
        await viewer.evaluate(
            `void new MutationObserver((l) => (window.modes ??= []).push(...l.map((r) => r.target.getAttribute('aria-pressed')))).observe(${mode}, { attributeFilter: ['aria-pressed'] })`
        );
        await f.evaluate(
            `[0, 1].forEach(() => ${side}.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC' })))`
        );
        await viewer.until("window.modes?.join() === 'true,false'", 3000);
        await viewer.key('2', 'Digit2', { windowsVirtualKeyCode: 50 });
        await viewer.until(`${tool('rotate')}.getAttribute('aria-pressed') === 'true'`, 3000);
        await f.evaluate(
            `void ${side}.addEventListener('keydown', (e) => e.code === 'KeyP' && (window.printKept = e.defaultPrevented), true)`
        );
        await viewer.key('p', 'KeyP', { windowsVirtualKeyCode: 80, modifiers: MOD });
        await f.until(`!${TOOLS}.paused()`, 3000);
        assert.equal(await f.evaluate('window.printKept'), true);
        await viewer.key('p', 'KeyP', { windowsVirtualKeyCode: 80, modifiers: MOD });
        await f.until(`${TOOLS}.paused()`, 3000);

        // typed into the panel's filter, the same keys are its text
        // a click a busy runner routes before the frame takes focus is pressed again
        const focused = `${panel}.activeElement?.tagName === 'INPUT'`;
        for (let i = 0; ; i++) {
            await press(`${panel}.querySelector('input')`);
            if (
                await f.until(focused, 1000).then(
                    () => true,
                    () => i === 4
                )
            )
                break;
        }
        await f.until(focused, 1);
        await viewer.key('c', 'KeyC', { windowsVirtualKeyCode: 67, text: 'c' });
        await viewer.key('3', 'Digit3', { windowsVirtualKeyCode: 51, text: '3' });

        // the shortcut handlers run on the same keydown that types, so the text landing means they have had their turn
        await f.until(`${panel}.querySelector('input').value === 'c3'`, 3000);
        assert.equal(await f.evaluate(`${panel}.querySelector('input').value`), 'c3');
        assert.equal(await viewer.evaluate(`${mode}.getAttribute('aria-pressed')`), 'false');
        assert.equal(await viewer.evaluate(`${tool('rotate')}.getAttribute('aria-pressed')`), 'true');

        // the panel's pop-out button moves it to a window of its own, and the viewer drops its side for the app
        await f.evaluate(`void (${side}.open = ((o) => (...a) => (${side}.pop = o.apply(${side}, a)))(${side}.open))`);
        await press(`${panel}.querySelector('[aria-label="Pop out"]')`);
        await viewer.until("!document.body.classList.contains('inspecting')", 3000);
        await f.until(`${side}.document.body.childElementCount === 0`, 3000);
        assert.equal(await viewer.evaluate(`${inspect}.getAttribute('aria-pressed')`), 'true');
        assert.equal(await f.evaluate(`${side}.pop?.closed`), false, 'a window opened');

        // hidden from the viewer, it comes back into its frame and the window closes
        await viewer.evaluate(`${inspect}.click()`);
        await viewer.until(`${inspect}.getAttribute('aria-pressed') === 'false'`, 3000);
        await f.until(`!!${panel}?.querySelector('[aria-label="Pop out"]')`, 3000);
        await f.until(`${side}.pop.closed`, 3000);
        await viewer.evaluate(`${inspect}.click()`);
        await viewer.until("document.body.classList.contains('inspecting')", 3000);
        await viewer.close();
    });

    test('an entity the app renames or reparents while paused keeps its selection label, and its one edit', async () => {
        const s = await serve('?rename');
        const page = await b.open(s.frame);
        await page.until(ready);
        await page.evaluate(edit('/Cube', 'e.setLocalPosition(1, 2, 0)'));
        await docOf(s.id, '/Cube');
        await page.until(`${hud('count')} === '1'`);

        // the game's own timer, which runs on while paused
        await page.evaluate("void setTimeout(() => (app.root.findByName('Cube').name = 'Kube'), 0)");
        await page.until(`${hud('selection')} === '/Kube'`, 3000);
        await page.evaluate(
            "void setTimeout(() => app.root.findByName('Kube').reparent(app.root.findByName('Chair')), 0)"
        );
        await page.until(`${hud('selection')} === '/Chair/Kube'`, 3000);

        // moved again, its edit goes with it: one document, from where the app first had it
        await page.evaluate(edit('/Chair/Kube', 'e.setLocalPosition(5, 2, 0)'));
        const doc = await docOf(s.id, '/Chair/Kube');
        assert.deepEqual(doc.pos, [5, 2, 0]);
        assert.deepEqual(doc.from.pos, [0, 2, 0]);
        await page.until(`${hud('status')} === 'Saved' || ${hud('status')} === ''`);
        await sleep(600);
        assert.deepEqual(
            (await edits(s.id)).map((x) => x.data.path),
            ['/Chair/Kube']
        );
        assert.equal(await page.evaluate(hud('count')), '1');
        assert.deepEqual(errors(page), []);
        await page.close();
    });
});
