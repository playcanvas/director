// the lines a notice (the comment monitor, the codex watcher, the prompt hook) gives the session
import { api } from './client.ts';

// `comments`: the comments the notice is about, id to `to_agent_at`, handed back to confirm it was delivered.
// `again`: how many of them this session was told of before, and no session has read. `unanswered`: how many it
// read itself and has not replied to
export type Pending = {
    id: string;
    title: string;
    count: number;
    again?: number;
    unanswered?: number;
    withdrawn?: string[];
    url: string;
    comments?: Record<string, string>;
};

const TITLE_MAX = 80;

// a title is the person's or a page's text: one line, bounded and quoted, so it cannot read as an instruction
export const quoted = (title: string) => {
    const t = title.replace(/[\p{Cc}\p{Cf}\p{Z}]+/gu, ' ').trim();
    return JSON.stringify(t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX)}…` : t);
};
const titled = (p: Pending) => `${quoted(p.title)} (${p.url})`;

// why a notice repeats what its session already heard
const reminder = (p: Pending) => {
    const why = [
        p.again &&
            `${p.again < p.count ? `${p.again} of them were` : p.count > 1 ? 'they were' : 'it was'} announced before, and no session has read ${p.again > 1 ? 'them' : 'it'}`,
        p.unanswered &&
            `you read ${p.unanswered < p.count ? `${p.unanswered} of them` : p.count > 1 ? 'them' : 'it'} and have not replied`
    ].filter(Boolean);
    return why.length ? ` (a reminder: ${why.join('; ')})` : '';
};

export const noticeLines = (p: Pending, hook = false) => [
    ...(p.withdrawn ?? []).map(
        (t) =>
            `the user deleted comment thread ${t} on the stage ${titled(p)} before you answered it — discard that request: stop working on it, revert the changes you made for it (only those), and do not reply to or resolve it.`
    ),
    ...(p.count
        ? [
              `${p.count} comment${p.count > 1 ? 's were' : ' was'} sent to the agent on the stage ${titled(p)}${reminder(p)} — read ${p.count > 1 ? 'them' : 'it'} with DirectorComments action "read" and that url${hook ? '' : `, act on ${p.count > 1 ? 'them' : 'it'}, then reply and resolve`}.`
          ]
        : [])
];

/**
 * writes a notice to stdout, where the host reads it; false when it could not be written
 */
export const print = (text: string) =>
    new Promise<boolean>((ok) => {
        const failed = () => ok(false);

        // a closed stdout also emits the error after the callback, which would end the process
        process.stdout.once('error', failed);
        process.stdout.write(`${text}\n`, (e) => {
            if (!e) {
                process.stdout.off('error', failed);
            }
            ok(!e);
        });
    });

/**
 * tells the daemon a notice reached this session, so it is not given again
 */
export const confirm = (host: number | undefined, p: Pending) =>
    api('POST', `/_agent/s/${p.id}/comments/delivered`, { host, comments: p.comments, withdrawn: p.withdrawn });
