import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

import { HOME, UUID_RE } from '../constants.ts';

export type Block = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type Result = { content: Block[]; isError?: boolean };

export const text = (t: string, isError = false): Result => ({
    content: [{ type: 'text', text: t }],
    ...(isError && { isError })
});

/** an input problem the model can fix; the tool returns it as an error result */
export class InputError extends Error {}

// annotated so a call narrows like a throw: `if (!i.url) bad(...)` leaves i.url a string
export const bad: (msg: string) => never = (msg) => {
    throw new InputError(msg);
};

// per-process, so per agent session: which stages this conversation published or read
export const session = {
    byPath: new Map<string, string>(),
    seen: new Map<string, string>(),
    // stages whose comments this session read; with `seen`, the ones it reports to the daemon as linked
    linked: new Set<string>(),
    // the claude or codex process this server runs under, which keys what the session was told
    host: undefined as number | undefined,
    last: undefined as { id: string; ver: string } | undefined,
    previewed: new Set<string>(),
    // the stages whose comments this session read, and per stage the notes a read gave (`<id> <note>`)
    guided: new Set<string>(),
    watchAdvised: false
};

export const nonce = () => randomUUID().slice(0, 8);

// codex runs plugin mcp servers from the plugin folder and tells them nothing about the
// workspace, so there the working directory is unknown
const PLUGIN_ROOT = resolve(import.meta.dirname, '..', '..');
const NO_CWD = !process.env.CLAUDE_PROJECT_DIR && resolve(process.cwd()) === PLUGIN_ROOT;
export const CWD = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();

// reported to the daemon, which links the session to the live stages of projects under it
export const SESSION_CWD = NO_CWD ? undefined : CWD;
export const abs = (p: string, root?: string) => {
    if (isAbsolute(p)) {
        return resolve(p);
    }
    if (!root && NO_CWD) {
        bad(`${p}: pass an absolute path — this host does not tell the Director server its working directory`);
    }
    return resolve(root ?? CWD, p);
};

// supporting-file sources must sit under the working directory or a scratch/temp dir
const ALLOWED_ROOTS = [NO_CWD ? homedir() : CWD, tmpdir(), '/tmp', '/private/tmp', '/private/var/folders', HOME].map(
    (p) => resolve(p)
);
export const allowedSource = (p: string) => ALLOWED_ROOTS.some((r) => p === r || p.startsWith(r + sep));

export const idOf = (url: string) => {
    const m =
        url.match(/\/stage\/([0-9a-f-]{36})/) ??
        url.match(/^https?:\/\/([0-9a-f-]{36})\.localhost/) ??
        url.match(/^([0-9a-f-]{36})$/);
    if (!m || !UUID_RE.test(m[1])) {
        bad(
            `not a stage URL: ${url} — to update an existing stage pass its …/stage/<uuid> link (action: "list" shows them); to publish a new one, omit \`url\``
        );
    }
    return m![1];
};

/** a link to a stage itself, rather than to a project's dev server */
export const isStageUrl = (url: string) =>
    /\/stage\/[0-9a-f-]{36}/.test(url) || /^https?:\/\/[0-9a-f-]{36}\.localhost/.test(url) || UUID_RE.test(url);

export const readsDir = (id: string) => join(HOME, 'reads', id);

// the comment watch is the plugin's director-comments monitor, which claude code starts when director-design
// loads: each line the script prints wakes the session. monitors.json repeats it per skill
// name, bare and plugin-qualified, since a trigger matches the name the skill was invoked by. WATCH_CMD is the manual fallback
const env = ['DIRECTOR_DIR', 'DIRECTOR_PORT']
    .filter((k) => process.env[k])
    .map((k) => `${k}=${JSON.stringify(process.env[k])} `)
    .join('');
export const WATCH_CMD = `${env}node ${JSON.stringify(join(import.meta.dirname, '..', '..', 'scripts', 'run.mjs'))} watch-comments.ts`;
export const watchHowTo = () =>
    `this plugin's director-comments monitor, which Claude Code starts on its own the first time the director-design skill loads in a session — load it if this session has not. Each line it prints means the user sent comments to the agent: read them with DirectorComments action "read" and the url it names, make the change, then reply and resolve. Do not start a second Monitor for it; only if the user says comments they sent to the agent are not arriving, call the Monitor tool with command \`${WATCH_CMD}\`, description "stage comments sent to the agent" and timeout_ms 3600000, and re-arm it the same way whenever it expires. In Codex there is no monitor and nothing to start: the plugin's prompt hook runs a watcher that sends them to this session as queued messages`;

export const fmtBytes = (n: number) =>
    n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${(n / 1024).toFixed(1)}KB` : `${n} bytes`;

/** wraps content others wrote in the original's data-not-instructions fence */
export const fence = (label: string, note: string, body: string) => {
    const n = nonce();
    return `=== BEGIN ${label} ${n} — ${note} ===\n${body}\n=== END ${label} ${n} ===`;
};
