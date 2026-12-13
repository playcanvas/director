// the local stand-in for claude.ai: serves the viewer shell, each stage on its own
// <uuid>.localhost origin, and the agent api the mcp server calls. single writer of state.
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, dirname, extname, isAbsolute, join, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';

import {
    ANCHOR_ALSO_MAX,
    ANON_SESSION,
    API_VERSION,
    ASSET_ID_RE,
    CAPABILITIES,
    CLEARED_DOC_MAX_CHARS,
    COMMENT_ATTACHMENTS_MAX,
    DB_QUERY_MAX,
    DIR_MODE,
    EDITS,
    FILE_TYPES,
    FOLDER_LINK_MS,
    FRAME_CSP,
    HOME,
    HOST,
    MAX_PAGE_BYTES,
    PERMISSIONS_POLICY,
    PORT,
    PRESENCE_MS,
    PRESENCE_TTL_MS,
    REGION_INSIDE_MAX,
    SCENE_ARGS_BYTES,
    SCENE_IMAGE_CHARS,
    SCENE_RESULT_CHARS,
    SCENE_TOOLS,
    UUID_RE,
    VER_RE
} from './constants.ts';
import * as db from './db.ts';
import { NAV_DESTS, applyText, checkLive, createLive, inspectorFile, liveCsp, pageOf, rewriteImports } from './live.ts';
import type { Live } from './live.ts';
import { stageTabs } from './preview.ts';
import * as S from './store.ts';
import { findTitle, injectRuntime, wrapHtml } from './wrap.ts';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const LIVE_WEB = join(WEB, 'live');
const LIVE_FILE_RE = /^\/_frame\/live\/([a-z-]+\.m?js)$/;
const MAX_BODY = 128 * 1024 * 1024;
// the viewer's inspector frame beside a live app: a blank page on the app's origin that its inspector panel moves into
const INSPECTOR_PAGE =
    '<!doctype html><html style="height:100%"><title>Inspector</title><body style="margin:0;height:100%;background:#182022;overflow:hidden"></body></html>';

// how often open live stages are checked for their dev server coming and going
const LIVE_POLL_MS = 2000;

// how long the folder a port's server runs from is trusted, as the gallery asks again
const PORT_CWD_MS = 3000;

// a scene call waits this long for a viewer that shows the stage to take it before our own headless tab does, and
// this long in all; the tab closes once no call has used it for the idle time. one whose page went away before
// answering waits the reload time for that page's next load first, and so does one made while an open viewer has no
// page of the stage, as when it reloads
const SCENE_GRACE_MS = 1000;
const SCENE_RELOAD_MS = 5000;
const SCENE_TIMEOUT_MS = 45000;
const SCENE_IDLE_MS = 90000;

// chrome's profile for those tabs: one folder, emptied at each start, so a daemon killed mid-use leaves none behind
const SCENE_PROFILE = join(HOME, 'chrome');
const SCENE_ERROR_CHARS = 2000;

// the clis a session runs under, as another session is told of it
const HOST_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex' };
const LABEL_DIR_MAX = 40;
const PNG_RE = /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/;

type Req = IncomingMessage & { body?: Buffer };
type Sse = { res: ServerResponse; id: string };

// a scene call and what a page answered it with: the tool's json, cut to size, and its image. `loaded` is when the
// page that answered loaded, `stale` that a file it was served changed (at `changed`) and it does not show that
// yet, and `left` how many lines of a result that is a list did not fit
type Seen = {
    by?: string;
    loaded?: string;
    stale?: boolean;
    changed?: string;
    paused?: true;
    text?: string;
    chars?: number;
    left?: number;
    image?: string;
    error?: string;
};

// `by` and `load` are the page holding the call now; `taken` once any page was handed it, so may answer it
type Call = {
    stage: string;
    tool: string;
    args: unknown;
    own: boolean;
    by?: string;
    load?: number;
    taken?: boolean;
    offer: (ms: number) => void;
    done: (r: Seen) => void;
};

