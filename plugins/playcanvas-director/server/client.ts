// finds or starts the daemon and calls its agent api
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { API_VERSION, DIR_MODE, FILE_MODE, HOME, PORT } from './constants.ts';
import type { Asset, FileEntry, Meta, Version } from './store.ts';

const DAEMON = join(dirname(fileURLToPath(import.meta.url)), 'daemon.ts');
const SERVER_FILE = join(HOME, 'server.json');
const START_MS = 15000;

// what a host starts its hooks and monitors through, which is never the host itself
const SHELL_RE = /^-?(?:|ba|da|z|k|c|tc|fi)sh$/;

type Conn = { port: number; token: string; api?: number };
type Res<T> = { status: number; body: T };

// what the agent api answers on success; error statuses carry other bodies, so callers check status first
export type Page = { meta: Meta; html: string; url: string; frame: string; state?: string };
export type Published = {
    id: string;
    ver: string;
    seq: number;
    url: string;
    meta: Meta;
    created?: boolean;
    unchanged?: boolean;
    carried?: boolean;
    live?: Pick<Version, 'ver' | 'seq' | 'by'>;
};
export type Listed = Pick<Meta, 'id' | 'title' | 'updatedAt'> & { url: string };
export type Encoded<T> = T & { b64: string };
export type StoredFile = Encoded<FileEntry>;
export type StoredAsset = Encoded<Asset>;
let conn: Conn | undefined;

const read = (): Conn | undefined =>
    existsSync(SERVER_FILE) ? JSON.parse(readFileSync(SERVER_FILE, 'utf8')) : undefined;

// node:http so the Host header is ours to set: the daemon only answers localhost hosts
const call = <T>(c: Conn, method: string, path: string, body?: unknown) =>
    new Promise<Res<T>>((ok) => {
        const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        const req = request(
            {
                host: '127.0.0.1',
                port: c.port,
                method,
                path,
                headers: {
                    host: `localhost:${c.port}`,
                    authorization: `Bearer ${c.token}`,
                    ...(data && { 'content-type': 'application/json', 'content-length': data.length })
                }
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (d: Buffer) => chunks.push(d));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    const isJson = String(res.headers['content-type']).startsWith('application/json');
                    ok({ status: res.statusCode ?? 0, body: isJson ? JSON.parse(text) : (text as T) });
                });
            }
        );
        req.on('error', () => ok({ status: 0, body: 'unreachable' as T }));
        req.end(data);
    });

// a token-checked call proves it is our daemon, not another process on the port
const healthy = async (c: Conn) => (await call(c, 'GET', '/_agent/stages')).status === 200;

/** returns a live connection; with start=false, undefined when no daemon runs */
export const ensureDaemon = async (start = true) => {
    if (conn && (await healthy(conn))) {
        return conn;
    }
    const cur = read();
    const live = cur && (await healthy(cur));
    if (live && cur.port === PORT && cur.api === API_VERSION) {
        return (conn = cur);
    }
    if (!start) {
        return live ? cur : undefined;
    }

    // a daemon from an older port setting or build: replace it so links and the api match
    if (live) {
        process.kill((cur as Conn & { pid: number }).pid);
    }
    mkdirSync(HOME, { recursive: true, mode: DIR_MODE });
    const log = openSync(join(HOME, 'server.log'), 'a', FILE_MODE);
    spawn(process.execPath, [DAEMON], { detached: true, stdio: ['ignore', log, log], env: process.env }).unref();
    const deadline = Date.now() + START_MS;
    while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
        const c = read();
        if (c && c.token !== cur?.token && (await healthy(c))) {
            return (conn = c);
        }
    }
    const tail = existsSync(join(HOME, 'server.log'))
        ? readFileSync(join(HOME, 'server.log'), 'utf8').split('\n').slice(-12).join('\n')
        : '';
    throw new Error(`the local Director server did not start within ${START_MS / 1000}s. server.log:\n${tail}`);
};

export const base = (c: Conn) => `http://localhost:${c.port}`;

/** whether a process with this pid is running */
export const alive = (pid: number) => {
    try {
        return process.kill(pid, 0);
    } catch {
        return false;
    }
};

/**
 * the claude or codex process this one runs under (its parent, or a few levels up past shells): keys the session.
 * under a host of any other name, the nearest ancestor that is not a shell stands in, so two such sessions stay apart
 */
export const host = () => {
    let other: number | undefined;
    for (let p = process.ppid, i = 0; i < 4 && p > 1; i++) {
        const [pp, ...args] = (
            spawnSync('ps', ['-o', 'ppid=,args=', '-p', String(p)], { encoding: 'utf8' }).stdout ?? ''
        )
            .trim()
            .split(/\s+/);

        // args[0] is the binary, or node when it runs an npm-installed script
        const exe = args.slice(0, 2).find((a) => /^(claude|codex)$/.test(basename(a)));
        if (exe) {
            return {
                pid: p,
                exe: exe.startsWith('/') ? exe : basename(exe),
                kind: basename(exe) as 'claude' | 'codex'
            };
        }
        other ??= args[0] && !SHELL_RE.test(basename(args[0])) ? p : undefined;
        p = Number(pp);
    }
    return other ? { pid: other, exe: '' } : undefined;
};

/** agent api call; resolves {status, body} and never throws on http errors */
export const api = async <T = unknown>(method: string, path: string, body?: unknown) =>
    call<T>((await ensureDaemon())!, method, path, body);
