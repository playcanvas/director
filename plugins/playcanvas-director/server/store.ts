// on-disk state. only the daemon imports this, so there is a single writer.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
    copyFileSync,
    existsSync,
    linkSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync
} from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join, normalize, sep } from 'node:path';

import {
    AGENT_WORK_MS,
    ANON_SESSION,
    ASSET_TYPES,
    COMMENT_IMAGE_MAX_BYTES,
    COMMENT_IMAGE_TYPES,
    COMMENT_MAX_BYTES,
    DIAG_MAX_BYTES,
    DIAG_MAX_ENTRIES,
    DIAG_MAX_NOTES,
    DIR_MODE,
    env,
    FILE_MODE,
    HOME,
    MAX_ASSET_BYTES,
    MAX_ASSET_FILES,
    MAX_ASSET_STORE_BYTES,
    MAX_SVG_ASSET_BYTES,
    MAX_VERSION_BYTES,
    MAX_VERSION_FILES,
    REMIND_MAX,
    REMIND_MS,
    UUID_RE,
    VER_RE
} from './constants.ts';
import type { Live } from './live.ts';

export type FileEntry = { path: string; contentType: string; size: number; sha256: string };
export type Version = {
    ver: string;
    seq: number;
    at: string;
    label?: string;
    by: 'agent' | 'page';
    files: FileEntry[];
};
export type Meta = {
    id: string;
    title: string;
    description?: string;
    icon?: string;
    capabilities: Record<string, unknown>;
    contract: string;
    createdAt: string;
    updatedAt: string;
    ver: string;
    seq: number;
    versions: Version[];

    // a live stage proxies the project's own dev server instead of serving a published page
    live?: Live;
};
// delivered_at: when a session was first told of it, by a notice or by reading it; a record only
export type Comment = {
    id: string;
    author: 'user' | 'agent';
    text: string;
    created_at: string;
    to_agent_at?: string;
    delivered_at?: string;

    // reference images the person attached, pasted or picked
    images?: { type: string }[];

    // Director's record of edits the agent deleted, kept so the person can put them back, and when they did
    cleared?: { id: string; data: Record<string, unknown> }[];
    restored_at?: string;
};
export type Region = { x0: number; y0: number; x1: number; y1: number };
export type Anchor = {
    path?: string;
    span?: { quote: string };
    label?: string;
    detail?: string;
    snippet?: string;
    file?: string;
    region?: Region;
    inside?: string[];
    at?: { x: number; y: number };
    image?: { type: string };
    also?: { path: string; label?: string; snippet?: string; image?: { type: string } }[];
};
export type Thread = {
    id: string;
    created_at: string;
    ver?: string;
    resolved_at?: string;
    resolved_by?: 'agent' | 'user';
    agent_activated_at?: string;

    // when the agent first read the thread's unanswered request, and the session that did when it named its host
    agent_seen_at?: string;
    agent_owner?: string;

    // when that session was reminded of a request it read and has not answered
    agent_nudged_at?: string;

    // the person wants the change proposed before any file is written, and when they approved the proposal
    review?: true;
    approved_at?: string;

    // the pending edits left when the agent resolved this Apply thread
    edits_left?: number;

    // written by Director for the Apply button, not typed by the person
    kind?: 'apply';
    anchor?: Anchor;
    comments: Comment[];
};
export type Asset = { id: string; name: string; contentType: string; size: number; sha256: string; createdAt: string };

export const ROOT = join(HOME, 'stages');

const now = () => new Date().toISOString();
export const refuse = (status: number, message: string): never => {
    throw Object.assign(new Error(message), { status });
};
export const attempt = <T>(f: () => T): [unknown, T?] => {
    try {
        return [undefined, f()];
    } catch (e) {
        return [e];
    }
};

export const writeAtomic = (file: string, data: string | Buffer) => {
    mkdirSync(dirname(file), { recursive: true, mode: DIR_MODE });
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp, data, { mode: FILE_MODE });
    renameSync(tmp, file);
};

const readJson = <T>(file: string, fallback: T): T =>
    existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
const writeJson = (file: string, v: unknown) => writeAtomic(file, JSON.stringify(v, null, 1));

export const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
export const dir = (id: string) => {
    if (!UUID_RE.test(id)) {
        throw new Error('bad stage id');
    }
    return join(ROOT, id);
};

