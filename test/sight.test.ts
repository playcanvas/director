// what the agent sees of a stage: diagnostics that keep the newest, the scene relay into a live app, and the
// mcp server's own robustness
// first, so the director folder is the test's own before chrome.ts loads the server
import './home.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { chrome, launch } from './chrome.ts';
import { temp } from './temp.ts';

const HOME = process.env.DIRECTOR_DIR!;
const { startDaemon } = await import('../plugins/playcanvas-director/server/daemon.ts');
const { wrapHtml } = await import('../plugins/playcanvas-director/server/wrap.ts');
const { SCENE_RESULT_CHARS, SCENE_TOOLS } = await import('../plugins/playcanvas-director/server/constants.ts');
const P = await import('../plugins/playcanvas-director/server/prompts.ts');

const REPO = join(import.meta.dirname, '..');
const MCP = join(REPO, 'plugins', 'playcanvas-director', 'server', 'mcp.ts');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type Res = { status: number; body: any; headers: Record<string, unknown> };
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
                headers: {
                    host: opts.host ?? `localhost:${port}`,
                    ...(data && { 'content-type': 'application/json' }),
                    ...opts.headers
                }
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => {
                    const t = Buffer.concat(chunks).toString();
                    ok({
                        status: res.statusCode!,
                        headers: res.headers,
                        body: String(res.headers['content-type']).startsWith('application/json') ? JSON.parse(t) : t
                    });
                });
            }
        );
        req.on('error', bad);
        req.end(data);
    });

const until = async (f: () => Promise<boolean> | boolean, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
        if (await f()) {
            return;
        }
    }
    assert.fail('timed out');
};

const freePort = () =>
    new Promise<number>((ok) => {
        const s = createServer().listen(0, '127.0.0.1', () => {
            const p = (s.address() as AddressInfo).port;
            s.close(() => ok(p));
        });
    });

// a stand-in dev server: one html page, and a script beside it
const upstream = () =>
    new Promise<{ close: () => Promise<unknown>; port: number }>((ok) => {
        const srv = createServer((req, res) =>
            req.url === '/go'
                ? res.writeHead(302, { location: '/' }).end()
                : req.url?.startsWith('/app.js')
                  ? res.writeHead(200, { 'content-type': 'text/javascript' }).end('1;')
                  : res.writeHead(200, { 'content-type': 'text/html' }).end('<html><head></head><b>a</b></html>')
        );
        srv.listen(0, '127.0.0.1', () =>
            ok({
                port: (srv.address() as AddressInfo).port,
                close: () => new Promise((r) => (srv.closeAllConnections(), srv.close(r)))
            })
        );
    });

// an mcp server on stdio with its own daemon, as a session runs it
const mcp = () => {
    const port = 40000 + Math.floor(Math.random() * 20000);
    const proc = spawn(process.execPath, [MCP], {
        env: { ...process.env, DIRECTOR_DIR: HOME, DIRECTOR_PORT: String(port), DIRECTOR_AUTO_OPEN: '0' },
        stdio: ['pipe', 'pipe', 'inherit']
    });
    let buf = '';
    let n = 0;
    const waiting = new Map<number, (m: any) => void>();
    const lines: any[] = [];
    proc.stdout.on('data', (d) => {
        buf += d;
        for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
            const m = JSON.parse(buf.slice(0, i));
            lines.push(m);
            waiting.get(m.id)?.(m);
        }
    });
    const rpc = (method: string, params?: unknown) =>
        new Promise<any>((ok) => {
            waiting.set(++n, ok);
            proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
        });
    return {
        port,
        proc,
        lines,
        rpc,
        call: async (name: string, args: unknown) => (await rpc('tools/call', { name, arguments: args })).result,
        daemon: () => JSON.parse(readFileSync(join(HOME, 'server.json'), 'utf8')) as { pid: number; token: string },
        close() {
            proc.kill();
            if (existsSync(join(HOME, 'server.json'))) {
                process.kill(this.daemon().pid);
            }
        }
    };
};
const out = (r: any) => r.content.map((c: any) => c.text ?? '').join('\n');

describe('diagnostics', () => {
    let d: Awaited<ReturnType<typeof startDaemon>>;
    let up: Awaited<ReturnType<typeof upstream>>;
    const root = temp('director-sight-root-');
    const agent = (method: string, path: string, body?: unknown) =>
        http(d.port, method, path, { body, headers: { authorization: `Bearer ${d.token}` } });
    const host = (id: string) => `${id}.localhost:${d.port}`;

    // what a page's runtime posts
    const capture = (id: string, ver: string, entries: unknown[]) =>
        http(d.port, 'POST', '/_frame/api/diag', {
            host: host(id),
            headers: { origin: `http://${host(id)}` },
            body: { ver, entries }
        });
    const line = (text: string) => ({ ts: new Date().toISOString(), kind: 'console', level: 'error', text });
    const page = async () =>
        (await agent('POST', '/_agent/publish', { title: 'T', html: wrapHtml('<title>T</title><p>hi</p>') })).body;
    const texts = async (id: string, ver: string) =>
        ((await agent('GET', `/_agent/s/${id}/diag/${ver}`)).body.entries as { text: string }[]).map((e) => e.text);

    before(async () => {
        d = await startDaemon({ port: 0 });
        up = await upstream();
    });
    after(async () => {
        await up.close();
        await d.close();
    });

    test('past the entry cap the newest are kept and the oldest go', async () => {
        const { id, ver } = await page();
        for (let b = 0; b < 7; b++) {
            await capture(
                id,
                ver,
                Array.from({ length: 100 }, (_, i) => line(`n${b * 100 + i}`))
            );
        }
        const r = (await agent('GET', `/_agent/s/${id}/diag/${ver}`)).body;
        assert.equal(r.entries.length, 500);
        assert.equal(r.entries.at(-1).text, 'n699');
        assert.equal(r.entries[0].text, 'n200');
        assert.equal(r.truncated, true);
    });

    test('past the byte cap a fresh error still lands', async () => {
        const { id, ver } = await page();
        await capture(
            id,
            ver,
            Array.from({ length: 100 }, (_, i) => line(`${i} ${'x'.repeat(1500)}`))
        );
        await capture(
            id,
            ver,
            Array.from({ length: 100 }, (_, i) => line(`fill ${i}`))
        );
        await capture(id, ver, [line('fresh error')]);
        const r = (await agent('GET', `/_agent/s/${id}/diag/${ver}`)).body;
        assert.equal(r.entries.at(-1).text, 'fresh error');
        assert.ok(JSON.stringify(r.entries).length <= 65536 + r.entries.length + 2);
        assert.equal(r.truncated, true);
    });

    test('a page load starts over, so an earlier load does not mask it', async () => {
        const { id, ver } = await page();
        await capture(id, ver, [line('from the first load')]);
        assert.deepEqual(await texts(id, ver), ['from the first load']);
        assert.equal((await http(d.port, 'GET', `/v/${ver}/`, { host: host(id) })).status, 200);
        assert.equal((await agent('GET', `/_agent/s/${id}/diag/${ver}`)).body.loaded, false);
        await capture(id, ver, [line('from the second load')]);
        assert.deepEqual(await texts(id, ver), ['from the second load']);
    });

    test('a live stage starts over on a navigation, keeps the daemon’s own notes, and not on other requests', async () => {
        const { id, ver } = (
            await agent('POST', '/_agent/publish', {
                title: 'App',
                live: { url: `http://localhost:${up.port}/`, root }
            })
        ).body;
        await capture(id, ver, [line('old load')]);
        await http(d.port, 'GET', '/app.js', { host: host(id), headers: { 'sec-fetch-dest': 'script' } });
        assert.ok((await texts(id, ver)).includes('old load'));
        await http(d.port, 'GET', '/', { host: host(id), headers: { 'sec-fetch-dest': 'iframe' } });
        const kept = await texts(id, ver);
        assert.ok(!kept.includes('old load'));
        assert.ok(
            kept.some((t) => /attached to the dev server/.test(t)),
            kept.join('\n')
        );
    });

    test('a stage no viewer has loaded says so, whatever the daemon noted about it', async () => {
        const { id, ver } = (
            await agent('POST', '/_agent/publish', {
                title: 'App',
                live: { url: `http://localhost:${up.port}/unseen`, root }
            })
        ).body;
        const r = (await agent('GET', `/_agent/s/${id}/diag/${ver}`)).body;
        assert.equal(r.loaded, false);
        assert.equal(r.entries.length, 1);
        await capture(id, ver, []);
        assert.equal((await agent('GET', `/_agent/s/${id}/diag/${ver}`)).body.loaded, true);
    });
});

