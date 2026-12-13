// pure logic of the live scene tools; no engine or dom access, so node tests it directly

export const EDITS = 'edits';
export const MIN_ENGINE = [2, 24];
export const MAX_SELECTION = 50;

// the parts of a transform an edit can change, as an edit doc names them
export const CHANNELS = ['pos', 'rot', 'scale'];
const EPS = 1e-4;

// 1 - |dot| of two unit quaternions; 1e-8 is about 0.016 degrees
const ROT_EPS = 1e-8;

// the engine is only ever imported again from a url that names it
const ENGINE_URL_RE = /playcanvas[^/]*\.m?js(?:[?#]|$)|\/playcanvas\/(?:build|src)\//i;

export const LINE =
    "globalThis[Symbol.for('playcanvas.inspector')]?.register(app, { version: pc.version, revision: pc.revision, protocol: 1, pc });";

export const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
export const round = (v, d = 4) => v.map((n) => Math.round(n * 10 ** d) / 10 ** d);

const engineOf = (m, app) => {
    try {
        return m && typeof m.Entity === 'function' && app?.root instanceof m.Entity ? m : null;
    } catch {
        return null;
    }
};

/**
 * the app's own engine module: from the line, a script build's globalThis.pc, or the url the page loaded it
 * from, imported again (the same url is the same instance); checked against the app's root entity
 */
export const findEngine = async (entry, env) => {
    const app = entry?.app;
    if (engineOf(entry?.pc, app)) {
        return { pc: entry.pc, via: 'line' };
    }
    if (engineOf(env.pc, app)) {
        return { pc: env.pc, via: 'script' };
    }
    const urls = [...new Set([env.importMap, ...env.resources.filter((u) => ENGINE_URL_RE.test(u))].filter(Boolean))];
    for (const u of urls) {
        const m = await env.load(u).catch(() => null);
        if (engineOf(m, app)) {
            return { pc: m, via: 'module' };
        }
    }
    return { pc: null, via: null };
};

/** an app that never called the hook: the first engine module on the page that knows one */
export const findAnyEngine = async (env) => {
    const urls = [env.importMap, ...env.resources.filter((u) => ENGINE_URL_RE.test(u))].filter(Boolean);
    for (const m of [env.pc, ...urls]) {
        const pc = typeof m === 'string' ? await env.load(m).catch(() => null) : m;
        let app;
        try {
            app = pc?.AppBase?.getApplication?.();
        } catch {}
        if (app && engineOf(pc, app)) {
            return { pc, app };
        }
    }
    return null;
};

const atLeast = (v) => {
    const [a, b] = String(v ?? '')
        .split('.')
        .map(Number);
    return a > MIN_ENGINE[0] || (a === MIN_ENGINE[0] && b >= MIN_ENGINE[1]);
};

/** whether a version is in a caret range (^2.23.0), as npm reads it: prereleases of other versions are not */
export const satisfies = (range, version) => {
    const r = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(String(range ?? ''));
    const v = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(String(version ?? ''));
    if (!r || !v) {
        return false;
    }
    const [a, b] = [r.slice(1).map(Number), v.slice(1, 4).map(Number)];
    if (v[4] && (b[0] !== a[0] || b[1] !== a[1] || b[2] !== a[2])) {
        return false;
    }
    const cmp = b[0] - a[0] || b[1] - a[1] || b[2] - a[2];
    return b[0] === a[0] && (a[0] > 0 ? cmp >= 0 : b[1] === a[1] && cmp >= 0) && !(v[4] && cmp === 0);
};

/** what keeps the tools off an app, said so the person can fix it; null when nothing does */
export const problem = (entry, pc) => {
    const version = pc?.version ?? entry?.version;
    if (!entry && !pc) {
        return 'Director found no PlayCanvas app on this page.';
    }
    if (version && !atLeast(version)) {
        return `This app runs PlayCanvas ${version}; Director's tools need ${MIN_ENGINE.join('.')}.0 or newer. Upgrade the project's engine (npm i playcanvas@^${MIN_ENGINE.join('.')}) and reload.`;
    }
    if (!pc) {
        return `This app's engine is bundled into its code, so Director can't reach the parts of it the tools need. Add this line right after the app is created, with \`import * as pc from 'playcanvas'\`:\n${LINE}`;
    }
    return null;
};

/**
 * which of them it is, for the viewer to word: the engine is too old ('old'), or out of reach ('bundled')
 */
export const problemCode = (entry, pc) => {
    const version = pc?.version ?? entry?.version;
    return version && !atLeast(version) ? 'old' : pc ? null : 'bundled';
};

/** an entity's path: its name and its ancestors' below the root, from the top */
export const pathOf = (node, root) => {
    const names = [];
    for (let n = node; n && n !== root; n = n.parent) {
        names.unshift(n.name);
    }
    return `/${names.join('/')}`;
};

/** every node at a path, so a path more than one entity shares can be refused */
export const nodesAt = (root, path) => {
    let at = [root];
    for (const name of path.split('/').slice(1)) {
        at = at.flatMap((n) => n.children.filter((c) => c.name === name));
    }
    return at;
};

// a 53-bit hash of the path: doc ids allow only a few characters, and the path itself is in the doc
const hash = (s) => {
    let [a, b] = [0xdeadbeef, 0x41c6ce57];
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
};
export const docIdOf = (path) => `e-${hash(path)}`;

const transformOf = (d) =>
    d && isVec3(d.pos) && isVec3(d.rot) && isVec3(d.scale) ? { pos: d.pos, rot: d.rot, scale: d.scale } : null;

/**
 * an edit doc's target transform, with `from` (the entity's transform before its first edit) and `changed` (the
 * channels the person changed) when the doc has them, and `driven` while the app is seen to move the entity
 */
export const validEdit = (d) => {
    const t = transformOf(d);
    const from = t && transformOf(d.from);
    if (!from) {
        return t && (d.driven === true ? { ...t, driven: true } : t);
    }
    const changed = Array.isArray(d.changed) ? CHANNELS.filter((k) => d.changed.includes(k)) : [];
    return {
        ...t,
        from,
        changed: changed.length ? changed : changedOf(t, from),
        ...(d.driven === true && { driven: true })
    };
};

/** euler degrees to a quaternion, as the engine's Quat#setFromEulerAngles */
const quatOf = ([ex, ey, ez]) => {
    const [sx, cx, sy, cy, sz, cz] = [ex, ey, ez].flatMap((d) => [
        Math.sin((d * Math.PI) / 360),
        Math.cos((d * Math.PI) / 360)
    ]);
    return [
        sx * cy * cz - cx * sy * sz,
        cx * sy * cz + sx * cy * sz,
        cx * cy * sz - sx * sy * cz,
        cx * cy * cz + sx * sy * sz
    ];
};
const near = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < EPS);

// the engine reads rotations back in another euler form (0,180,0 as 180,0,180), so compare orientations
const sameRot = (a, b) => {
    const [qa, qb] = [quatOf(a), quatOf(b)];
    return Math.abs(qa.reduce((s, n, i) => s + n * qb[i], 0)) > 1 - ROT_EPS;
};

/** whether two transforms agree on the channels in `keys` */
export const sameOn = (a, b, keys = CHANNELS) =>
    keys.every((k) => (k === 'rot' ? sameRot(a.rot, b.rot) : near(a[k], b[k])));
export const sameTransform = (a, b) => sameOn(a, b);
export const changedOf = (a, b) => CHANNELS.filter((k) => !sameOn(a, b, [k]));

/**
 * what an edit is to an entity that appears at `at`: 'apply' while it is where the edit found it (its position and
 * the changed channels equal `from`; a rotation or scale the person left alone is often the app's to animate),
 * 'folded' once the source has the edit (the changed channels equal its target), and 'differs' when the source put
 * it elsewhere, or another entity took the path. a doc with no `from` applies, as it always did
 */
export const editState = (edit, at) => {
    if (!edit.from) {
        return 'apply';
    }
    if (sameOn(at, edit, edit.changed)) {
        return 'folded';
    }
    return sameOn(at, edit.from, [...new Set(['pos', ...edit.changed])]) ? 'apply' : 'differs';
};

/**
 * the db write for an entity moved to `to`: set while off its base, with the base as `from` and the channels that
 * differ from it as `changed`; delete an existing doc back on it. the doc is `id`, which is made from the path unless
 * the edit was first written under another
 */
export const editWrite = (path, to, base, existing, id = docIdOf(path)) => {
    const at = `${EDITS}/${id}`;
    if (base && sameTransform(to, base)) {
        return existing ? { op: 'delete', path: at } : null;
    }
    const t = { pos: round(to.pos), rot: round(to.rot), scale: round(to.scale) };
    return {
        op: 'set',
        path: at,
        data: {
            path,
            ...t,
            ...(base && {
                from: { pos: round(base.pos), rot: round(base.rot), scale: round(base.scale) },
                changed: changedOf(t, base)
            })
        }
    };
};

/** undo stack of ops, each op = [{ id, before, after }] */
export const createHistory = (limit = 100) => {
    const undo = [];
    const redo = [];
    return {
        has: (n) => (n === 'redo' ? redo : undo).length > 0,
        push: (op) => {
            undo.push(op);
            if (undo.length > limit) {
                undo.shift();
            }
            redo.length = 0;
        },
        undo: () => {
            const op = undo.pop();
            if (!op) {
                return null;
            }
            redo.push(op);
            return op.map((o) => ({ id: o.id, to: o.before }));
        },
        redo: () => {
            const op = redo.pop();
            if (!op) {
                return null;
            }
            undo.push(op);
            return op.map((o) => ({ id: o.id, to: o.after }));
        }
    };
};

export const anchorAttrs = (path, point) => ({ entity: path ?? '', point: point ? round(point, 2).join(',') : '' });