/** resolves a published path inside a version dir; undefined when it escapes */
export const inside = (base: string, rel: string) => {
    const p = normalize(join(base, rel));
    return p.startsWith(base + sep) ? p : undefined;
};

export const exists = (id: string) => UUID_RE.test(id) && existsSync(join(ROOT, id, 'meta.json'));
export const meta = (id: string): Meta => readJson(join(dir(id), 'meta.json'), null as unknown as Meta);
const saveMeta = (m: Meta) => writeJson(join(dir(m.id), 'meta.json'), m);

export const list = (): Meta[] =>
    existsSync(ROOT)
        ? readdirSync(ROOT)
              .filter(exists)
              .map(meta)
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        : [];

export const versionDir = (id: string, ver: string) => {
    if (!VER_RE.test(ver)) {
        throw new Error('bad version');
    }
    return join(dir(id), 'v', ver);
};

export const page = (id: string, ver?: string) => {
    const m = meta(id);
    return readFileSync(join(versionDir(id, ver ?? m.ver), 'index.html'), 'utf8');
};

export type PublishInput = {
    id?: string;
    title: string;
    description?: string;
    icon?: string;
    label?: string;
    html: string;
    live?: Live;
    files?: Record<string, { data: Buffer; contentType: string } | null>;
    capabilities?: Record<string, unknown>;
    contract?: string;
    by?: 'agent' | 'page';
};

/** mints a new version: the page plus carried, replaced and removed files */
export const publish = (p: PublishInput) => {
    const id = p.id ?? randomUUID();
    const prev = p.id ? meta(id) : undefined;
    const next = new Map(prev?.versions.at(-1)!.files.map((f) => [f.path, f.size]));
    for (const [path, f] of Object.entries(p.files ?? {})) {
        if (f) {
            next.set(path, f.data.length);
        } else {
            next.delete(path);
        }
    }
    const bytes = [...next.values()].reduce((n, x) => n + x, Buffer.byteLength(p.html));
    if (next.size > MAX_VERSION_FILES) {
        refuse(
            413,
            `a version holds at most ${MAX_VERSION_FILES} files besides the page; this one would hold ${next.size}`
        );
    }
    if (bytes > MAX_VERSION_BYTES) {
        refuse(
            413,
            `a version holds at most ${MAX_VERSION_BYTES / 1024 / 1024}MB in all; this one would hold ${(bytes / 1024 / 1024).toFixed(1)}MB`
        );
    }
    const ver = randomBytes(6).toString('hex');
    const vdir = versionDir(id, ver);
    mkdirSync(vdir, { recursive: true, mode: DIR_MODE });
    if (!p.live) {
        writeFileSync(join(vdir, 'index.html'), p.html, { mode: FILE_MODE });
    }

    const written: FileEntry[] = [];
    const removed: string[] = [];
    const files = new Map<string, FileEntry>();
    if (prev) {
        const pdir = versionDir(id, prev.ver);
        for (const f of prev.versions.at(-1)!.files) {
            if (p.files && f.path in p.files) {
                continue;
            }
            const to = inside(vdir, f.path)!;
            mkdirSync(dirname(to), { recursive: true, mode: DIR_MODE });
            const from = join(pdir, f.path);

            // version files are never rewritten, so sharing one inode is safe; copy where links fail
            if (attempt(() => linkSync(from, to))[0]) {
                copyFileSync(from, to);
            }
            files.set(f.path, f);
        }
    }
    for (const [path, f] of Object.entries(p.files ?? {})) {
        if (f === null) {
            removed.push(path);
            continue;
        }
        const to = inside(vdir, path);
        if (!to) {
            throw new Error(`files: ${path} escapes the stage`);
        }
        mkdirSync(dirname(to), { recursive: true, mode: DIR_MODE });

        // rename, never write through: `to` may be a hard link carried from the previous version
        writeAtomic(to, f.data);
        const e = { path, contentType: f.contentType, size: f.data.length, sha256: sha256(f.data) };
        files.set(path, e);
        written.push(e);
    }

    const at = now();
    const carried = p.capabilities === undefined;
    const m: Meta = {
        id,
        title: p.title,
        description: p.description ?? prev?.description,
        icon: p.icon ?? prev?.icon,
        // the scene tools keep a live app's edits in its db
        capabilities: { ...(p.live && { db: {} }), ...(p.capabilities ?? prev?.capabilities) },
        contract: p.contract === 'latest' || !p.contract ? (prev?.contract ?? '1.0.0') : p.contract,
        createdAt: prev?.createdAt ?? at,
        updatedAt: at,
        ver,
        seq: (prev?.seq ?? 0) + 1,
        ...(p.live && { live: p.live }),
        versions: [
            ...(prev?.versions ?? []),
            { ver, seq: (prev?.seq ?? 0) + 1, at, label: p.label, by: p.by ?? 'agent', files: [...files.values()] }
        ]
    };
    saveMeta(m);
    return { meta: m, written, removed, carried };
};