export const startDaemon = (opts: { port?: number; token?: string } = {}) => {
    // a folder an older version made is world-readable
    mkdirSync(HOME, { recursive: true, mode: DIR_MODE });
    chmodSync(HOME, DIR_MODE);
    const token = opts.token ?? randomBytes(24).toString('hex');
    const shellSse = new Set<Sse>();
    const frameSse = new Set<Sse>();
    let port = opts.port ?? PORT;

    const shellOrigin = () => `http://localhost:${port}`;
    const frameOrigin = (id: string) => `http://${id}.localhost:${port}`;
    const urlOf = (id: string) => `${shellOrigin()}/stage/${id}`;

    const emit = (set: Set<Sse>, id: string, event: string, data: unknown) => {
        for (const c of set) {
            if (c.id === id || c.id === '*') {
                c.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
            }
        }
    };

    // sessions by host pid: the stages each published or read, its working directory, which cli it is, when its mcp
    // server and its comment monitor last checked in
    type Host = { ids: string[]; at: number; watch?: number; cwd?: string; kind?: string };
    const hosts = new Map<number, Host>();
    const shown = new Map<string, string>();
    const fresh = (t?: number) => !!t && Date.now() - t < PRESENCE_TTL_MS;

    // whether a session is there: one that stopped checking in no longer works on the threads it read
    const here = (session: string) => {
        const x = hosts.get(Number(session));
        return !!x && (fresh(x.at) || fresh(x.watch));
    };

    // how another session is told of one: its cli, its host pid and its project folder's name, never a path
    const labelOf = (session: string) => {
        const x = hosts.get(Number(session));
        const dir =
            x?.cwd &&
            basename(x.cwd)
                .replace(/[\p{Cc}\p{Cf}\p{Z}]+/gu, ' ')
                .slice(0, LABEL_DIR_MAX);
        return `${HOST_NAMES[x?.kind ?? ''] ?? 'agent'} session ${session}${dir ? ` in ${JSON.stringify(dir)}` : ''}`;
    };
    const real = (p: string) => S.attempt(() => realpathSync(p))[1] ?? p;
    const cwdOf = (v: unknown) => (typeof v === 'string' && isAbsolute(v) ? real(v) : undefined);

    // the key of a session's record of what it was told: its host pid, or one shared by callers that name none
    const sessionOf = (host: unknown) => {
        const k = Number(host);
        return Number.isInteger(k) && k > 1 ? String(k) : ANON_SESSION;
    };

    // a session is linked to the stages it published or read, and to every live stage whose project is its working
    // directory or sits under it
    const linked = (x: Host, a: Pick<S.Meta, 'id' | 'live'>) =>
        x.ids.includes(a.id) ||
        (!!x.cwd && !!a.live && `${real(a.live.root)}${sep}`.startsWith(x.cwd.endsWith(sep) ? x.cwd : x.cwd + sep));
    const presence = (id: string) => {
        const a = S.exists(id) ? S.meta(id) : { id };
        let s = 'none';
        for (const x of hosts.values()) {
            if (fresh(x.at) && linked(x, a)) {
                if (fresh(x.watch)) {
                    return 'watching';
                }
                s = 'open';
            }
        }
        return s;
    };

    // tells open viewers when a stage's presence changes, including sessions that went quiet
    const sweep = () => {
        for (const [k, x] of hosts) {
            if (!fresh(x.at) && !fresh(x.watch)) {
                hosts.delete(k);
                S.release(String(k));

                // the threads it was working on show as queued again
                for (const id of x.ids) {
                    emit(shellSse, id, 'comments', {});
                }
            }
        }

        // a session is gone once it stopped checking in and its process exited
        S.forget((k) => k === ANON_SESSION || hosts.has(Number(k)) || !S.attempt(() => process.kill(Number(k), 0))[0]);
        for (const id of new Set([
            ...shown.keys(),
            ...[...shellSse].map((c) => c.id),
            ...[...hosts.values()].flatMap((x) => x.ids)
        ])) {
            const s = presence(id);
            if ((shown.get(id) ?? 'none') === s) {
                continue;
            }
            if (s === 'none') {
                shown.delete(id);
            } else {
                shown.set(id, s);
            }
            emit(shellSse, id, 'presence', { state: s });
        }
    };
    const sweeper = setInterval(sweep, PRESENCE_MS);
    sweeper.unref();

    const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
        const buf = Buffer.isBuffer(body)
            ? body
            : typeof body === 'string'
              ? Buffer.from(body)
              : Buffer.from(JSON.stringify(body));
        res.writeHead(status, {
            'content-type':
                typeof body === 'object' && !Buffer.isBuffer(body) ? 'application/json' : 'text/plain; charset=utf-8',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
            ...headers
        });
        res.end(buf);
    };
    const json = (res: ServerResponse, body: unknown, status = 200) => send(res, status, body);
    const notFound = (res: ServerResponse) => send(res, 404, 'not found');

    const readBody = (req: Req) =>
        new Promise<Buffer>((ok, bad) => {
            const chunks: Buffer[] = [];
            let n = 0;
            req.on('data', (c: Buffer) => {
                n += c.length;
                if (n > MAX_BODY) {
                    bad(Object.assign(new Error('body too large'), { status: 413 }));
                    req.destroy();
                } else {
                    chunks.push(c);
                }
            });
            req.on('end', () => ok(Buffer.concat(chunks)));
            req.on('error', bad);
        });
    const body = async (req: Req) => {
        const b = await readBody(req);
        if (!b.length) {
            return {};
        }
        const [e, v] = S.attempt(() => JSON.parse(b.toString('utf8')));
        return e ? S.refuse(400, 'the body is not JSON') : v;
    };

    const sse = (req: Req, res: ServerResponse, set: Set<Sse>, id: string) => {
        res.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-store',
            connection: 'keep-alive'
        });
        res.write(': ok\n\n');
        const c = { res, id };
        set.add(c);

        // a page of the stage came, or came back: a call that waited for it gives it the usual time to take it
        for (const x of calls.values()) {
            if (set === frameSse && x.stage === id && !x.by && !x.own) {
                x.offer(SCENE_GRACE_MS);
            }
        }
        const ping = setInterval(() => res.write(': ping\n\n'), 25000);

        // an open frame of a live stage watches the project for changes
        const root = set === frameSse && S.exists(id) ? S.meta(id).live?.root : undefined;
        const release = root && live.watchRoot(id, root);
        req.on('close', () => {
            clearInterval(ping);
            set.delete(c);
            if (release) {
                release();
            }

            // a page of the stage went away: a scene call it took and never answered is offered again
            for (const x of calls.values()) {
                if (set === frameSse && x.stage === id && x.by) {
                    x.by = undefined;
                    x.offer(SCENE_RELOAD_MS);
                }
            }
        });
    };

    const serveFile = (res: ServerResponse, file: string, type?: string, headers: Record<string, string> = {}) => {
        if (!existsSync(file) || !statSync(file).isFile()) {
            return notFound(res);
        }
        res.writeHead(200, {
            'content-type': type ?? FILE_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            ...headers
        });
        createReadStream(file).pipe(res);
    };

    // only the viewer shell may frame a page; opening it in its own tab still works
    const frameHeaders = (csp = FRAME_CSP) => ({
        'content-security-policy': `${csp}; frame-ancestors ${shellOrigin()}`,
        'permissions-policy': PERMISSIONS_POLICY,
        'referrer-policy': 'no-referrer'
    });

    // a live stage's frame: both views and its diagnostics hear of its dev server coming and going
    const note = (id: string, kind: string, level: string, text: string) =>
        S.exists(id) && S.addDiag(id, S.meta(id).ver, [{ ts: new Date().toISOString(), kind, level, text }], true);
    const STATE_TEXT = {
        waiting: (u: string) => `the dev server at ${u} is not answering yet; this view attaches when it starts`,
        attached: (u: string) => `attached to the dev server at ${u}`,
        unreachable: (u: string) => `the dev server at ${u} is not answering any more (it was attached)`
    };
    const live = createLive({
        headers: (l) => frameHeaders(liveCsp(l.allow)),
        onState: (id, state, l) => {
            emit(shellSse, id, 'live', { state });
            emit(frameSse, id, 'live', { state });
            note(id, 'live', state === 'attached' ? 'info' : 'warn', STATE_TEXT[state](l.url));
        },
        onError: (id, text) => note(id, 'proxy', 'error', text),
        onReload: (id) => emit(frameSse, id, 'reload', {})
    });
    const poller = setInterval(() => {
        // the gallery watches every live stage's server, a viewer its own
        const ids = new Set([...shellSse, ...frameSse].map((c) => c.id));
        for (const id of ids.has('*') ? S.list().map((a) => a.id) : ids) {
            const l = S.exists(id) ? S.meta(id).live : undefined;
            if (l) {
                live.probe(id, l);
            }
        }
    }, LIVE_POLL_MS);
    poller.unref();

    // scene calls: the agent runs a tool of the inspector in a page of a live stage. every page of the stage is woken,
    // one takes the call and posts back what the tool returned; `own` calls are for our headless tab, which a call
    // becomes when no viewer showing the stage took it
    const calls = new Map<string, Call>();

    // the newest page load that asked for calls, per stage and kind of page (a viewer's, our own tab's)
    const loads = new Map<string, number>();
    const tabs = stageTabs(SCENE_IDLE_MS, SCENE_PROFILE);

    // how many uncaught errors the stage's pages reported since one last loaded
    const uncaught = (id: string) =>
        (S.diag(id, S.meta(id).ver)?.entries ?? []).filter((e) =>
            ['error', 'rejection'].includes((e as { kind?: string } | null)?.kind ?? '')
        ).length;
    const scene = (id: string, l: Live, tool: string, args: unknown) =>
        new Promise<Seen>((ok) => {
            const key = randomBytes(12).toString('hex');
            let grace: NodeJS.Timeout | undefined;
            const wake = () => emit(frameSse, id, 'scene', {});
            const c: Call = {
                stage: id,
                tool,
                args,
                own: false,

                // every page is woken; our own tab takes the call when no viewer did within `ms`
                offer: (ms) => {
                    clearTimeout(grace);
                    grace = setTimeout(() => {
                        if (c.by) {
                            return;
                        }
                        c.own = true;
                        tabs.open(id, `${frameOrigin(id)}${pageOf(l.url)}`).then(wake, (e: Error) =>
                            c.done({ error: e.message })
                        );
                    }, ms);
                    wake();
                },
                done: (r) => {
                    clearTimeout(grace);
                    clearTimeout(limit);
                    calls.delete(key);
                    ok(r);
                }
            };
            calls.set(key, c);
            const limit = setTimeout(() => {
                // a tab that left the stage or died is not asked again
                if (c.own) {
                    void tabs.drop(id);
                }
                c.done({
                    error: `no page of the stage answered within ${SCENE_TIMEOUT_MS / 1000}s: the app may still be loading, or its page is busy`
                });
            }, SCENE_TIMEOUT_MS);
            const open = (set: Set<Sse>) => [...set].filter((x) => x.id === id).length;

            // a viewer open on the stage with no page of it is loading one, as it does after a reload
            c.offer(
                open(frameSse) - (tabs.has(id) ? 1 : 0) > 0 ? SCENE_GRACE_MS : open(shellSse) ? SCENE_RELOAD_MS : 0
            );
        });

    // what a page hands back is the app's own output: bounded here, and fenced as data where the model reads it
    const seen = (b: Record<string, unknown>, by?: string): Seen => {
        if (typeof b.error === 'string') {
            return { by, error: b.error.slice(0, SCENE_ERROR_CHARS) };
        }
        const { image } = b;
        if (
            image !== undefined &&
            !(typeof image === 'string' && image.length <= SCENE_IMAGE_CHARS && PNG_RE.test(image))
        ) {
            return {
                by,
                error: `the page answered with an image that is not a PNG of at most ${SCENE_IMAGE_CHARS} base64 characters`
            };
        }

        // a result that is a list (director_tree's entities) goes a line an item, and is cut where a line ends
        const rows = Array.isArray(b.result) ? b.result.map((x) => JSON.stringify(x ?? null)) : undefined;
        let fit = 0;
        for (let n = 0; rows && fit < rows.length && (n += rows[fit].length + 1) <= SCENE_RESULT_CHARS + 1; fit++);
        const text = rows ? rows.slice(0, fit).join('\n') : JSON.stringify(b.result ?? null);

        // only the flag crosses: what it means is worded here, as no text of the page's goes outside the fence
        return {
            by,
            ...(b.paused === true && { paused: true as const }),
            text: text.slice(0, SCENE_RESULT_CHARS),
            ...(text.length > SCENE_RESULT_CHARS && { chars: text.length }),
            ...(rows && fit < rows.length && { left: rows.length - fit }),
            ...(image && { image })
        };
    };

    const tokenOk = (req: Req) => {
        const h = req.headers.authorization ?? '';
        const a = Buffer.from(h.replace(/^Bearer /, ''));
        const b = Buffer.from(token);
        return a.length === b.length && timingSafeEqual(a, b);
    };

    // db verbs shared by the agent api and the page's `db` capability
    const dbCall = (id: string, verb: string, a: db.Write & { query?: db.Query; writes?: db.Write[] }) => {
        switch (verb) {
            case 'whoami':
                return { user: S.me() };
            case 'get': {
                const d = db.get(id, a.collection, a.doc_id);
                return { docs: d ? [d] : [] };
            }
            case 'list':
            case 'query':
                return db.query(id, a.collection, a.query ?? {});
            case 'batch': {
                const writes = a.writes ?? [];
                const r = db.batch(id, writes);
                if (!('error' in r)) {
                    emit(frameSse, id, 'db', { paths: db.changed(writes) });
                }
                return r;
            }
            case 'set':
            case 'update':
            case 'delete':
            case 'str_replace': {
                const w = { ...a, op: verb };
                const r = db.write(id, w);
                if (!('error' in r)) {
                    emit(frameSse, id, 'db', { paths: db.changed(w) });
                }
                return r;
            }
        }
        return { error: { code: 'invalid_argument', message: `unknown verb ${verb}` } };
    };

    // `save` echoes a page's own save id back to it, so the page and its viewer keep running instead of reloading
    const doPublish = (p: S.PublishInput & { baseVersion?: string; force?: boolean; save?: string }) => {
        const prev = p.id ? S.meta(p.id) : undefined;
        if (prev && !!prev.live !== !!p.live) {
            return {
                status: 400,
                body: {
                    error: prev.live
                        ? 'a live stage shows its dev server and has no page to save'
                        : 'this stage is a published page, not a live app'
                }
            };
        }
        if (prev && !p.live && p.baseVersion && p.baseVersion !== prev.ver && !p.force) {
            const live = prev.versions.at(-1)!;
            return { status: 409, body: { error: 'conflict', live: { ver: live.ver, seq: live.seq, by: live.by } } };
        }
        const same =
            prev &&
            (p.live
                ? JSON.stringify(prev.live) === JSON.stringify(p.live)
                : S.page(prev.id) === p.html && !p.files && p.capabilities === undefined) &&
            p.label === undefined &&
            (p.title ?? prev.title) === prev.title &&
            (p.description ?? prev.description) === prev.description &&
            (p.icon ?? prev.icon) === prev.icon;
        if (same) {
            return {
                status: 200,
                body: { id: prev.id, ver: prev.ver, seq: prev.seq, unchanged: true, url: urlOf(prev.id), meta: prev }
            };
        }
        const r = S.publish(p);
        emit(shellSse, r.meta.id, 'version', { ver: r.meta.ver, seq: r.meta.seq, by: p.by ?? 'agent', save: p.save });
        emit(frameSse, r.meta.id, 'version', { ver: r.meta.ver, save: p.save });
        return {
            status: 200,
            body: {
                id: r.meta.id,
                ver: r.meta.ver,
                seq: r.meta.seq,
                created: !prev,
                url: urlOf(r.meta.id),
                frame: `${frameOrigin(r.meta.id)}${p.live ? pageOf(p.live.url) : `/v/${r.meta.ver}/`}`,
                written: r.written,
                removed: r.removed,
                carried: r.carried,
                meta: r.meta
            }
        };
    };

    const decodeFiles = (files?: Record<string, { b64: string; contentType: string } | null>) =>
        files &&
        Object.fromEntries(
            Object.entries(files).map(([k, v]) => [
                k,
                v && { data: Buffer.from(v.b64, 'base64'), contentType: v.contentType }
            ])
        );

    // /_agent/*: the mcp server and hooks, bearer token only
    const agent = async (req: Req, res: ServerResponse, parts: string[], q: URLSearchParams) => {
        if (parts[1] === 'health') {
            return json(res, { ok: true, pid: process.pid, port });
        }
        if (!tokenOk(req)) {
            return send(res, 401, 'unauthorized');
        }
        const m = req.method;
        if (parts[1] === 'publish' && m === 'POST') {
            const b = await body(req);
            if (b.id && !S.exists(b.id)) {
                return json(res, { error: 'not_found' }, 404);
            }
            if (b.live === undefined) {
                const r = doPublish({ ...b, live: undefined, files: decodeFiles(b.files) });
                return json(res, r.body, r.status);
            }

            // a live publish names the dev server; the same project page (root, path and query) is the same stage
            const l = checkLive(b.live, port);
            if (typeof l === 'string') {
                return json(res, { error: 'invalid_argument', message: l }, 400);
            }
            const id =
                b.id ?? S.list().find((x) => x.live?.root === l.root && pageOf(x.live.url) === pageOf(l.url))?.id;
            const r = doPublish({
                id,
                title: b.title,
                description: b.description,
                icon: b.icon,
                label: b.label,
                html: '',
                live: l
            });
            if (r.status !== 200) {
                return json(res, r.body, r.status);
            }
            const done = r.body as { id: string; unchanged?: boolean };
            if (!done.unchanged) {
                live.forget(done.id);
                void tabs.drop(done.id);
            }
            return json(res, { ...done, reachable: await live.probe(done.id, l) });
        }
        if (parts[1] === 'stages' && m === 'GET') {
            return json(
                res,
                S.list().map((a) => ({ ...summary(a), url: urlOf(a.id) }))
            );
        }
        if (parts[1] === 'presence' && m === 'POST') {
            const b = await body(req);
            const k = Number(b.host);
            if (!Number.isInteger(k) || k <= 1) {
                return send(res, 400, 'host required');
            }
            const ids = (Array.isArray(b.stages) ? b.stages : []).filter(
                (x: unknown) => typeof x === 'string' && UUID_RE.test(x)
            );
            const cwd = cwdOf(b.cwd);

            // merged, so a reloaded mcp server (same host, empty memory) keeps its session's links
            const prev = hosts.get(k);
            hosts.set(k, {
                ...prev,
                ...(cwd && { cwd }),
                ...(typeof b.kind === 'string' && Object.hasOwn(HOST_NAMES, b.kind) && { kind: b.kind }),
                ids: [...new Set([...(prev?.ids ?? []), ...ids])],
                at: Date.now()
            });
            sweep();
            return json(res, { ok: true });
        }
        if (parts[1] === 'pending' && m === 'POST') {
            const b = await body(req);
            const k = Number(b.host);
            const cwd = cwdOf(b.cwd);

            // the monitor's poll is its heartbeat; the prompt hook's is not. either may name the working directory,
            // which codex's mcp server cannot
            if (k > 1 && (b.watch || cwd)) {
                hosts.set(k, {
                    ids: [],
                    at: 0,
                    ...hosts.get(k),
                    ...(b.watch && { watch: Date.now() }),
                    ...(cwd && { cwd })
                });
                sweep();
            }

            // a known session hears only of its own stages; an unknown caller (no mcp check-in) of all. one that is
            // its own by its folder alone, as each older stage of the project is, says nothing once no viewer shows
            // it and no request on it is recent
            const x = hosts.get(k);
            const who = sessionOf(b.host);
            const current = (id: string) =>
                [...shellSse].some((c) => c.id === id) ||
                S.threads(id).some((t) =>
                    t.comments.some((c) => Date.now() - Date.parse(c.to_agent_at ?? '') < FOLDER_LINK_MS)
                );
            const p = S.pending(
                who,
                x && fresh(x.at) ? (a) => linked(x, a) && (x.ids.includes(a.id) || current(a.id)) : undefined,
                here
            );

            // `hold` keeps a notice pending until its session confirms it got through (comments/delivered below)
            for (const a of b.hold ? [] : p) {
                if (S.delivered(who, a.id, a.comments, a.withdrawn)) {
                    emit(shellSse, a.id, 'comments', {});
                }
            }
            return json(
                res,
                p.map((a) => ({ ...a, url: urlOf(a.id) }))
            );
        }
        if (parts[1] !== 's' || !S.exists(parts[2])) {
            return json(res, { error: 'not_found' }, 404);
        }
        const id = parts[2];
        const sub = parts[3];
        if (!sub && m === 'GET') {
            const meta = S.meta(id);
            const ver = q.get('ver') ?? meta.ver;
            if (!meta.versions.some((v) => v.ver === ver)) {
                return json(res, { error: 'no such version' }, 404);
            }
            if (meta.live) {
                await live.probe(id, meta.live);
                return json(res, {
                    meta,
                    html: '',
                    url: urlOf(id),
                    frame: `${frameOrigin(id)}${pageOf(meta.live.url)}`,
                    state: live.state(id)
                });
            }
            return json(res, { meta, html: S.page(id, ver), url: urlOf(id), frame: `${frameOrigin(id)}/v/${ver}/` });
        }
        if (!sub && m === 'DELETE') {
            S.remove(id);
            live.forget(id);
            void tabs.drop(id);
            loads.delete(`${id} viewer`);
            loads.delete(`${id} headless`);
            emit(shellSse, id, 'deleted', {});
            emit(frameSse, id, 'deleted', {});
            return json(res, { deleted: true });
        }
        if (sub === 'file' && m === 'GET') {
            const meta = S.meta(id);
            const ver = q.get('ver') ?? meta.ver;
            const path = q.get('path') ?? '';
            const entry = meta.versions.find((v) => v.ver === ver)?.files.find((f) => f.path === path);
            if (!entry) {
                return json(res, { error: 'not_found' }, 404);
            }
            const data = readFileSync(join(S.versionDir(id, ver), path));
            return json(res, { ...entry, b64: data.toString('base64') });
        }
        if (sub === 'assets') {
            const aid = parts[4];
            if (!aid && m === 'GET') {
                return json(res, S.assets(id));
            }
            if (!aid && m === 'POST') {
                const b = await body(req);
                return json(res, S.addAsset(id, b.name, b.contentType, Buffer.from(b.b64, 'base64')));
            }
            if (aid && ASSET_ID_RE.test(aid)) {
                const a = S.assets(id).find((x) => x.id === aid);
                if (m === 'GET') {
                    return a
                        ? json(res, { ...a, b64: readFileSync(S.assetPath(id, aid)).toString('base64') })
                        : json(res, { error: 'not_found' }, 404);
                }
                if (m === 'DELETE') {
                    return json(res, { deleted: S.deleteAsset(id, aid) });
                }
            }
        }
        if (sub === 'comments') {
            if (!parts[4] && m === 'GET') {
                // each thread with the session working on it, while one is
                return json(res, {
                    threads: S.threads(id).map((t) => {
                        const session = S.owner(t, here);
                        return session ? { ...t, owner: { session, label: labelOf(session) } } : t;
                    })
                });
            }
            const tid = parts[4];

            // a session's notice got through to it (delivered), or the agent was shown these comments (seen)
            if ((tid === 'delivered' || tid === 'seen') && m === 'POST') {
                const b = await body(req);
                const comments = b.comments && typeof b.comments === 'object' ? b.comments : {};
                const who = sessionOf(b.host);
                const read = tid === 'seen';

                // a session that reads is there, whenever its mcp server last checked in
                if (read && who !== ANON_SESSION) {
                    const prev = hosts.get(Number(who));
                    hosts.set(Number(who), { ...prev, ids: [...new Set([...(prev?.ids ?? []), id])], at: Date.now() });
                }
                const first = S.delivered(who, id, comments, Array.isArray(b.withdrawn) ? b.withdrawn : [], !read);
                const took = read && S.markSeen(id, comments, who === ANON_SESSION ? undefined : who, here);
                if (first || took) {
                    emit(shellSse, id, 'comments', {});
                }
                return json(res, { ok: true });
            }
            if (parts[5] === 'image' && m === 'GET') {
                const img = S.threadImage(id, tid, Number(parts[6] ?? 0) || 0);
                return img
                    ? json(res, { type: img.type, b64: readFileSync(img.file).toString('base64') })
                    : json(res, { error: 'not_found' }, 404);
            }
            if (parts[5] === 'attachment' && m === 'GET') {
                const img = S.commentAttachment(id, tid, parts[6], Number(parts[7]) || 0);
                return img
                    ? json(res, { type: img.type, b64: readFileSync(img.file).toString('base64') })
                    : json(res, { error: 'not_found' }, 404);
            }
            if (parts[5] === 'reply' && m === 'POST') {
                const b = await body(req);
                const r = S.addComment(id, tid, 'agent', b.text);
                if (!r) {
                    return json(res, { error: 'not_found' }, 404);
                }
                emit(shellSse, id, 'comments', {});
                return json(res, { thread_id: tid, comment_id: r.comment.id });
            }
            if (parts[5] === 'resolve' && m === 'POST') {
                // an Apply thread closed over edits that are still pending says how many
                const apply = S.threads(id).find((x) => x.id === tid)?.kind === 'apply';
                const left = apply ? db.query(id, EDITS, { limit: 1000 }).docs.length : 0;
                const t = S.resolveThread(id, tid, true, 'agent', left);
                if (!t) {
                    return json(res, { error: 'not_found' }, 404);
                }
                emit(shellSse, id, 'comments', {});
                return json(res, { thread_id: tid, resolved: true, ...(left && { edits_left: left }) });
            }

            // a session takes over the request another is working on, as its user asked
            if (parts[5] === 'take' && m === 'POST') {
                const who = sessionOf((await body(req)).host);
                const took = S.take(id, tid, who === ANON_SESSION ? undefined : who);
                if (took) {
                    emit(shellSse, id, 'comments', {});
                }
                return json(res, { thread_id: tid, taken: took });
            }
        }
        if (sub === 'db' && m === 'POST') {
            const b = await body(req);

            // pending edits are the person's: their viewer says when the agent deleted some
            const writes: db.Write[] = b.verb === 'batch' ? (b.args?.writes ?? []) : [{ ...b.args, op: b.verb }];
            const gone = writes
                .filter((w) => w.op === 'delete' && w.collection === EDITS)
                .flatMap((w) => db.get(id, EDITS, w.doc_id) ?? [])
                .map((d) => ({ id: d.id, data: d.data }));
            const r = dbCall(id, b.verb, b.args ?? {});
            if (gone.length && !('error' in r)) {
                emit(shellSse, id, 'edits', { cleared: gone.length });

                // and the stage's latest Apply thread keeps Director's record of them, which Restore reads: an open
                // one, as a resolved thread's is out of sight
                const all = S.threads(id);
                const at = new Date().toISOString();
                let t = all.findLast((x) => x.kind === 'apply');
                if (!t || t.resolved_at) {
                    t = { id: randomUUID(), created_at: at, ver: S.meta(id).ver, kind: 'apply', comments: [] };
                    all.push(t);
                }
                const kept = gone.filter((d) => JSON.stringify(d.data).length <= CLEARED_DOC_MAX_CHARS);
                const { lines } = applyText(gone.map((d) => d.data));
                const n = gone.length;
                t.comments.push({
                    id: randomUUID(),
                    author: 'user',
                    created_at: at,
                    text: [
                        `The agent cleared ${n} edit${n > 1 ? 's' : ''}:`,
                        ...lines,
                        ...(lines.length < n ? [`…and ${n - lines.length} more, with no entity path.`] : []),
                        ...(kept.length < n
                            ? [`Restore cannot bring back ${n - kept.length} of them: too large to keep.`]
                            : [])
                    ].join('\n'),
                    cleared: kept
                });
                S.saveThreads(id, all);
                emit(shellSse, id, 'comments', {});
            }
            return json(res, r);
        }
        if (sub === 'scene' && m === 'POST') {
            const l = S.meta(id).live;
            const b = await body(req);
            const refuse = (message: string) => json(res, { error: 'invalid_argument', message }, 400);
            if (!l) {
                return refuse(
                    'this stage is a published page, not a live app: scene tools read a running PlayCanvas app'
                );
            }
            if (!SCENE_TOOLS.includes(b.tool)) {
                return refuse(`tool: one of ${SCENE_TOOLS.join(', ')}`);
            }
            const args = b.args ?? {};
            if (typeof args !== 'object' || Array.isArray(args) || JSON.stringify(args).length > SCENE_ARGS_BYTES) {
                return refuse(`args: an object of the tool's arguments, at most ${SCENE_ARGS_BYTES} bytes as JSON`);
            }
            if (!(await live.probe(id, l))) {
                return refuse(`the dev server at ${l.url} is not answering: start it, then call again`);
            }
            const r = await scene(id, l, b.tool, args);

            // counted here, from our own records: the page that answered says nothing of either
            const edits = db.query(id, EDITS, { limit: DB_QUERY_MAX }).docs.length;
            const errors = uncaught(id);
            return json(res, { ...r, url: urlOf(id), ...(edits && { edits }), ...(errors && { errors }) });
        }
        if (sub === 'diag' && m === 'GET') {
            const ver = parts[4];
            if (!VER_RE.test(ver ?? '')) {
                return notFound(res);
            }
            const d = S.diag(id, ver);
            return d ? json(res, d) : json(res, { error: 'no_row' }, 404);
        }
        return notFound(res);
    };

    // the folder a local port's server runs from (lsof; null where there is none)
    const cwds = new Map<string, { at: number; cwd: Promise<string | null> }>();
    const serverDir = (port: string) => {
        const hit = cwds.get(port);
        if (hit && Date.now() - hit.at < PORT_CWD_MS) {
            return hit.cwd;
        }
        const run = (args: string[]) =>
            new Promise<string>((ok) => execFile('lsof', args, { timeout: 1000 }, (e, out) => ok(e ? '' : out)));
        const cwd = (async () => {
            const pid = (await run(['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])).split('\n')[0];
            const n = pid && (await run(['-a', '-p', pid, '-d', 'cwd', '-Fn'])).split('\n').find((l) => l[0] === 'n');
            return n ? real(n.slice(1)) : null;
        })();
        cwds.set(port, { at: Date.now(), cwd });
        return cwd;
    };
    const within = (a: string, b: string) => `${a}${sep}`.startsWith(`${b}${sep}`);
    // a stage whose port answers runs, unless the server there runs from another stage's project
    const liveState = async (a: S.Meta, list: S.Meta[]) => {
        if (!a.live) {
            return undefined;
        }
        if (!(await live.probe(a.id, a.live))) {
            return 'stopped';
        }
        const u = new URL(a.live.url);
        const cwd = await serverDir(u.port || (u.protocol === 'https:' ? '443' : '80'));
        const of = (root: string) => !!cwd && (within(cwd, real(root)) || within(real(root), cwd));
        return !of(a.live.root) && list.some((x) => x.live && x.id !== a.id && of(x.live.root)) ? 'other' : 'running';
    };

    const summary = (a: S.Meta, state?: string) => {
        const t = S.threads(a.id);
        return {
            id: a.id,
            title: a.title,
            description: a.description,
            icon: a.icon,
            live: !!a.live,
            ...(a.live && { state, at: new URL(a.live.url).host, thumbAt: S.thumb(a.id)?.at }),
            updatedAt: a.updatedAt,
            createdAt: a.createdAt,
            ver: a.ver,
            seq: a.seq,
            files: a.versions.at(-1)?.files.length ?? 0,
            openThreads: t.filter((x) => !x.resolved_at).length
        };
    };

    // /api/*: the viewer shell on localhost; writes must come from the shell origin
    const shellApi = async (req: Req, res: ServerResponse, parts: string[]) => {
        const m = req.method;
        if (m !== 'GET' && req.headers.origin !== shellOrigin()) {
            return send(res, 403, 'cross-origin write refused');
        }
        if (parts[1] === 'stages' && m === 'GET') {
            const list = S.list();
            const states = await Promise.all(list.map((a) => liveState(a, list)));
            return json(
                res,
                list.map((a, i) => summary(a, states[i]))
            );
        }
        if (parts[1] === 'events') {
            const id = parts[2] ?? '*';
            if (id !== '*' && !S.exists(id)) {
                return notFound(res);
            }
            return sse(req, res, shellSse, id);
        }
        if (parts[1] !== 's' || !S.exists(parts[2])) {
            return notFound(res);
        }
        const id = parts[2];
        const sub = parts[3];
        if (sub === 'thumb' && m === 'GET') {
            const t = S.thumb(id);
            return t ? serveFile(res, t.file) : notFound(res);
        }
        if (!sub && m === 'GET') {
            const meta = S.meta(id);
            if (meta.live) {
                await live.probe(id, meta.live);
            }
            return json(res, {
                ...meta,
                ...(meta.live && { live: { ...meta.live, state: live.state(id) } }),
                frameOrigin: frameOrigin(id),
                me: S.me(),
                presence: presence(id)
            });
        }
        if (!sub && m === 'DELETE') {
            S.remove(id);
            live.forget(id);
            void tabs.drop(id);
            loads.delete(`${id} viewer`);
            loads.delete(`${id} headless`);
            emit(shellSse, id, 'deleted', {});
            emit(frameSse, id, 'deleted', {});
            return json(res, { deleted: true });
        }

        // Apply: one thread to the agent listing every pending edit of a live app. the daemon writes it, so it is not
        // held to a typed comment's size, and only the shell can ask for it: the app's own page has no route here.
        // while the agent has not answered one, a press updates it rather than adding another, and Discard, which
        // leaves nothing to apply, takes it away
        if (sub === 'apply' && (m === 'POST' || m === 'DELETE') && S.meta(id).live) {
            const all = S.threads(id);
            const open = all.find((t) => t.kind === 'apply' && S.agentStatus(t) && !t.comments[0].cleared);
            if (m === 'DELETE') {
                if (open) {
                    S.deleteThread(id, open.id);
                    emit(shellSse, id, 'comments', {});
                }
                return json(res, { deleted: !!open });
            }
            const review = (await body(req)).review === true || !!open?.review;
            const { text, count } = applyText(
                db.query(id, EDITS, { limit: 1000 }).docs.map((d) => d.data),
                review
            );
            if (!count) {
                return send(res, 400, 'no pending edits');
            }
            const at = new Date().toISOString();
            const c: S.Comment = open?.comments[0] ?? { id: randomUUID(), author: 'user', text: '', created_at: at };
            const t: S.Thread = open ?? {
                id: randomUUID(),
                created_at: at,
                ver: S.meta(id).ver,
                kind: 'apply',
                agent_activated_at: at,
                comments: [c]
            };
            if (review) {
                t.review = true;
            }
            if (c.text !== text) {
                // a list that changed, or one newly to review, is sent again, and is not the one the person approved
                c.text = text;
                c.to_agent_at = at;
                delete c.delivered_at;
                delete t.approved_at;
            }
            S.saveThreads(id, open ? all : [...all, t]);
            emit(shellSse, id, 'comments', {});
            return json(res, { thread_id: t.id, count, updated: !!open });
        }
        if (sub !== 'comments') {
            return notFound(res);
        }
        const tid = parts[4];
        const changed = (x: unknown) => {
            emit(shellSse, id, 'comments', {});
            return x ? json(res, x) : notFound(res);
        };
        if (!tid && m === 'GET') {
            return json(res, {
                threads: S.threads(id).map((t) => ({ ...t, agent: S.agentStatus(t, Date.now(), here) })),
                me: S.me()
            });
        }
        if (tid && parts[5] === 'image' && m === 'GET') {
            const img = S.threadImage(id, tid, Number(parts[6] ?? 0) || 0);
            return img ? serveFile(res, img.file, img.type) : notFound(res);
        }
        if (tid && parts[5] === 'attachment' && m === 'GET') {
            const img = S.commentAttachment(id, tid, parts[6], Number(parts[7]) || 0);
            return img ? serveFile(res, img.file, img.type) : notFound(res);
        }

        // images the person attached to a comment; the viewer re-encodes them to fit, so a bad one is refused, not dropped
        const attached = (v: unknown) => {
            const all = Array.isArray(v) ? v : [];
            const imgs = all.length <= COMMENT_ATTACHMENTS_MAX ? all.map(S.commentImage) : [undefined];
            return imgs.every(Boolean) ? (imgs as { type: string; data: Buffer }[]) : undefined;
        };
        const badImages = `images: at most ${COMMENT_ATTACHMENTS_MAX} png, jpeg or webp images, each at most 1 MB`;
        if (!tid && m === 'POST') {
            const b = await body(req);
            if (typeof b.text !== 'string' || !b.text.trim()) {
                return send(res, 400, 'text required');
            }
            const images = attached(b.images);
            if (!images) {
                return send(res, 400, badImages);
            }
            // anchor text reaches the model, so keep only known, bounded fields
            const s = (v: unknown, n: number) => (typeof v === 'string' && v ? v.slice(0, n) : undefined);
            const a = b.anchor && typeof b.anchor === 'object' ? b.anchor : undefined;
            const quote = s(a?.span?.quote, 512);
            const path = s(a?.path, 1024);

            // a drawn area: corners as fractions of the anchored element, x0 < x1 and y0 < y1; a text quote wins
            const g = a?.region;
            const k = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 1 ? Math.round(v * 1000) / 1000 : NaN);
            const box = g && typeof g === 'object' && { x0: k(g.x0), y0: k(g.y0), x1: k(g.x1), y1: k(g.y1) };
            const region = path && !quote && box && box.x0 < box.x1 && box.y0 < box.y1 ? box : undefined;
            const inside =
                region && Array.isArray(a.inside)
                    ? a.inside
                          .map((v: unknown) => s(v, 200))
                          .filter(Boolean)
                          .slice(0, REGION_INSIDE_MAX)
                    : [];

            // more elements Shift+clicked into the same comment
            const also =
                path && Array.isArray(a.also)
                    ? a.also
                          .map(
                              (x: Record<string, unknown> | null) =>
                                  x &&
                                  typeof x === 'object' && {
                                      path: s(x.path, 1024),
                                      label: s(x.label, 128),
                                      snippet: s(x.snippet, 200)
                                  }
                          )
                          .filter((x: { path?: unknown } | null | false) => x && x.path)
                          .slice(0, ANCHOR_ALSO_MAX)
                          .map((x: object) => JSON.parse(JSON.stringify(x)))
                    : [];

            // where the comment was placed, as fractions of the anchored element's box; places its pin
            const at = a?.at && typeof a.at === 'object' && { x: k(a.at.x), y: k(a.at.y) };
            const anchor = a && {
                path,
                label: s(a.label, 128),
                snippet: s(a.snippet, 200),
                ...(quote && { span: { quote } }),
                ...(region && { region }),
                ...(inside.length && { inside }),
                ...(also.length && { also }),
                ...(path && at && Number.isFinite(at.x) && Number.isFinite(at.y) && { at })
            };
            const meta = S.meta(id);
            const ver = meta.versions.some((v) => v.ver === b.ver) ? b.ver : meta.ver;
            const r = S.newThread(id, b.text, anchor, ver, images, b.review === true);

            // a drawn area or a clicked object can bring a capture of it as the viewer saw it (a 3d scene's canvas)
            const img = path && S.commentImage(b.image);
            if (r && img) {
                S.setThreadImage(id, r.thread.id, img);
            }

            // and each Shift-picked anchor its own, in the order of `also`
            for (const [i, v] of (Array.isArray(b.also_images) ? b.also_images.slice(0, also.length) : []).entries()) {
                const x = S.commentImage(v);
                if (r && x) {
                    S.setThreadImage(id, r.thread.id, x, i + 1);
                }
            }
            if (r && b.toAgent) {
                S.sendToAgent(id, r.thread.id);
            }
            return changed(r && S.threads(id).find((t) => t.id === r.thread.id));
        }
        if (tid && !parts[5] && m === 'POST') {
            const b = await body(req);
            if (typeof b.text !== 'string' || !b.text.trim()) {
                return send(res, 400, 'text required');
            }
            const images = attached(b.images);
            if (!images) {
                return send(res, 400, badImages);
            }
            return changed(S.addComment(id, tid, 'user', b.text, !!b.toAgent, images, b.approve === true)?.thread);
        }
        if (tid && !parts[5] && m === 'DELETE') {
            S.deleteThread(id, tid);
            return changed({ deleted: true });
        }
        if (parts[5] === 'send' && m === 'POST') {
            return changed(S.sendToAgent(id, tid));
        }
        if (parts[5] === 'resolve' && m === 'POST') {
            const b = await body(req);
            return changed(S.resolveThread(id, tid, b.resolved !== false, 'user'));
        }

        // Restore: the edits the agent cleared go back, but for an entity the person has edited again since
        if (parts[5] === 'restore' && m === 'POST') {
            const b = await body(req);
            const all = S.threads(id);
            const c = all.find((t) => t.id === tid)?.comments.find((x) => x.id === b.comment && x.cleared);
            if (!c) {
                return notFound(res);
            }
            const now = db.query(id, EDITS, { limit: 1000 }).docs;
            const writes = (c.restored_at ? [] : c.cleared!)
                .filter((d) => !now.some((x) => x.id === d.id || x.data.path === d.data.path))
                .map((d) => ({ op: 'set' as const, collection: EDITS, doc_id: d.id, data: d.data }));
            const r = writes.length ? db.batch(id, writes) : {};
            if ('error' in r) {
                return json(res, r, 409);
            }
            if (writes.length) {
                emit(frameSse, id, 'db', { paths: db.changed(writes) });
            }
            c.restored_at ??= new Date().toISOString();
            S.saveThreads(id, all);
            return changed({ restored: writes.length });
        }
        return notFound(res);
    };

    // <uuid>.localhost: the stage page, its files and assets, and the page runtime api
    const frame = async (req: Req, res: ServerResponse, id: string, path: string) => {
        if (!S.exists(id)) {
            return notFound(res);
        }
        const meta = S.meta(id);
        const m = req.method;
        const caps = Object.keys(meta.capabilities ?? {}).filter((c) => CAPABILITIES.includes(c));
        const tag = (ver: string) =>
            `<script src="/_frame/runtime.js" data-id="${id}" data-ver="${ver}" data-caps="${caps.join(',')}" data-shell="${shellOrigin()}"${meta.live ? ' data-live="1"' : ''}></script>${meta.live ? '<script src="/_frame/live/hook.js"></script><script type="module" src="/_frame/live/attach.mjs"></script>' : ''}`;

        // a live stage is its dev server at the root of the frame origin, around our own /_frame/ routes
        if (meta.live && !path.startsWith('/_frame/') && !path.startsWith('/_blob/')) {
            // a navigation is a page load, which starts the diagnostics over
            if (m === 'GET' && NAV_DESTS.includes(String(req.headers['sec-fetch-dest']))) {
                S.startDiag(id, meta.ver);
            }
            return live.proxy(req, res, id, meta.live, tag(meta.ver));
        }
        if (path === '/' || path === '') {
            return send(res, 302, '', { location: `/v/${meta.ver}/` });
        }
        if (path === '/_frame/runtime.js') {
            return serveFile(res, join(WEB, 'runtime.js'), 'text/javascript', frameHeaders());
        }
        if (path.startsWith('/_blob/')) {
            const aid = path.slice(7);
            const a = ASSET_ID_RE.test(aid) && S.assets(id).find((x) => x.id === aid);
            return a ? serveFile(res, S.assetPath(id, aid), a.contentType, frameHeaders()) : notFound(res);
        }
        if (path.startsWith('/_frame/')) {
            if (m !== 'GET' && req.headers.origin !== frameOrigin(id)) {
                return send(res, 403, 'cross-origin write refused');
            }
            const need = (c: string) =>
                caps.includes(c) || (send(res, 403, `the page does not declare the ${c} capability`), false);
            if (path === '/_frame/events') {
                return sse(req, res, frameSse, id);
            }
            if (path === '/_frame/live/status' && meta.live) {
                await live.probe(id, meta.live);
                return json(res, { state: live.state(id) });
            }
            if (path === '/_frame/live/inspector.html' && meta.live) {
                return send(res, 200, INSPECTOR_PAGE, {
                    ...frameHeaders(liveCsp(meta.live.allow)),
                    'content-type': 'text/html; charset=utf-8'
                });
            }

            // the inspector panel, importing the app's engine through the bridge
            const ins = meta.live && /^\/_frame\/live\/inspector\/([\w./-]+\.(?:js|json))$/.exec(path)?.[1];
            if (ins) {
                const file = inspectorFile(meta.live!.root, ins);
                if (!file) {
                    return notFound(res);
                }
                const src = readFileSync(file, 'utf8');
                const js = ins.endsWith('.js');
                return send(res, 200, js ? rewriteImports(src) : src, {
                    ...frameHeaders(liveCsp(meta.live!.allow)),
                    'content-type': js ? 'text/javascript; charset=utf-8' : 'application/json'
                });
            }

            // the scene tools and the engine scripts they use, importing the app's engine through the bridge
            const lf = meta.live && LIVE_FILE_RE.exec(path)?.[1];
            if (lf) {
                const file = join(LIVE_WEB, lf);
                if (!existsSync(file)) {
                    return notFound(res);
                }
                const src = readFileSync(file, 'utf8');
                return send(res, 200, lf.endsWith('.mjs') ? rewriteImports(src) : src, {
                    ...frameHeaders(liveCsp(meta.live!.allow)),
                    'content-type': 'text/javascript; charset=utf-8'
                });
            }

            // a page of a live stage hands back the scene call it ran, and takes the next one waiting
            if (path === '/_frame/api/scene' && m === 'POST' && meta.live) {
                const b = await body(req);
                const own = b.own === true;
                const by = own ? 'headless' : 'viewer';

                // when the page loaded, by its own clock: tells one load of a page from its next
                const load =
                    typeof b.load === 'number' && b.load > 0 && b.load <= Date.now() + 1000 ? b.load : undefined;
                const ran = typeof b.call === 'string' ? calls.get(b.call) : undefined;
                const mine = ran?.stage === id && ran.taken ? ran : undefined;

                // a page kept waiting (its scene tools have not mounted, or the app renders no frame) asks whether to
                // go on: not once it reported uncaught errors, which are then why, and what the agent is told to read
                const errors = b.stuck === true && mine ? uncaught(id) : 0;
                if (mine && (b.stuck !== true || errors)) {
                    const behind = live.stale(id, meta.live.root, load);
                    mine.done({
                        ...seen(b, by),
                        ...(load && { loaded: new Date(load).toISOString() }),
                        ...(behind && { stale: true, changed: new Date(behind).toISOString() })
                    });
                }
                if (b.stuck === true) {
                    return json(res, { errors });
                }

                // a load newer than any that asked before is a page that reloaded: it runs the calls its kind of
                // page took and never answered
                const k = `${id} ${by}`;
                if (load && load > (loads.get(k) ?? 0)) {
                    loads.set(k, load);
                    for (const c of calls.values()) {
                        if (c.stage === id && c.by === by && c.load && c.load < load) {
                            c.by = undefined;
                        }
                    }
                }
                const next = [...calls].find(([, c]) => c.stage === id && !c.by && (c.own || !own));
                if (!next) {
                    return json(res, {});
                }
                Object.assign(next[1], { by, load, taken: true });
                return json(res, { call: next[0], tool: next[1].tool, args: next[1].args });
            }
            if (path === '/_frame/api/thumb' && m === 'POST' && meta.live) {
                const img = S.commentImage((await body(req)).image);
                if (!img) {
                    return send(res, 400, 'image: a png, jpeg or webp data: url');
                }
                S.setThumb(id, img);
                emit(shellSse, id, 'thumb', {});
                return json(res, { ok: true });
            }
            if (path === '/_frame/api/diag' && m === 'POST') {
                const b = await body(req);
                if (Array.isArray(b.entries)) {
                    S.addDiag(id, b.ver, b.entries.slice(0, 100));
                }
                return json(res, { ok: true });
            }
            if (path === '/_frame/api/user' && need('user')) {
                return json(res, S.me());
            }
            if (path === '/_frame/api/db' && m === 'POST' && need('db')) {
                const b = await body(req);
                if (b.verb === 'whoami' && !caps.includes('user')) {
                    return send(res, 403, 'the page does not declare the user capability');
                }
                return json(res, dbCall(id, b.verb, b.args ?? {}));
            }
            if (path === '/_frame/api/assets' && need('assets')) {
                if (m === 'GET') {
                    return json(
                        res,
                        S.assets(id).map((a) => ({ ...a, url: `/_blob/${a.id}` }))
                    );
                }
                if (m === 'POST') {
                    const data = await readBody(req);
                    const name = decodeURIComponent(String(req.headers['x-name'] ?? 'upload'));
                    const a = S.addAsset(
                        id,
                        name,
                        String(req.headers['content-type'] ?? 'application/octet-stream'),
                        data
                    );
                    return json(res, { ...a, url: `/_blob/${a.id}` });
                }
            }
            if (path === '/_frame/api/publish' && m === 'POST' && need('stage')) {
                const b = await body(req);
                // a page that sends its live DOM would otherwise carry the injected runtime tag
                const html = wrapHtml(
                    String(b.html ?? '').replace(/<script src="\/_frame\/runtime\.js"[^>]*><\/script>/g, '')
                );
                if (Buffer.byteLength(html) > MAX_PAGE_BYTES) {
                    return send(res, 413, `too large: a page is at most ${MAX_PAGE_BYTES / 1024 / 1024}MB`);
                }
                const save = typeof b.save === 'string' ? b.save.slice(0, 64) : undefined;
                const r = doPublish({
                    id,
                    title: findTitle(html) ?? meta.title,
                    html,
                    by: 'page',
                    baseVersion: b.baseVersion,
                    save
                });
                return json(res, r.body, r.status);
            }
            return res.headersSent ? undefined : notFound(res);
        }
        const v = path.match(/^\/v\/([0-9a-f]{12})\/(.*)$/);
        if (!v) {
            return notFound(res);
        }
        const [, ver, rest] = v;
        if (!meta.versions.some((x) => x.ver === ver)) {
            return notFound(res);
        }
        const vdir = S.versionDir(id, ver);
        if (rest === '' || rest === 'index.html') {
            S.startDiag(id, ver);
            return send(res, 200, injectRuntime(readFileSync(join(vdir, 'index.html'), 'utf8'), tag(ver)), {
                ...frameHeaders(),
                'content-type': 'text/html; charset=utf-8'
            });
        }
        const file = S.inside(vdir, decodeURIComponent(rest));
        const entry = meta.versions.find((x) => x.ver === ver)!.files.find((f) => f.path === decodeURIComponent(rest));
        return file && entry ? serveFile(res, file, entry.contentType, frameHeaders()) : notFound(res);
    };

    const handle = async (req: Req, res: ServerResponse) => {
        const host = (req.headers.host ?? '').toLowerCase();
        const [name, p] = host.split(':');
        if (p !== String(port)) {
            return send(res, 421, 'wrong host');
        }
        const u = new URL(req.url ?? '/', `http://${host}`);
        const parts = u.pathname.split('/').filter(Boolean);
        const sub = name.endsWith('.localhost') ? name.slice(0, -'.localhost'.length) : undefined;
        if (sub !== undefined) {
            return UUID_RE.test(sub) ? frame(req, res, sub, u.pathname) : send(res, 421, 'wrong host');
        }
        if (name !== 'localhost' && name !== '127.0.0.1') {
            return send(res, 421, 'wrong host');
        }
        if (parts[0] === '_agent') {
            return agent(req, res, parts, u.searchParams);
        }
        if (name === '127.0.0.1' && parts[0] !== '_agent') {
            return send(res, 302, '', { location: `${shellOrigin()}${u.pathname}${u.search}` });
        }
        if (parts[0] === 'api') {
            return shellApi(req, res, parts);
        }
        if (parts[0] === '_static' && parts.length === 2 && /^[a-z]+\.(js|css|svg)$/.test(parts[1])) {
            return serveFile(res, join(WEB, parts[1]));
        }

        // the shell words the frame's states from the frame's own table, so the two cannot drift
        if (u.pathname === '/_static/live/words.mjs') {
            return serveFile(res, join(WEB, 'live', 'words.mjs'));
        }
        if (u.pathname === '/') {
            return send(res, 302, '', { location: '/stages' });
        }
        if (u.pathname === '/stages' || (parts[0] === 'stage' && UUID_RE.test(parts[1] ?? '') && parts.length === 2)) {
            return serveFile(res, join(WEB, 'viewer.html'), 'text/html; charset=utf-8', {
                'content-security-policy': `default-src 'self'; frame-src http://*.localhost:${port}; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'`,
                'x-frame-options': 'DENY'
            });
        }
        return notFound(res);
    };

    const server = createServer((req, res) => {
        handle(req as Req, res).catch((e) => {
            if (!res.headersSent) {
                send(res, e?.status ?? 500, String(e?.message ?? e));
            } else {
                res.end();
            }
        });
    });

    // websockets reach only a live stage's dev server (its hmr)
    server.on('upgrade', (req: Req, sock: Duplex, head: Buffer) => {
        const [name, p] = (req.headers.host ?? '').toLowerCase().split(':');
        const id = name.endsWith('.localhost') ? name.slice(0, -'.localhost'.length) : '';
        const l = p === String(port) && UUID_RE.test(id) && S.exists(id) ? S.meta(id).live : undefined;
        if (l) {
            live.upgrade(req, sock, head, id, l);
        } else {
            sock.destroy();
        }
    });

    return new Promise<{ port: number; token: string; close: () => Promise<void> }>((ok, bad) => {
        server.once('error', bad);
        server.listen(port, HOST, () => {
            port = (server.address() as { port: number }).port;
            ok({
                port,
                token,
                close: () =>
                    new Promise((r) => {
                        clearInterval(sweeper);
                        clearInterval(poller);
                        live.close();

                        // before the pages' streams end, which would offer their calls again
                        for (const c of [...calls.values()]) {
                            c.done({ error: 'Director is closing' });
                        }
                        const closed = tabs.close();
                        for (const c of [...shellSse, ...frameSse]) {
                            c.res.end();
                        }
                        server.close(() => closed.then(() => r()));

                        // a gallery's list waits on the dev servers it probes, and a page reconnects on a kept-alive
                        // socket, either of which would hold the server open
                        server.closeAllConnections();
                    })
            });
        });
    });
};

// run as a process: `node daemon.ts` writes server.json for clients to find it
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { writeAtomic } = S;
    const { port, token } = await startDaemon();
    const { chmodSync } = await import('node:fs');
    const file = join(HOME, 'server.json');
    writeAtomic(file, JSON.stringify({ pid: process.pid, port, token, api: API_VERSION }));
    chmodSync(file, 0o600);
    console.log(`playcanvas-director daemon on http://localhost:${port}`);
}