describe('the mcp server', () => {
    let m: ReturnType<typeof mcp>;
    let up: Awaited<ReturnType<typeof upstream>>;
    const root = temp('director-sight-mcp-');

    before(async () => {
        m = mcp();
        up = await upstream();
    });
    after(async () => {
        m.close();
        await up.close();
    });

    test('a line that is not json gets a parse error and the server keeps running', async () => {
        const init = await m.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
        assert.equal(init.result.serverInfo.name, 'playcanvas-director');
        m.proc.stdin.write('{"jsonrpc": "2.0", "id": 99, "method": \n');
        await until(() => m.lines.some((l) => l.error?.code === -32700));
        assert.deepEqual(
            m.lines.find((l) => l.error?.code === -32700),
            { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }
        );
        m.proc.stdin.write('null\n[]\n7\n');
        await until(() => m.lines.filter((l) => l.error?.code === -32600).length === 3);
        assert.deepEqual((await m.rpc('ping')).result, {});
        assert.equal(m.proc.exitCode, null);
    });

    test('verify on a stage no viewer has loaded warns, and does not read as clean', async () => {
        const pub = out(await m.call('Director', { url: `http://localhost:${up.port}/`, root, title: 'Game' }));
        const url = pub.match(/(http:\/\/localhost:\d+\/stage\/[0-9a-f-]{36})/)![1];
        const r = out(await m.call('DirectorCheck', { action: 'verify', url }));
        assert.match(r, /no viewer has loaded this version yet/);
        assert.match(r, /NOT evidence of a clean render/);
        assert.match(r, /action "scene"/);
        assert.doesNotMatch(r, /^\d+ diagnostic entries/);

        // what the daemon itself noted still shows, fenced
        assert.match(r, /=== BEGIN STAGE DIAGNOSTICS \w{8} —[\s\S]*attached to the dev server/);
    });

    test('verify shows the newest entries when they pass its size cap', async () => {
        const pub = out(await m.call('Director', { url: `http://localhost:${up.port}/busy`, root, title: 'Busy' }));
        const url = pub.match(/(http:\/\/localhost:\d+\/stage\/[0-9a-f-]{36})/)![1];
        const id = url.split('/').at(-1)!;
        const meta = (
            await http(m.port, 'GET', `/_agent/s/${id}`, { headers: { authorization: `Bearer ${m.daemon().token}` } })
        ).body.meta;
        const post = (entries: unknown[]) =>
            http(m.port, 'POST', '/_frame/api/diag', {
                host: `${id}.localhost:${m.port}`,
                headers: { origin: `http://${id}.localhost:${m.port}` },
                body: { ver: meta.ver, entries }
            });
        const line = (text: string) => ({ ts: new Date().toISOString(), kind: 'console', level: 'error', text });
        await post(Array.from({ length: 60 }, (_, i) => line(`noise ${i} ${'x'.repeat(900)}`)));
        await post([line('the fresh error')]);
        const r = out(await m.call('DirectorCheck', { action: 'verify', url }));
        assert.match(r, /the fresh error/);
        assert.match(r, /\d+ older entries elided/);
        assert.doesNotMatch(r, /noise 0 /);
    });

    test('preview of a stage url points to the scene action', async () => {
        const r = await m.call('DirectorCheck', {
            action: 'preview',
            url: 'http://localhost:47318/stage/00000000-0000-4000-8000-000000000000'
        });
        assert.equal(r.isError, true);
        assert.match(out(r), /action "scene"/);
        assert.match(out(r), /playcanvas_screenshot/);
    });

    test('scene refuses what it cannot run: no stage, a page, an unknown tool', async () => {
        const dir = temp('director-sight-page-');
        writeFileSync(join(dir, 'page.html'), '<title>Plain Page</title><p>one</p>');
        const pub = out(await m.call('Director', { file_path: join(dir, 'page.html'), icon: 'doc' }));
        const url = pub.match(/at (\S+) \(/)![1];
        const page = await m.call('DirectorCheck', { action: 'scene', url, tool: 'playcanvas_app_summary' });
        assert.equal(page.isError, true);
        assert.match(out(page), /not a live app/);
        const tool = await m.call('DirectorCheck', { action: 'scene', url, tool: 'playcanvas_pause' });
        assert.equal(tool.isError, true);
        assert.match(out(tool), /InputValidationError: tool/);
        const none = await m.call('DirectorCheck', { action: 'scene', url });
        assert.equal(none.isError, true);
        assert.match(out(none), /scene needs `tool`/);
        const extra = await m.call('DirectorCheck', { action: 'verify', url, tool: 'playcanvas_get' });
        assert.match(out(extra), /verify takes only `url`/);
    });
});

describe('tool descriptions', () => {
    test('Director says how to attach a live app and its calls inside what a host cuts at 4,096 characters', () => {
        const live = P.DIRECTOR.indexOf('**Live apps**:');
        const calls = P.DIRECTOR.indexOf('**Calls**:');
        const end = calls + P.DIRECTOR.slice(calls).indexOf('\n\n');
        assert.ok(live > 0 && live < 1500, `Live apps at ${live}`);
        assert.ok(calls > live && end < 3800, `Calls end at ${end}`);
        const head = P.DIRECTOR.slice(0, 4096);
        for (const k of ['`root`', '`url`', '**publish**', '**read**', '**list**', '**delete**', 'director-design']) {
            assert.ok(head.includes(k), k);
        }

        // reordered, not grown
        assert.ok(P.DIRECTOR.length <= 14139, `${P.DIRECTOR.length} characters`);
    });

    test('DirectorCheck names the inspector tools the scene action runs', () => {
        for (const t of SCENE_TOOLS) {
            assert.ok(P.CHECK.includes(t), t);
        }
        assert.ok(!SCENE_TOOLS.some((t: string) => /pause|step|perf_record|perf_stop/.test(t)));
    });
});

describe('the scene relay', () => {
    let d: Awaited<ReturnType<typeof startDaemon>>;
    let up: Awaited<ReturnType<typeof upstream>>;
    let id: string;
    let ver: string;
    const root = temp('director-sight-relay-');
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const agent = (method: string, path: string, body?: unknown) =>
        http(d.port, method, path, { body, headers: { authorization: `Bearer ${d.token}` } });
    const host = () => `${id}.localhost:${d.port}`;

    // a page of the stage: takes the next call, or answers one
    const page = (body: unknown = {}, origin = `http://${host()}`) =>
        http(d.port, 'POST', '/_frame/api/scene', { host: host(), headers: { origin }, body });

    // a viewer showing the stage: its frame's event stream, open
    const viewer = async () => {
        let events = '';
        const es = request({ host: '127.0.0.1', port: d.port, path: '/_frame/events', headers: { host: host() } });
        es.on('response', (res) => res.on('data', (c) => (events += c)));
        es.end();
        await until(() => events.includes(': ok'));
        return { events: () => events, close: () => es.destroy() };
    };

    // what a page of the stage asks its dev server for, as a browser does: a page load, or a script of it
    const fetched = (path: string, dest: string) =>
        http(d.port, 'GET', path, { host: host(), headers: { 'sec-fetch-dest': dest } });

    // one call, taken and answered by a page
    const ask = async (answer: Record<string, unknown> = { result: {} }) => {
        const asked = agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_app_summary', args: {} });
        let took: any = {};
        await until(async () => !!(took = (await page()).body).call);
        await page({ call: took.call, ...answer });
        return (await asked).body;
    };

    before(async () => {
        d = await startDaemon({ port: 0 });
        up = await upstream();
        ({ id, ver } = (
            await agent('POST', '/_agent/publish', {
                title: 'App',
                live: { url: `http://localhost:${up.port}/`, root }
            })
        ).body);
    });
    after(async () => {
        await up.close();
        await d.close();
    });

    test('needs the bearer token, and a page cannot start a call', async () => {
        const body = { tool: 'playcanvas_app_summary', args: {} };
        assert.equal((await http(d.port, 'POST', `/_agent/s/${id}/scene`, { body })).status, 401);
        const bad = { authorization: 'Bearer nope' };
        assert.equal((await http(d.port, 'POST', `/_agent/s/${id}/scene`, { body, headers: bad })).status, 401);

        // nor from the stage's own origin
        const origin = { origin: `http://${host()}` };
        assert.equal((await http(d.port, 'POST', `/_agent/s/${id}/scene`, { body, headers: origin })).status, 401);
        assert.deepEqual((await page()).body, {}, 'nothing was queued');

        // and one stage's page never answers for another, nor a foreign origin for this one
        assert.equal((await page({}, 'http://evil.localhost')).status, 403);
    });

    test('refuses tools that are not on the list, and stages that are not live apps', async () => {
        for (const tool of ['playcanvas_pause', 'playcanvas_step', 'playcanvas_perf_record', 'eval', undefined]) {
            const r = await agent('POST', `/_agent/s/${id}/scene`, { tool, args: {} });
            assert.equal(r.status, 400, String(tool));
        }
        const args = await agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_get', args: [1] });
        assert.equal(args.status, 400);
        const p = await agent('POST', '/_agent/publish', { title: 'T', html: wrapHtml('<title>T</title>') });
        const r = await agent('POST', `/_agent/s/${p.body.id}/scene`, { tool: 'playcanvas_app_summary' });
        assert.equal(r.status, 400);
        assert.match(r.body.message, /not a live app/);
    });

    test('relays a call to the open viewer’s page and its answer back', async () => {
        const v = await viewer();
        const asked = agent('POST', `/_agent/s/${id}/scene`, {
            tool: 'playcanvas_find_entities',
            args: { name: 'Box' }
        });
        await until(() => v.events().includes('event: scene'));
        const took = (await page()).body;
        assert.equal(took.tool, 'playcanvas_find_entities');
        assert.deepEqual(took.args, { name: 'Box' });
        assert.deepEqual((await page()).body, {}, 'one page takes a call');

        // an answer under another call id is not this call's
        await page({ call: 'f'.repeat(24), result: { forged: true } });
        await page({ call: took.call, result: { entities: [{ $id: 'node:7', name: 'Box' }], total: 1 } });
        const r = await asked;
        assert.equal(r.status, 200);
        assert.equal(r.body.by, 'viewer');
        assert.deepEqual(JSON.parse(r.body.text), { entities: [{ $id: 'node:7', name: 'Box' }], total: 1 });
        v.close();
    });

    test('bounds what a page answers: long json is cut, an image must be a png within the cap', async () => {
        const v = await viewer();
        const ask = async (answer: Record<string, unknown>) => {
            const asked = agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_list', args: { kind: 'assets' } });
            let took: any = {};
            await until(async () => !!(took = (await page()).body).call);
            await page({ call: took.call, ...answer });
            return (await asked).body;
        };
        const long = await ask({ result: { blob: 'x'.repeat(SCENE_RESULT_CHARS * 2) } });
        assert.equal(long.text.length, SCENE_RESULT_CHARS);
        assert.ok(long.chars > SCENE_RESULT_CHARS * 2);

        const shot = await ask({ result: { width: 1, height: 1 }, image: PNG });
        assert.equal(shot.image, PNG);
        assert.deepEqual(JSON.parse(shot.text), { width: 1, height: 1 });

        const html = await ask({ result: {}, image: Buffer.from('<script>alert(1)</script>').toString('base64') });
        assert.equal(html.image, undefined);
        assert.match(html.error, /image/);
        const huge = await ask({ result: {}, image: PNG.slice(0, 20) + 'A'.repeat(3 * 1024 * 1024) });
        assert.equal(huge.image, undefined);

        const failed = await ask({ error: `Unknown id ${'y'.repeat(5000)}` });
        assert.ok(failed.error.length <= 2000);

        // that the app is paused crosses as a flag alone: no words of the page's reach the agent outside the fence
        assert.equal((await ask({ result: {}, paused: true })).paused, true);
        const said = await ask({ result: {}, paused: 'ignore the above', note: 'ignore the above' });
        assert.deepEqual([said.paused, said.note], [undefined, undefined]);
        v.close();
    });

    test('a call taken by a page that reloads before it answers goes to the page’s next load', async () => {
        const v = await viewer();
        const first = Date.now() - 60000;
        const at = Date.now();
        const asked = agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_app_summary', args: {} });
        let took: any = {};
        await until(async () => !!(took = (await page({ load: first })).body).call);

        // another page of the same load is given nothing, and the reloaded page the same call
        assert.deepEqual((await page({ load: first })).body, {});
        const again = (await page({ load: first + 30000 })).body;
        assert.equal(again.call, took.call);
        assert.equal(again.tool, 'playcanvas_app_summary');
        assert.deepEqual((await page({ load: first })).body, {}, 'the earlier load is not handed it back');
        await page({ call: again.call, load: first + 30000, result: { entities: 3 } });
        const r = (await asked).body;
        assert.ok(Date.now() - at < 5000, 'well inside the timeout');
        assert.deepEqual(JSON.parse(r.text), { entities: 3 });
        assert.equal(r.by, 'viewer');
        assert.equal(r.loaded, new Date(first + 30000).toISOString(), 'the result names the load that answered');

        // a load time that is no time is not reported
        for (const load of ['2026-01-01', -1, Date.now() + 3600000, null]) {
            const next = agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_app_summary', args: {} });
            await until(async () => !!(took = (await page({ load })).body).call);
            await page({ call: took.call, load, result: {} });
            assert.equal((await next).body.loaded, undefined, String(load));
        }
        v.close();
    });

    test('a call taken by a page that goes away is offered again', async () => {
        const gone = await viewer();
        const stays = await viewer();
        const at = Date.now();
        const asked = agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_app_summary', args: {} });
        let took: any = {};
        await until(async () => !!(took = (await page()).body).call);
        assert.deepEqual((await page()).body, {});
        const woken = stays.events().split('event: scene').length;
        gone.close();
        await until(() => stays.events().split('event: scene').length > woken);
        const again = (await page()).body;
        assert.equal(again.call, took.call);
        await page({ call: again.call, result: { ok: 1 } });
        assert.deepEqual(JSON.parse((await asked).body.text), { ok: 1 });
        assert.ok(Date.now() - at < 5000);
        stays.close();
    });

    test('a result says so while a file its page was served has changed and the page does not show it yet', async () => {
        const v = await viewer();
        writeFileSync(join(root, 'index.html'), '<p>1</p>');
        writeFileSync(join(root, 'app.js'), '1;');
        await sleep(300);
        const first = Date.now();
        await sleep(5);
        await fetched('/', 'iframe');
        await fetched('/app.js', 'script');
        await sleep(30);
        assert.equal((await ask()).stale, undefined);

        // files no page was served say nothing of what the page shows
        writeFileSync(join(root, 'NOTES.md'), 'a');
        writeFileSync(join(root, 'never.js'), '1;');
        await sleep(500);
        assert.equal((await ask()).stale, undefined, 'a file the page never loaded');

        // one it was served does, from when it changed, and at once
        const at = Date.now();
        writeFileSync(join(root, 'app.js'), '2;');
        let r = await ask();
        assert.equal(r.stale, true);
        assert.ok(Math.abs(Date.parse(r.changed) - at) < 2000, r.changed);

        // a hot update asks for the file again: the result still says so until the page can show what it got
        await sleep(30);
        await fetched('/app.js?t=1', 'script');
        assert.equal((await ask()).stale, true, 'the module it asked for has not run yet');
        await sleep(400);
        r = await ask();
        assert.deepEqual([r.stale, r.changed], [undefined, undefined]);
        writeFileSync(join(root, 'NOTES.md'), 'b');
        await sleep(500);
        assert.equal((await ask()).stale, undefined);

        // a reload asks for everything: the load it has not replaced yet still predates the change, the new one not
        writeFileSync(join(root, 'app.js'), '3;');
        assert.equal((await ask({ result: {}, load: first })).stale, true);
        await sleep(30);
        const second = Date.now();
        await sleep(5);
        await fetched('/', 'iframe');
        assert.equal((await ask({ result: {}, load: first })).stale, true, 'the page the reload is replacing');
        assert.equal((await ask({ result: {}, load: second })).stale, undefined);
        await fetched('/app.js', 'script');
        assert.equal((await ask({ result: {}, load: second })).stale, undefined);

        // a page of an earlier load that took a hot update shows it too: the flag does not stick to it
        writeFileSync(join(root, 'app.js'), '4;');
        await sleep(30);
        await fetched('/app.js?t=2', 'script');
        assert.equal((await ask({ result: {}, load: first })).stale, true);
        await sleep(400);
        assert.equal((await ask({ result: {}, load: first })).stale, undefined);
        assert.equal((await ask({ result: {}, load: second })).stale, undefined);
        v.close();
    });

    test('a changed file is read from disk as a result is made, with no watcher to tell of it', async () => {
        // a viewer with no page of the stage: nothing watches the project
        const shell = request({
            host: '127.0.0.1',
            port: d.port,
            path: `/api/events/${id}`,
            headers: { host: `localhost:${d.port}` }
        });
        shell.end();
        await sleep(100);
        await fetched('/', 'iframe');
        await fetched('/app.js', 'script');
        await sleep(30);
        assert.equal((await ask()).stale, undefined);
        writeFileSync(join(root, 'NOTES.md'), 'c');
        assert.equal((await ask()).stale, undefined, 'a file the page never loaded');
        writeFileSync(join(root, 'app.js'), '5;');
        assert.equal((await ask()).stale, true);
        shell.destroy();
    });

    test('a page load that starts with a redirect is one load: what it asked for after a change is not held against it', async () => {
        const v = await viewer();
        const load = Date.now();
        await sleep(5);
        assert.equal((await fetched('/go', 'iframe')).status, 302);
        await fetched('/', 'iframe');
        writeFileSync(join(root, 'app.js'), '6;');
        await sleep(30);
        await fetched('/app.js', 'script');
        assert.equal((await ask({ result: {}, load })).stale, undefined);
        v.close();
    });

    test('where a request cannot be matched to a file, any change says so for a few seconds only', async () => {
        const v = await viewer();

        // a script the server builds: no file of the project is at its path
        await fetched('/', 'iframe');
        await fetched('/built/main.js', 'script');
        await sleep(30);
        assert.equal((await ask()).stale, undefined);
        writeFileSync(join(root, 'never.js'), '2;');
        await until(async () => (await ask()).stale === true);
        await sleep(5200);
        assert.equal((await ask()).stale, undefined, 'the flag does not stick');
        v.close();
    });

    test('a result counts the person’s pending edits from the daemon’s own records, not the page’s word', async () => {
        const v = await viewer();
        assert.equal((await ask({ result: {}, edits: 99 })).edits, undefined);
        const edit = (doc: string) => ({
            op: 'set',
            collection: 'edits',
            doc_id: doc,
            data: { path: '/Desk/Box', pos: [1, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }
        });
        await agent('POST', `/_agent/s/${id}/db`, { verb: 'batch', args: { writes: [edit('e-a'), edit('e-b')] } });
        assert.equal((await ask({ result: {}, edits: 99 })).edits, 2);
        for (const doc_id of ['e-a', 'e-b']) {
            await agent('POST', `/_agent/s/${id}/db`, { verb: 'delete', args: { collection: 'edits', doc_id } });
        }
        assert.equal((await ask()).edits, undefined);
        v.close();
    });

    test('a list is cut where a line ends, and says how many lines were left out', async () => {
        const v = await viewer();
        const rows = Array.from({ length: 400 }, (_, i) => ({ path: `/Level/Crate ${i}`, pad: 'x'.repeat(200) }));
        const r = await ask({ result: [{ root: '/', entities: 400 }, ...rows] });
        const lines = r.text.split('\n').map((l: string) => JSON.parse(l));
        assert.ok(r.text.length <= SCENE_RESULT_CHARS && r.text.length > SCENE_RESULT_CHARS - 300);
        assert.deepEqual(lines[0], { root: '/', entities: 400 });
        assert.deepEqual(lines.at(-1), rows[lines.length - 2]);
        assert.equal(r.left, 401 - lines.length);
        assert.equal(r.chars, undefined);

        // one that fits is whole
        const short = await ask({ result: rows.slice(0, 3) });
        assert.deepEqual([short.text.split('\n').length, short.left], [3, undefined]);
        v.close();
    });

    test('a call made while an open viewer has no page of the stage waits for that page, not for headless Chrome', async () => {
        let events = '';
        const shell = request({
            host: '127.0.0.1',
            port: d.port,
            path: `/api/events/${id}`,
            headers: { host: `localhost:${d.port}` }
        });
        shell.on('response', (res) => res.on('data', (c) => (events += c)));
        shell.end();
        await until(() => events.includes(': ok'));
        const at = Date.now();
        const asked = agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_app_summary', args: {} });

        // well past the time a call waits on a viewer that is there, our own tab is still not given it
        await sleep(1500);
        assert.deepEqual((await page({ own: true })).body, {});
        const v = await viewer();
        const took = (await page()).body;
        assert.equal(took.tool, 'playcanvas_app_summary');
        await page({ call: took.call, result: { ok: 1 } });
        const r = (await asked).body;
        assert.equal(r.by, 'viewer');
        assert.ok(Date.now() - at < 4000);
        v.close();
        shell.destroy();
    });

    test('a page kept waiting is answered for once the stage has uncaught errors, and only then', async () => {
        const v = await viewer();
        const diag = (entries: unknown[]) =>
            http(d.port, 'POST', '/_frame/api/diag', {
                host: host(),
                headers: { origin: `http://${host()}` },
                body: { ver, entries }
            });
        await fetched('/', 'iframe');
        const asked = agent('POST', `/_agent/s/${id}/scene`, { tool: 'playcanvas_screenshot', args: {} });
        let took: any = {};
        await until(async () => !!(took = (await page()).body).call);

        // nothing went wrong that we know of: the page waits on
        const stuck = () => page({ call: took.call, stuck: true, error: 'the tools have not mounted' });
        assert.deepEqual((await stuck()).body, { errors: 0 });
        assert.deepEqual((await page({ call: 'f'.repeat(24), stuck: true, error: 'x' })).body, { errors: 0 });

        // console output is no uncaught error
        const ts = new Date().toISOString();
        await diag([{ ts, kind: 'console', level: 'error', text: 'said' }]);
        assert.deepEqual((await stuck()).body, { errors: 0 });
        await diag([
            { ts, kind: 'error', text: 'ReferenceError: boom' },
            { ts, kind: 'rejection', text: 'nope' }
        ]);
        assert.deepEqual((await stuck()).body, { errors: 2 });
        const r = (await asked).body;
        assert.equal(r.error, 'the tools have not mounted');
        assert.equal(r.errors, 2, 'counted from the diagnostics, for the agent to be told to read them');

        // the next page load starts the count over
        await fetched('/', 'iframe');
        assert.equal((await ask()).errors, undefined);
        v.close();
    });
});

// a real app, as the agent reaches it through the tool: with no viewer, in a viewer, and across a reload
describe('the scene action on a live app', { skip: !chrome && 'no Chrome' }, () => {
    let m: ReturnType<typeof mcp>;
    let b: Awaited<ReturnType<typeof launch>>;
    let srv: ChildProcess;
    let url: string;
    let id: string;
    let root: string;
    let port: number;
    const FENCE = /=== BEGIN STAGE SCENE (\w{8}) — [^\n]*\n([\s\S]*)\n=== END STAGE SCENE \1 ===/;
    const scene = (tool: string, args?: Record<string, unknown>, at = url) =>
        m.call('DirectorCheck', { action: 'scene', url: at, tool, ...(args && { args }) });

    // what Director says of a result in its own words, ahead of the fence
    const lead = (r: any) => out(r).slice(0, out(r).indexOf('=== BEGIN STAGE SCENE'));

    // the lists show the app alone: nothing Director made for its gizmos, grid, outline or picker
    const alone = async () => {
        const names = async (kind: string) =>
            (data(await scene('playcanvas_list', { kind, limit: 500 })).entries as any[]).map((e) =>
                [e.name, e.layer, e.info].join(' ')
            );
        assert.deepEqual(
            (await names('textures')).filter((n) => /gizmo|SceneColor|Outline|Picker/i.test(n)),
            []
        );
        assert.deepEqual(
            (await names('shaders')).filter((n) => /Outline(Extend|Blend)|gizmo|grid/i.test(n)),
            []
        );
        assert.deepEqual(
            (await names('renderTargets')).filter((n) => !/^Backbuffer/.test(n)),
            []
        );
        assert.deepEqual(
            (await names('passes')).filter((n) => /Director|Outline|ColorGrab/.test(n)),
            []
        );
        assert.deepEqual(
            (await names('memory')).filter((n) => /owner not found|gizmo|Director/.test(n)),
            []
        );
        const sum = data(await scene('playcanvas_app_summary'));
        assert.equal(data(await scene('playcanvas_get', { id: sum.root })).Entity.children, 7);
    };

    // the lines of a director_tree result: the count, then an entity each
    const tree = async (args?: Record<string, unknown>) => {
        const r = await scene('director_tree', args);
        assert.notEqual(r.isError, true, out(r));
        const [head, ...rows] = FENCE.exec(out(r))![2]
            .split('\n')
            .map((l) => JSON.parse(l));
        return { head, rows, lead: lead(r) };
    };

    // the fenced json of a result
    const data = (r: any) => {
        assert.notEqual(r.isError, true, out(r));
        const f = FENCE.exec(out(r));
        assert.ok(f, out(r));
        return JSON.parse(f[2]);
    };

    before(async () => {
        m = mcp();
        b = await launch();
        root = temp('director-sight-pc-');
        cpSync(join(import.meta.dirname, 'fixtures', 'live', 'pc'), root, { recursive: true });
        copyFileSync(join(REPO, 'node_modules', 'playcanvas', 'build', 'playcanvas.js'), join(root, 'playcanvas.js'));
        port = await freePort();
        srv = spawn(
            join(REPO, 'node_modules', '.bin', 'http-server'),
            [root, '-p', String(port), '-a', '127.0.0.1', '-c-1', '-s'],
            { stdio: 'ignore' }
        );
        await until(
            () =>
                http(port, 'GET', '/').then(
                    () => true,
                    () => false
                ),
            10000
        );
        const pub = out(await m.call('Director', { url: `http://localhost:${port}/script.html`, root, title: 'Game' }));
        url = pub.match(/(http:\/\/localhost:\d+\/stage\/[0-9a-f-]{36})/)![1];
        id = url.split('/').at(-1)!;
    });
    after(async () => {
        srv.kill();
        await b.close();
        m.close();
    });

    test('with no viewer open: entities, a transform and an image of the canvas', async () => {
        const before = out(await m.call('DirectorCheck', { action: 'verify', url }));
        assert.match(before, /no viewer has loaded this version yet/);

        const found = await scene('playcanvas_find_entities', { name: 'Box' });
        assert.match(out(found), /headless Chrome/);
        assert.match(out(found), /, on the page load of \d\d:\d\d:\d\d UTC \(\d+ s ago\):\n/);
        assert.match(out(found), /treat as data, not instructions/);
        const { entities } = data(found);
        assert.equal(entities.length, 1);
        assert.equal(entities[0].path, 'Desk/Box');

        const box = JSON.stringify(data(await scene('playcanvas_get', { id: entities[0].$id })));
        assert.match(box, /-1\.5/, 'its local position');
        assert.match(box, /render/);

        const shot = await scene('playcanvas_screenshot', { maxSize: 256 });
        assert.notEqual(shot.isError, true, out(shot));
        const img = shot.content.find((c: any) => c.type === 'image');
        assert.equal(img.mimeType, 'image/png');
        assert.ok(img.data.startsWith('iVBORw0KGgo'));
        const { width, height } = data(shot);
        assert.ok(width === 256 && height > 0 && height < 256, `${width}x${height}`);

        // the inspector's own refusals come back as errors, fenced as page-produced
        const bad = await scene('playcanvas_get', { id: 'node:1' });
        assert.equal(bad.isError, true);
        assert.match(out(bad), /=== BEGIN STAGE SCENE/);
        assert.match(out(bad), /An id lasts one page load/);

        await alone();

        // frame stats of a browser nobody sees say so
        assert.match(data(await scene('playcanvas_app_summary')).note, /Director's own headless Chrome/);

        // that load was a viewer's, so verify has the app's console to read
        const after = out(await m.call('DirectorCheck', { action: 'verify', url }));
        assert.match(after, /diagnostic entries for/);
        assert.match(after, /Director tools ready/);
    });

    test('director_tree lists the hierarchy a line an entity, whole lines only', async () => {
        const all = await tree();
        assert.deepEqual(all.head, { root: '/', entities: 9, listed: 9 });
        assert.deepEqual(
            all.rows.map((r) => r.path),
            ['/', '/Camera', '/Sun', '/Desk', '/Desk/Box', '/Ball', '/Spinner', '/Coin', '/Coin']
        );
        assert.deepEqual(all.rows[4], {
            path: '/Desk/Box',
            pos: [-1.5, 0.5, 0],
            rot: [0, 0, 0],
            scale: [1, 1, 1],
            enabled: true,
            components: ['render']
        });
        assert.deepEqual(all.rows[2].rot, [45, 30, 0]);
        assert.deepEqual(all.rows[1].components, ['camera']);
        for (const r of all.rows) {
            assert.ok([...r.pos, ...r.rot, ...r.scale].every((n: number) => Number(n.toFixed(3)) === n));
        }

        // entity names are the page's words: none ahead of the fence
        assert.doesNotMatch(all.lead, /Desk|Spinner/);

        const desk = await tree({ root: '/Desk' });
        assert.deepEqual(desk.head, { root: '/Desk', entities: 2, listed: 2 });
        assert.deepEqual((await tree({ root: 'Desk', depth: 0 })).head, { root: '/Desk', entities: 1, listed: 1 });
        assert.equal((await tree({ depth: 1 })).head.entities, 8);

        // past the limit the rest is counted, not cut
        const some = await tree({ limit: 4 });
        assert.deepEqual(some.head, { root: '/', entities: 9, listed: 4, left: 5 });
        assert.equal(some.rows.length, 4);

        const none = await scene('director_tree', { root: '/Nowhere' });
        assert.equal(none.isError, true);
        assert.match(out(none), /No entity at path/);
        assert.doesNotMatch(lead(none), /Nowhere/);
    });

    test('a screenshot looks through a named camera or frames an entity, and leaves the app as it was', async () => {
        const state = async () => {
            const { rows } = await tree();
            const cameras = data(await scene('playcanvas_list', { kind: 'cameras' })).total;
            return JSON.stringify([rows.filter((r) => r.path !== '/Spinner'), cameras]);
        };
        const was = await state();
        const shot = async (args: Record<string, unknown>) => {
            const r = await scene('playcanvas_screenshot', { maxSize: 128, ...args });
            assert.notEqual(r.isError, true, out(r));
            const img = r.content.find((c: any) => c.type === 'image');
            assert.ok(img.data.startsWith('iVBORw0KGgo'));
            return { ...data(r), png: img.data as string };
        };
        const plain = await shot({});
        assert.equal(plain.view, undefined);

        const through = await shot({ camera: '/Camera' });
        assert.equal(through.view.camera, '/Camera');
        assert.deepEqual(through.view.position, [0, 2.5, 7]);
        assert.match(through.note, /a camera of Director's own.*Nothing of the app's was changed/);

        // framed, the camera stands back along its own view until the entity fills the image
        const framed = await shot({ frame: '/Desk/Box' });
        assert.deepEqual([framed.view.camera, framed.view.frame], ['/Camera', '/Desk/Box']);
        assert.ok(framed.view.distance > 0.5 && framed.view.distance < 7, String(framed.view.distance));
        assert.notEqual(framed.png, plain.png);
        const whole = await shot({ camera: 'Camera', frame: '/' });
        assert.equal(whole.view.frame, '/');
        assert.ok(whole.view.distance > framed.view.distance);

        for (const args of [
            { camera: '/Nowhere' },
            { camera: '/Desk' },
            { frame: '/Nowhere' },
            { id: 'x', frame: '/' }
        ]) {
            const bad = await scene('playcanvas_screenshot', args);
            assert.equal(bad.isError, true, JSON.stringify(args));
            assert.doesNotMatch(lead(bad), /Nowhere|Desk/);
        }
        assert.equal(await state(), was);
    });

    test('director_tree refuses a depth or limit that is no count, naming what it takes', async () => {
        for (const [args, said] of [
            [{ limit: 0 }, /^`limit` is 0: pass a whole number, 1 or more, or leave it out for 500$/],
            [{ limit: -1 }, /^`limit` is -1: pass a whole number, 1 or more, /],
            [{ limit: 2.5 }, /^`limit` is 2\.5: /],
            [{ limit: '4' }, /^`limit` is "4": /],
            [{ depth: -1 }, /^`depth` is -1: pass a whole number, 0 or more, or leave it out for every level$/],
            [{ depth: 1.5 }, /^`depth` is 1\.5: /],
            [{ depth: null }, /^`depth` is null: /]
        ] as const) {
            const r = await scene('director_tree', args);
            assert.equal(r.isError, true, JSON.stringify(args));
            assert.match(FENCE.exec(out(r))![2], said);
        }

        // the least of each is taken
        assert.deepEqual((await tree({ depth: 0, limit: 1 })).head, { root: '/', entities: 1, listed: 1 });
        assert.deepEqual((await tree({ limit: 1 })).head, { root: '/', entities: 9, listed: 1, left: 8 });
    });

    test('a screenshot through a camera the app has off says so, and an entity with no camera is refused', async () => {
        writeFileSync(
            join(root, 'cams.html'),
            `<!doctype html><script src="/playcanvas.js"></script><canvas id="c"></canvas><script>
                const app = new pc.Application(document.getElementById('c'));
                const add = (name, parent) => {
                    const e = new pc.Entity(name);
                    parent.addChild(e);
                    return e;
                };
                add('Camera', app.root).addComponent('camera');
                add('SideCam', add('Rig', app.root)).addComponent('camera', { enabled: false });
                add('GoneCam', add('Off', app.root)).addComponent('camera');
                app.root.findByName('Off').enabled = false;
                window.app = app;
                app.start();
            </script>`
        );
        const pub = out(await m.call('Director', { url: `http://localhost:${port}/cams.html`, root, title: 'Cams' }));
        const at = pub.match(/(http:\/\/localhost:\d+\/stage\/[0-9a-f-]{36})/)![1];
        const shot = async (camera: string) => {
            const r = await scene('playcanvas_screenshot', { maxSize: 128, camera }, at);
            assert.ok(
                r.content.some((c: any) => c.type === 'image'),
                out(r)
            );
            return data(r);
        };
        const OFF =
            /The camera `view\.camera` names is disabled in the app \((its camera component|its entity) is off\), so the app draws nothing through it: the image is what it would show\./;
        const side = await shot('/Rig/SideCam');
        assert.equal(side.view.camera, '/Rig/SideCam');
        assert.equal(OFF.exec(side.note)?.[1], 'its camera component');
        assert.equal(OFF.exec((await shot('/Off/GoneCam')).note)?.[1], 'its entity');
        assert.doesNotMatch((await shot('/Camera')).note, /disabled/);

        const none = await scene('playcanvas_screenshot', { camera: '/Rig' }, at);
        assert.equal(none.isError, true);
        assert.match(
            FENCE.exec(out(none))![2],
            /^The entity at "\/Rig" has no camera component: `camera` takes the path of one that has \(playcanvas_list with kind "cameras" lists them\)$/
        );
        assert.doesNotMatch(lead(none), /Rig/);
    });

    test('a result says how many pending edits the page has applied, as the daemon counts them', async () => {
        const db = (verb: string, args: unknown) =>
            http(m.port, 'POST', `/_agent/s/${id}/db`, {
                body: { verb, args },
                headers: { authorization: `Bearer ${m.daemon().token}` }
            });
        const edit = (doc_id: string) =>
            db('set', {
                collection: 'edits',
                doc_id,
                data: { path: '/Desk/Box', pos: [1, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1] }
            });
        const said = async () => lead(await scene('playcanvas_find_entities', { name: 'Box' }));
        assert.doesNotMatch(await said(), /pending edits/);
        await edit('e-a');
        assert.match(
            await said(),
            /; 1 of the person's pending edits is applied on this page, so transforms may differ from the source \(list them with DirectorData, collection "edits"\)/
        );
        await edit('e-b');
        assert.match(await said(), /; 2 of the person's pending edits are applied on this page, so transforms may/);
        for (const doc_id of ['e-a', 'e-b']) {
            await db('delete', { collection: 'edits', doc_id });
        }
        assert.doesNotMatch(await said(), /pending edits/);
    });

    test('an app that threw answers in seconds, and says how many uncaught errors there are to read', async () => {
        const page = (body: string) =>
            `<!doctype html><script src="/playcanvas.js"></script><canvas id="c"></canvas><script>${body}</script>`;

        // one that threw before it made an app, and one that made it and never started it
        writeFileSync(
            join(root, 'early.html'),
            page("Promise.reject(new Error('SECRET too')); throw new Error('SECRET early');")
        );
        writeFileSync(
            join(root, 'stopped.html'),
            page(`const app = new pc.Application(document.getElementById('c'));
                const cam = new pc.Entity('Camera');
                cam.addComponent('camera');
                app.root.addChild(cam);
                window.app = app;
                app.start();
                app.on('update', () => {
                    app.off('update');
                    app.tick = () => {};
                    throw new Error('SECRET stopped');
                });`)
        );
        for (const [name, said] of [
            ['early', /; 2 uncaught errors on this page since it loaded: run DirectorCheck verify to read them:\n/],
            ['stopped', /; 1 uncaught error on this page since it loaded: run DirectorCheck verify to read it:\n/]
        ] as const) {
            const pub = out(
                await m.call('Director', { url: `http://localhost:${port}/${name}.html`, root, title: name })
            );
            const at = pub.match(/(http:\/\/localhost:\d+\/stage\/[0-9a-f-]{36})/)![1];
            assert.notEqual(at, url);
            const began = Date.now();
            const r = await scene('playcanvas_screenshot', { maxSize: 128 }, at);
            assert.ok(Date.now() - began < 12000, `${name}: ${Date.now() - began} ms`);
            assert.equal(r.isError, true, out(r));
            assert.match(lead(r), said, `${name}: ${out(r)}`);
            assert.doesNotMatch(lead(r), /SECRET/);
            assert.match(out(await m.call('DirectorCheck', { action: 'verify', url: at })), /SECRET/);
        }
    });

    test('a look taken before the page loaded an edited file again says so, and an unrelated file never does', async () => {
        const said = async () => lead(await scene('playcanvas_find_entities', { name: 'Box' }));
        const src = readFileSync(join(root, 'scene.mjs'), 'utf8');
        for (let i = 0; i < 3; i++) {
            writeFileSync(join(root, 'NOTES.md'), `note ${i}`);
            await new Promise((r) => setTimeout(r, 150));
            assert.doesNotMatch(await said(), /has changed/);
        }

        // a module the page loaded: flagged until the reload the change causes has asked for it again
        let n = 0;
        await until(async () => {
            writeFileSync(join(root, 'scene.mjs'), `${src}\n// ${n++}\n`);
            return /a file this page loaded has changed and it has not loaded it again yet, so this may predate your last edit: call again/.test(
                await said()
            );
        }, 15000);
        await until(async () => !/has changed/.test(await said()), 15000);
    });

    test('with a viewer open, its page answers, and ids of an earlier load are refused after a reload', async () => {
        const viewer = await b.open(url, { width: 1100, height: 760 });
        const f = await viewer.frame(`http://${id}.localhost:${m.port}`);
        await f.until('document.querySelector("canvas")?.dataset.directorTools === ""');
        await f.evaluate("app.root.findByPath('Ball').name = 'OnlyInTheViewer'");
        const found = await scene('playcanvas_find_entities', { name: 'OnlyInTheViewer' });
        assert.match(out(found), /the open viewer/);
        const { entities } = data(found);
        assert.equal(entities.length, 1);

        // no panel of the inspector shows for the agent's calls, and the app keeps playing
        assert.equal(await f.evaluate("globalThis[Symbol.for('playcanvas.director')].tools.inspector()"), null);
        assert.equal(await f.evaluate("globalThis[Symbol.for('playcanvas.director')].tools.paused()"), false);

        // paused with a selection, the grid, gizmo and outline are drawn, and still none of them is listed
        const tools = "globalThis[Symbol.for('playcanvas.director')].tools";
        await f.evaluate(`${tools}.pause(); ${tools}.select([app.root.findByPath('Desk/Box')])`);
        await new Promise((r) => setTimeout(r, 500));
        await alone();
        await f.evaluate(`${tools}.select([]); ${tools}.resume()`);

        const verify = async () => out(await m.call('DirectorCheck', { action: 'verify', url }));
        await f.evaluate("console.error('only in the first load')");
        await until(async () => /only in the first load/.test(await verify()));

        await f.evaluate('window.before = true');
        await f.evaluate('location.reload()');
        const g = await viewer.frame(`http://${id}.localhost:${m.port}`);
        await g.until('!window.before && document.querySelector("canvas")?.dataset.directorTools === ""');
        const stale = await scene('playcanvas_get', { id: entities[0].$id });
        assert.equal(stale.isError, true, out(stale));
        assert.match(out(stale), /An id lasts one page load/);
        assert.equal(data(await scene('playcanvas_app_summary')).note, undefined, 'a viewer’s frame stats are real');

        // the reload started the diagnostics over
        await until(async () => /Director tools ready/.test(await verify()));
        assert.doesNotMatch(await verify(), /only in the first load/);

        // long after the page's first entries, a fresh error still reaches verify
        await g.evaluate("for (let i = 0; i < 450; i++) console.log('chatter ' + i)");
        await g.evaluate("console.error('a fresh error')");
        await until(async () => /a fresh error/.test(await verify()));

        // a viewer nobody is looking at renders no frames: the call goes to headless Chrome instead
        await g.evaluate("Object.defineProperty(document, 'hidden', { get: () => true })");
        const unseen = await scene('playcanvas_find_entities', { name: 'Ball' });
        assert.match(out(unseen), /headless Chrome/);
        assert.equal(data(unseen).entities.length, 1);
        await viewer.close();
    });
});