export const remove = (id: string) => rmSync(dir(id), { recursive: true, force: true });

// comments

const commentsFile = (id: string) => join(dir(id), 'comments.json');
export const threads = (id: string): Thread[] => readJson(commentsFile(id), []);
export const saveThreads = (id: string, t: Thread[]) => writeJson(commentsFile(id), t);

type Image = { type: string; data: Buffer };

export const newThread = (
    id: string,
    text: string,
    anchor: Anchor | undefined,
    ver: string,
    images?: Image[],
    review = false
) => {
    if (Buffer.byteLength(text) > COMMENT_MAX_BYTES) {
        refuse(413, `a comment is at most ${COMMENT_MAX_BYTES} bytes`);
    }
    const t: Thread = {
        id: randomUUID(),
        created_at: now(),
        ver,
        anchor,
        ...(review && { review: true }),
        comments: []
    };
    const all = threads(id);
    all.push(t);
    saveThreads(id, all);
    return addComment(id, t.id, 'user', text, false, images);
};

const mentionsAgent = (text: string) => /(^|\s)@agent\b/i.test(text);

export const addComment = (
    id: string,
    tid: string,
    author: 'user' | 'agent',
    text: string,
    toAgent = false,
    images: Image[] = [],
    approve = false
) => {
    if (Buffer.byteLength(text) > COMMENT_MAX_BYTES) {
        refuse(413, `a comment is at most ${COMMENT_MAX_BYTES} bytes`);
    }
    const all = threads(id);
    const t = all.find((x) => x.id === tid);
    if (!t || !UUID_RE.test(tid)) {
        return undefined;
    }
    const c: Comment = { id: randomUUID(), author, text, created_at: now() };
    for (const [k, img] of images.entries()) {
        writeAtomic(attachmentFile(id, tid, c.id, k, img.type), img.data);
    }
    if (images.length) {
        c.images = images.map((x) => ({ type: x.type }));
    }
    if (author === 'user' && (toAgent || mentionsAgent(text))) {
        c.to_agent_at = c.created_at;
        t.agent_activated_at ??= c.created_at;

        // a new request is a new change to propose, which an earlier approval does not cover
        delete t.approved_at;
    }
    if (author === 'user' && approve && t.review) {
        t.approved_at = c.created_at;
    }
    t.comments.push(c);
    saveThreads(id, all);
    return { thread: t, comment: c };
};

/**
 * "send to agent": activates the thread and marks its latest user comment; one still unanswered is queued afresh
 */
export const sendToAgent = (id: string, tid: string) => {
    const all = threads(id);
    const t = all.find((x) => x.id === tid);
    if (!t) {
        return undefined;
    }
    const at = now();
    t.agent_activated_at ??= at;
    const last = t.comments.findLast((c) => c.author === 'user' && !c.cleared);
    if (last && (!last.to_agent_at || last === openAsk(t))) {
        // sent for the first time, it is a new request; sent again, the same one, approved or not
        if (!last.to_agent_at) {
            delete t.approved_at;
        }
        last.to_agent_at = at;
        delete last.delivered_at;
        delete t.agent_seen_at;
    }
    saveThreads(id, all);
    return t;
};

/**
 * `left`: the pending edits there still are as the agent resolves an Apply thread, which the thread then shows
 */
export const resolveThread = (id: string, tid: string, resolved: boolean, by: 'agent' | 'user', left = 0) => {
    const all = threads(id);
    const t = all.find((x) => x.id === tid);
    if (!t) {
        return undefined;
    }
    delete t.edits_left;
    if (resolved) {
        t.resolved_at = now();
        t.resolved_by = by;
        if (left) {
            t.edits_left = left;
        }
    } else {
        delete t.resolved_at;
        delete t.resolved_by;
    }
    saveThreads(id, all);
    return t;
};

export const deleteThread = (id: string, tid: string) => {
    const t = threads(id).find((x) => x.id === tid);
    const all = told();

    // a request a session already heard of and has not answered is withdrawn in that session's next notice
    const heard = Object.values(all)
        .map((s) => s[id])
        .filter((s) => s && t && asks(t).some((c) => s.comments[c.id] === c.to_agent_at));
    for (const s of heard) {
        (s.withdrawn ??= []).push(tid);
    }
    if (heard.length) {
        writeJson(toldFile, all);
    }
    if (UUID_RE.test(tid)) {
        rmSync(join(dir(id), 'comment-images', tid), { recursive: true, force: true });
    }
    return saveThreads(
        id,
        threads(id).filter((t) => t.id !== tid)
    );
};

// the bytes' own signature must match the claimed type, since the page supplies both
const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
    'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    'image/webp': (b) =>
        b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
};

/** decodes a data: url image (a capture or an attachment); undefined unless it is a small png, jpeg or webp */
export const commentImage = (url: unknown) => {
    const m =
        typeof url === 'string' &&
        url.length <= (COMMENT_IMAGE_MAX_BYTES * 4) / 3 + 64 &&
        /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if (!m) {
        return undefined;
    }
    const b = Buffer.from(m[2], 'base64');
    return b.length <= COMMENT_IMAGE_MAX_BYTES && SIGNATURES[m[1]](b) ? { type: m[1], data: b } : undefined;
};

/** a live stage's thumbnail: the last still a viewer took of its app, one file whatever its type */
const thumbFiles = (id: string) => Object.values(COMMENT_IMAGE_TYPES).map((ext) => join(dir(id), `thumb.${ext}`));
export const setThumb = (id: string, img: { type: string; data: Buffer }) => {
    const file = join(dir(id), `thumb.${COMMENT_IMAGE_TYPES[img.type]}`);
    writeAtomic(file, img.data);
    for (const f of thumbFiles(id)) {
        if (f !== file) {
            rmSync(f, { force: true });
        }
    }
};
export const thumb = (id: string) => {
    const file = thumbFiles(id).find((f) => existsSync(f));
    return file ? { file, at: statSync(file).mtimeMs } : undefined;
};

// a thread's captures: n 0 is its anchor's, n >= 1 the one of its nth Shift-picked `also` anchor
const imageTarget = (t: Thread | undefined, n: number) => (n === 0 ? t?.anchor : t?.anchor?.also?.[n - 1]);
const imageFile = (id: string, tid: string, n: number, type: string) =>
    join(dir(id), 'comment-images', tid, `${n ? `also-${n}` : 'area'}.${COMMENT_IMAGE_TYPES[type]}`);

/** stores one of a thread's captures and records its type on the anchor it shows */
export const setThreadImage = (id: string, tid: string, img: { type: string; data: Buffer }, n = 0) => {
    const all = threads(id);
    const t = all.find((x) => x.id === tid);
    const a = imageTarget(t, n);
    if (!a || !UUID_RE.test(tid)) {
        return undefined;
    }
    writeAtomic(imageFile(id, tid, n, img.type), img.data);
    a.image = { type: img.type };
    saveThreads(id, all);
    return t;
};

// a comment's attachments sit beside its thread's captures, so deleting the thread drops them too
const attachmentFile = (id: string, tid: string, cid: string, k: number, type: string) =>
    join(dir(id), 'comment-images', tid, `${cid}-${k}.${COMMENT_IMAGE_TYPES[type]}`);

export const commentAttachment = (id: string, tid: string, cid: string, k: number) => {
    const type = threads(id)
        .find((x) => x.id === tid)
        ?.comments.find((c) => c.id === cid)?.images?.[k]?.type;
    const file = type && UUID_RE.test(tid) && UUID_RE.test(cid) ? attachmentFile(id, tid, cid, k, type) : '';
    return file && existsSync(file) ? { type: type!, file } : undefined;
};

export const threadImage = (id: string, tid: string, n = 0) => {
    const type = imageTarget(
        threads(id).find((x) => x.id === tid),
        n
    )?.image?.type;
    const file = type && UUID_RE.test(tid) ? imageFile(id, tid, n, type) : '';
    return file && existsSync(file) ? { type: type!, file } : undefined;
};

// the comments sent to the agent that nothing answered yet
const asks = (t: Thread) =>
    t.resolved_at
        ? []
        : t.comments.slice(t.comments.findLastIndex((c) => c.author === 'agent') + 1).filter((c) => c.to_agent_at);

// the request the agent still owes an answer on: the latest of them
const openAsk = (t: Thread) => asks(t).at(-1);

// whether a session is still there
type Here = (session: string) => boolean;

// whether a session that is still there read the latest request of a thread that is open, answered or not; a reader
// that named no host process cannot be seen to leave, so it counts
const held = (t: Thread, here?: Here) => {
    const ask = t.resolved_at ? undefined : t.comments.findLast((c) => c.to_agent_at);
    const read = !!ask && !!t.agent_seen_at && t.agent_seen_at >= ask.to_agent_at!;
    return read && (!t.agent_owner || !here || here(t.agent_owner));
};

/**
 * the session working on a thread: the first that read its latest request, for as long as it is there, until the
 * thread is resolved or the person sends a request on it again
 */
export const owner = (t: Thread, here: Here) => (held(t, here) ? t.agent_owner : undefined);

/**
 * The agent's progress on a thread: queued until a session reads it, and again once that session is gone, then
 * working until it answers. waiting once AGENT_WORK_MS passed: since the read, or since it was sent when a session
 * was told of it and none read it. `until` is when a status lapses to waiting
 */
export const agentStatus = (t: Thread, at = Date.now(), here?: Here) => {
    const ask = openAsk(t);
    if (!ask) {
        return undefined;
    }
    const read = held(t, here);
    if (!read && !ask.delivered_at) {
        return { status: 'queued' as const };
    }
    const until = Date.parse(read ? t.agent_seen_at! : ask.to_agent_at!) + AGENT_WORK_MS;
    return at < until
        ? { status: read ? ('working' as const) : ('queued' as const), until: new Date(until).toISOString() }
        : { status: 'waiting' as const };
};

/**
 * `session` read these comments (id to `to_agent_at`): a thread whose request is among them counts as worked on by
 * it from now, unless a session that is still there already works on it; true when any changed
 */
export const markSeen = (id: string, comments: Record<string, unknown>, session?: string, here?: Here) => {
    const all = threads(id);
    const at = now();
    const read = all.filter((t) => {
        const ask = openAsk(t);
        return ask && comments[ask.id] === ask.to_agent_at && !held(t, here);
    });
    for (const t of read) {
        t.agent_seen_at = at;
        t.agent_owner = session;
    }
    if (read.length) {
        saveThreads(id, all);
    }
    return read.length > 0;
};

/**
 * `session` takes a thread over from the session working on it; false when it is resolved or was never sent
 */
export const take = (id: string, tid: string, session?: string) => {
    const all = threads(id);
    const t = all.find((x) => x.id === tid);
    if (!t || t.resolved_at || !t.comments.some((c) => c.to_agent_at)) {
        return false;
    }
    t.agent_seen_at = now();
    t.agent_owner = session;
    saveThreads(id, all);
    return true;
};

// whether `session` works on a thread and was not yet reminded that its time to answer is up
const lapsed = (t: Thread, session: string) =>
    !!openAsk(t) &&
    held(t) &&
    (t.agent_owner ?? ANON_SESSION) === session &&
    Date.now() >= Date.parse(t.agent_seen_at!) + AGENT_WORK_MS &&
    (t.agent_nudged_at ?? '') < t.agent_seen_at!;

// what each session was told, per stage: the `to_agent_at` of each comment it heard of or read, when it last did and
// in how many notices, and the deleted threads it has yet to hear were withdrawn
type Told = Record<
    string,
    Record<
        string,
        {
            comments: Record<string, string>;
            notices?: Record<string, { at: string; n: number }>;
            withdrawn?: string[];
        }
    >
>;
const toldFile = join(HOME, 'sessions.json');
const told = (): Told => readJson(toldFile, {});

/**
 * per stage (all, or those `only` picks), the unanswered comments sent to the agent that `session` was not told of
 * and the threads withdrawn from it. a request another session works on is left to it, and one `session` was told
 * of that no session has read is given again (`again` counts those) once REMIND_MS passed, REMIND_MAX times. one
 * `session` itself read and has not answered is given once more when it turns waiting (`unanswered` counts those).
 * marks nothing: `delivered` does, once the notice got through
 */
export const pending = (session: string, only?: (m: Meta) => boolean, here?: Here) => {
    const mine = told()[session] ?? {};
    const out: {
        id: string;
        title: string;
        count: number;
        again: number;
        unanswered: number;
        withdrawn: string[];
        comments: Record<string, string>;
    }[] = [];
    for (const m of list().filter((a) => !only || only(a))) {
        const s = mine[m.id];
        const heard = (c: Comment) => s?.comments[c.id] === c.to_agent_at;
        const due = (c: Comment) => {
            const x = s?.notices?.[c.id];
            return !!x && x.n <= REMIND_MAX && Date.now() - Date.parse(x.at) >= REMIND_MS;
        };
        const late = new Set<Comment>();
        const cs = threads(m.id).flatMap((t) => {
            const o = here && owner(t, here);
            if (o && o !== session) {
                return [];
            }
            const read = held(t, here);
            if (read && lapsed(t, session)) {
                late.add(openAsk(t)!);
            }
            return asks(t).filter((c) => !heard(c) || late.has(c) || (!read && due(c)));
        });
        const withdrawn = s?.withdrawn ?? [];
        if (cs.length || withdrawn.length) {
            out.push({
                id: m.id,
                title: m.title,
                count: cs.length,
                again: cs.filter((c) => heard(c) && !late.has(c)).length,
                unanswered: late.size,
                withdrawn,
                comments: Object.fromEntries(cs.map((c) => [c.id, c.to_agent_at!]))
            });
        }
    }
    return out;
};

/**
 * records what `session` was told of a stage: comments (id to the `to_agent_at` it saw) and withdrawn threads, in a
 * `notice` or by reading them. true when a comment was told to a session for the first time
 */
export const delivered = (
    session: string,
    id: string,
    comments: Record<string, unknown>,
    withdrawn: unknown[],
    notice = true
) => {
    const all = told();
    const s = ((all[session] ??= {})[id] ??= { comments: {} });
    const ts = threads(id);
    const at = now();
    const next: Record<string, string> = {};
    const notices: Record<string, { at: string; n: number }> = {};
    let first = false;
    let nudged = false;

    // only comments the stage still has are kept
    for (const t of ts) {
        for (const c of t.comments) {
            const v = comments[c.id];
            const was = s.notices?.[c.id];
            if (typeof v === 'string') {
                next[c.id] = v;
                notices[c.id] = { at, n: (s.comments[c.id] === v ? (was?.n ?? 0) : 0) + (notice ? 1 : 0) };
                if (v === c.to_agent_at && !c.delivered_at) {
                    c.delivered_at = at;
                    first = true;
                }

                // the session working on the thread got its one reminder
                if (notice && v === c.to_agent_at && c === openAsk(t) && lapsed(t, session)) {
                    t.agent_nudged_at = at;
                    nudged = true;
                }
            } else if (s.comments[c.id]) {
                next[c.id] = s.comments[c.id];
                if (was) {
                    notices[c.id] = was;
                }
            }
        }
    }
    s.comments = next;
    s.notices = notices;
    s.withdrawn = s.withdrawn?.filter((t) => !withdrawn.includes(t));
    writeJson(toldFile, all);
    if (first || nudged) {
        saveThreads(id, ts);
    }
    return first;
};

/**
 * `session` went away: the threads it was working on are nobody's, and a request it left unanswered is unread again,
 * for every session to hear of afresh
 */
export const release = (session: string) => {
    const all = told();
    let heard = false;
    for (const m of list()) {
        const ts = threads(m.id);
        const left = ts.filter((t) => t.agent_owner === session && held(t));
        for (const t of left) {
            const ask = openAsk(t);
            delete t.agent_owner;
            delete t.agent_seen_at;
            if (!ask) {
                continue;
            }
            for (const s of Object.values(all)) {
                heard ||= !!s[m.id]?.comments[ask.id];
                delete s[m.id]?.comments[ask.id];
                delete s[m.id]?.notices?.[ask.id];
            }
        }
        if (left.length) {
            saveThreads(m.id, ts);
        }
    }
    if (heard) {
        writeJson(toldFile, all);
    }
};

/**
 * drops the records of sessions that are gone
 */
export const forget = (here: (session: string) => boolean) => {
    const all = told();
    const gone = Object.keys(all).filter((k) => !here(k));
    for (const k of gone) {
        delete all[k];
    }
    if (gone.length) {
        writeJson(toldFile, all);
    }
};

// assets

const assetsFile = (id: string) => join(dir(id), 'assets.json');
export const assets = (id: string): Asset[] => readJson(assetsFile(id), []);
export const assetPath = (id: string, aid: string) => join(dir(id), 'assets', aid);
export const addAsset = (id: string, name: string, contentType: string, data: Buffer) => {
    if (!Object.values(ASSET_TYPES).includes(contentType)) {
        refuse(
            415,
            `${contentType} is not an uploadable asset type (images, video, PDF, fonts, CSS, JS, CSV, Markdown, JSON, plain text)`
        );
    }
    const max = contentType === 'image/svg+xml' ? MAX_SVG_ASSET_BYTES : MAX_ASSET_BYTES;
    if (data.length > max) {
        refuse(413, `an asset of this type is at most ${max / 1024 / 1024}MB`);
    }
    const all = assets(id);
    if (all.length >= MAX_ASSET_FILES) {
        refuse(413, `the asset store holds at most ${MAX_ASSET_FILES} files`);
    }
    if (all.reduce((n, x) => n + x.size, data.length) > MAX_ASSET_STORE_BYTES) {
        refuse(413, `the asset store holds at most ${MAX_ASSET_STORE_BYTES / 1024 / 1024 / 1024}GB`);
    }
    const a: Asset = {
        id: randomBytes(16).toString('hex'),
        name: String(name).slice(0, 255),
        contentType,
        size: data.length,
        sha256: sha256(data),
        createdAt: now()
    };
    writeAtomic(assetPath(id, a.id), data);
    writeJson(assetsFile(id), [...all, a]);
    return a;
};
export const deleteAsset = (id: string, aid: string) => {
    const all = assets(id);
    if (!all.some((a) => a.id === aid)) {
        return false;
    }
    rmSync(assetPath(id, aid), { force: true });
    writeJson(
        assetsFile(id),
        all.filter((a) => a.id !== aid)
    );
    return true;
};

// diagnostics captured by viewers' browsers, per version

type Diag = { entries: unknown[]; truncated: boolean; notes?: unknown[]; loaded?: boolean };
const diagFile = (id: string, ver: string) => join(dir(id), 'diag', `${ver}.json`);
const readDiag = (id: string, ver: string): Diag | undefined =>
    existsSync(diagFile(id, ver)) ? readJson(diagFile(id, ver), { entries: [], truncated: false }) : undefined;
const tsOf = (e: unknown) => String((e as { ts?: unknown } | null)?.ts ?? '');

/** the daemon's notes with what pages captured since the last page load, oldest first; `loaded` once a page reported */
export const diag = (id: string, ver: string) => {
    const d = readDiag(id, ver);
    return (
        d && {
            entries: [...(d.notes ?? []), ...d.entries].sort((a, b) => tsOf(a).localeCompare(tsOf(b))),
            truncated: d.truncated,
            loaded: !!d.loaded
        }
    );
};

/** a ring: past the caps the oldest entries go, so the newest are always there. a `note` is the daemon's own line */
export const addDiag = (id: string, ver: string, entries: unknown[], note = false) => {
    if (!VER_RE.test(ver)) {
        return;
    }
    const d = readDiag(id, ver) ?? { entries: [], truncated: false };
    if (note) {
        d.notes = [...(d.notes ?? []), ...entries].slice(-DIAG_MAX_NOTES);
    } else {
        d.loaded = true;
        d.entries.push(...entries);
        let from = d.entries.length;
        for (let bytes = 0; from > 0 && d.entries.length - from < DIAG_MAX_ENTRIES; from--) {
            bytes += JSON.stringify(d.entries[from - 1]).length;
            if (bytes > DIAG_MAX_BYTES) {
                break;
            }
        }
        if (from > 0) {
            d.entries = d.entries.slice(from);
            d.truncated = true;
        }
    }
    writeJson(diagFile(id, ver), d);
};

/** a page load starts over, so what an earlier load captured never masks this one */
export const startDiag = (id: string, ver: string) => {
    const d = VER_RE.test(ver) ? readDiag(id, ver) : undefined;
    if (d?.loaded) {
        writeJson(diagFile(id, ver), { ...d, entries: [], truncated: false, loaded: false });
    }
};

// the one local person

export const me = () => {
    const name = env('USER') ?? userInfo().username;
    const b = createHash('sha256').update(`local:${name}`).digest('base64url').replace(/-/g, '_');
    return { id: `u_${b.slice(0, 22)}`, name };
};

export const size = (file: string) => statSync(file).size;
