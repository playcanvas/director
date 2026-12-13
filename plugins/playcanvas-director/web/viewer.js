// viewer shell: the gallery at /stages and one stage at /stage/<id>.
// the stage runs in a sandboxed frame on its own origin; everything it sends is untrusted.
import { COUNT_MAX, PATHS_MAX, REASONS, STATUS, TOOLS, tidy, worded } from './live/words.mjs';

const THEME_KEY = 'director.theme';
const SEND_KEY = 'director.send';
// the new-comment box: px from its anchor point and the page edges
const DRAFT_GAP = 8;
// a drawn area's capture or an attached image, as a data: url; the daemon caps the decoded bytes at 1 MB
const IMAGE_MAX_CHARS = 1398000;
// images attached to one comment, and the longest edge they are scaled to (what the model reads in full)
const ATTACH_MAX = 4;
const ATTACH_EDGE = 1568;
// reload this long after a thread's working window ends
const STATUS_SLACK_MS = 500;
// the agent-resolved threads the viewer has looked at, per stage
const SEEN_KEY = 'director.seen';
// a toast shows this long; an error or a longer notice, long enough to read
const TOAST_MS = 2800;
const TOAST_LONG_MS = 8000;
const TOAST_OUT_MS = 400;

// the gallery asks again this often for which stages' servers run
const GALLERY_POLL_MS = 5000;

// this many toasts show at once: a new one past that takes the oldest away
const TOAST_MAX = 3;
// the agent replies the viewer has had in view, per stage: each thread with its last one
const READ_KEY = 'director.read';
// the first visit's hint: '2' once the person paused, '1' once it is over (dismissed, or they selected or commented)
const HINT_KEY = 'director.hint';
// the daemon's event stream in error this long means it stopped
const DOWN_MS = 3000;
// whether what is sent to the agent asks it to propose its change and wait for approval
const REVIEW_KEY = 'director.review';
const REVIEW_TIP =
    'Review first: the agent says what it would change and waits for your approval before it writes any file';
const APPROVE = 'Approved: go ahead.';
// the Apply request no edit has changed since, per stage
const APPLIED_KEY = 'director.applied';

// a window this wide or less shows a sidebar as a sheet over the bottom (the css's breakpoint), one at a time
const SHEET_W = 760;
const OFFLINE = 'Director isn’t running. Ask your agent to open a stage to start it again; this page then reconnects.';
// a live page that mounts no scene tools this long after it loads is told so
const LOST_MS = 4000;
const NO_APP =
    'No PlayCanvas app found on this page yet, so there are no scene tools. They appear once it creates an app on engine 2.24 or newer; comments work meanwhile.';
const THREW_TIP =
    'Uncaught errors since this page loaded. Ask your agent to check the stage: it can read them. This clears on the next load.';
const PANEL_KEY = 'director.panel';
const PANEL_W_KEY = 'director.panel-width';
const INSPECTOR_W_KEY = 'director.inspector-width';
// a sidebar's width while dragged, px: its least, the least it leaves the frame, and an arrow key's step
const PANEL_MIN = 280;
const FRAME_MIN = 320;
const PANEL_STEP = 16;
const THEMES = ['system', 'light', 'dark'];
// the devices a page can be shown at, in CSS px portrait; responsive fills the space
const DEVICES = [
    { id: 'responsive', label: 'Responsive' },
    // snapchat shows a web lens in portrait only
    { id: 'lens', label: 'Snapchat Web Lens', w: 360, h: 640, portrait: true },
    { id: 'iphone', label: 'iPhone', w: 390, h: 844 },
    { id: 'android', label: 'Android', w: 412, h: 915 },
    { id: 'ipad', label: 'iPad', w: 820, h: 1180 }
];
const DEVICE_KEY = 'director.device';

// snapchat's own controls over a web lens, measured from iphone 17 pro screenshots of the camera preview (920x1634,
// 9:16): faint icons drawn over the frame rather than into the page, to lay a lens out around. in the carousel the
// lens is live in the camera, under snapchat's camera and lens controls; full screen, only its close button shows
const LENS_ICONS = {
    profile: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2|M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
    search: 'M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0|m21 21-4.3-4.3',
    friend: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0|M19 8v6|M22 11h-6',
    flip: 'm17 2 4 4-4 4|M3 11v-1a4 4 0 0 1 4-4h14|m7 22-4-4 4-4|M21 13v1a4 4 0 0 1-4 4H3',
    music: 'M9 18V5l12-2v13|M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0|M15 16a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    more: 'm6 9 6 6 6-6',
    lens: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0|M8 14s1.5 2 4 2 4-2 4-2|M9 9h.01|M15 9h.01',
    heart: 'M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z',
    share: 'm15 14 5-5-5-5|M4 20v-7a4 4 0 0 1 4-4h12',
    views: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7|M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    create: 'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7|M16 5h6|M19 2v6',
    close: 'M18 6 6 18|m6 6 12 12'
};
// [x, y, icon size, icon, radius of the bubble it sits on]
const lensGuides = (controls, extra = '') => `<svg viewBox="0 0 920 1634" preserveAspectRatio="none">
    ${controls
        .map(
            ([x, y, size, name, r]) =>
                `${r ? `<circle class="bubble" cx="${x}" cy="${y}" r="${r}"/>` : ''}${
                    name
                        ? `<g class="icon" transform="translate(${x - size / 2} ${y - size / 2}) scale(${size / 24})">${LENS_ICONS[
                              name
                          ]
                              .split('|')
                              .map((d) => `<path d="${d}"/>`)
                              .join('')}</g>`
                        : ''
                }`
        )
        .join('')}${extra}
</svg>`;
const LENS_GUIDES = {
    carousel: lensGuides(
        [
            [64, 57, 56, 'profile', 45],
            [173, 57, 50, 'search'],
            [745, 57, 50, 'friend'],
            [856, 57, 50, 'flip'],
            [856, 148, 46, 'music'],
            [856, 240, 40, 'more', 30],
            [64, 174, 50, 'lens', 45],
            [64, 282, 46, 'heart'],
            [64, 374, 46, 'share'],
            [64, 466, 46, 'views'],
            [7, 1415, 0, '', 57],
            [144, 1415, 56, 'lens', 57],
            [281, 1415, 56, 'lens', 57],
            [460, 1415, 64, 'lens', 80],
            [638, 1415, 56, 'lens', 57],
            [775, 1415, 56, 'lens', 57],
            [900, 1415, 56, 'lens', 57],
            [64, 1560, 52, 'create'],
            [856, 1560, 52, 'lens']
        ],
        `<text x="64" y="510" class="small">28k</text>
    <circle class="ring" cx="460" cy="1415" r="92"/>
    <rect class="bubble" x="358" y="1530" width="204" height="76" rx="38"/>
    <text x="270" y="1568">Recents</text><text x="460" y="1568">Favourites</text><text x="697" y="1568">Create with AI</text>`
    ),
    full: lensGuides([[72, 73, 52, 'close']])
};
const SNAP_VIEWS = [
    ['carousel', 'In the carousel'],
    ['full', 'Full screen'],
    ['off', 'None']
];
// px around a device frame, and the strip under it for its size
const DEVICE_PAD = 16;
const DEVICE_LABEL = 24;
const THEME_ICON = { system: 'system', light: 'sun', dark: 'moon' };
const ANCHOR_RE = /^#[A-Za-z0-9._~-]{1,200}$/;
const INSIDE_MAX = 16;
// the header's presence circle: whether an agent session linked to this stage is there to hear comments, and what
// a comment sent to the agent is told
const PRESENCE = {
    watching: ['Agent is watching', 'Comments you send to the agent reach its session right away.', 'Sent to Agent'],
    open: [
        'Agent session open, not watching',
        'Comments you send to the agent reach it with your next message there.',
        'Sent to Agent: it arrives with your next message in the session'
    ],
    none: [
        'No agent session',
        'Paste this stage’s URL into an agent session to link it; comments you send to the agent wait until then.',
        'Queued for the agent: no session is linked. Paste this stage’s URL into one to link it'
    ]
};
const SANDBOX =
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-pointer-lock';
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
    back: 'M15 18l-6-6 6-6',
    external: 'M14 4h6v6|M20 4l-9 9|M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    comment: 'M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z',
    panel: 'M4 5h16v14H4z|M15 5v14',
    stats: 'M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2',
    inspect: 'M21 12h-8M21 6H8M21 18h-8M3 6v4c0 1.1.9 2 2 2h3M3 10v6c0 1.1.9 2 2 2h3',

    // the scene tools of a live app
    play: 'M6 4v16l14-8z',
    pause: 'M7 4v16M17 4v16',
    step: 'M5 4v16l10-8z|M19 4v16',
    focus: 'M3 7V5a2 2 0 0 1 2-2h2|M17 3h2a2 2 0 0 1 2 2v2|M21 17v2a2 2 0 0 1-2 2h-2|M7 21H5a2 2 0 0 1-2-2v-2|M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    view: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z|M16 13l5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5',
    translate: 'M12 2v20M2 12h20m-7 7-3 3-3-3m10-10 3 3-3 3M9 5l3-3 3 3M5 15l-3-3 3-3',
    rotate: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8|M21 3v5h-5',
    scale: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
    world: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20|M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20',
    local: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z|m3.3 7 8.7 5 8.7-5M12 22V12',
    snap: 'm6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15|m5 8 4 4m3 3 4 4',
    grid: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z|M3 9h18|M3 15h18|M9 3v18|M15 3v18',
    ui: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z|M2 8h20|M6 4v4|M10 4v4',
    undo: 'M9 14 4 9l5-5|M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
    redo: 'm15 14 5-5-5-5|M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
    apply: 'M18 6 7 17l-5-5|m22 10-7.5 7.5L13 16',
    sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z|M12 2.5v2|M12 19.5v2|M5.3 5.3l1.4 1.4|M17.3 17.3l1.4 1.4|M2.5 12h2|M19.5 12h2|M5.3 18.7l1.4-1.4|M17.3 6.7l1.4-1.4',
    moon: 'M20 13.5A8 8 0 1 1 10.5 4a6.5 6.5 0 0 0 9.5 9.5z',
    system: 'M4 5h16v11H4z|M9 20h6|M12 16v4',
    trash: 'M4 7h16|M10 11v6|M14 11v6|M6 7l1 13h10l1-13|M9 7V4h6v3',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    close: 'M6 6l12 12|M18 6L6 18',
    reopen: 'M4 12a8 8 0 1 0 2.4-5.7L4 8.5|M4 4v4.5h4.5',
    reply: 'M9 14l-5-5 5-5|M4 9h10a6 6 0 0 1 6 6v4',
    image: 'M16 5h6|M19 2v6|M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5|m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21|M7 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    agent: 'M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z|M18.5 16v4|M16.5 18h4',
    logo: 'M6.68 0.54L17.29 6.7L6.68 12.85L6.68 9.77L11.93 6.7L6.68 3.62z|M17.29 9.87L6.68 16.03L17.29 22.18L17.29 19.1L12.04 16.03L17.29 12.95z'
};

// the scene tools' buttons in their groups, by the ids the frame reports; a toggle's icons are [off, on]
const TOOL_GROUPS = [
    ['play', 'step'],
    ['focus', 'view'],
    ['translate', 'rotate', 'scale'],
    ['space', 'snap', 'grid', 'ui'],
    ['undo', 'redo'],
    ['discard', 'send']
];
const TOOL_ICONS = { play: ['play', 'pause'], space: ['world', 'local'], send: ['apply'], discard: ['trash'] };

// the characters a selection's path keeps when the strip is short of room
const SEL_KEEP = 8;

// the most paths a selection reports (the scene tools' MAX_SELECTION), and the most parts a status has: one thing
// said, or one for each way an edit is not simply applied
const SEL_MAX = 50;
const STATUS_PARTS = 4;

// the status of an edit cleared elsewhere says it was the agent when the daemon said so within this long
const CLEARED_MS = 10000;

// what keeps the scene tools off a live app, worded here: the frame only names which, and its engine's version
const ENGINE_RE = /^\d+\.\d+\.\d+[\w.-]{0,20}$/;
const PROBLEMS = {
    old: (v) =>
        `This app runs PlayCanvas ${v}; Director's tools need 2.24.0 or newer. Upgrade the project's engine (npm i playcanvas@^2.24) and reload.`,
    bundled: () =>
        "This app's engine is bundled into its code, so Director can't reach the parts of it the tools need. Add this line right after the app is created, with `import * as pc from 'playcanvas'`:\nglobalThis[Symbol.for('playcanvas.inspector')]?.register(app, { version: pc.version, revision: pc.revision, protocol: 1, pc });"
};

// any other text of the frame's is shown as the page's, this much of it
const PAGE_TEXT_MAX = 200;

// the scene tools' own keys, passed on to a paused app while the viewer has the keyboard: bare, and Z with ⌘ or Ctrl
const EDIT_KEYS = /^(Digit[123]|Key[FGUXWASDQE]|Bracket(Left|Right)|Escape)$/;

// a 3d anchor's snippet is the canvas tag carrying its entity path, or its camera for a drawn area
const ENTITY_RE = /^<canvas data-entity="([^"]*)/;
const AREA_RE = /^<canvas data-camera=/;
const SMOOTH = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

// the frame's play and step keys (Unity's), passed on when the viewer has the keyboard
const MAC = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');

// what a first visit to a live app is told, in its tools strip; short of room, the second part goes first. and once
// paused, until something is selected
const HINT = [
    `Pause (${MAC ? '⌘P' : 'Ctrl+P'}) to move things, or press C to comment.`,
    ' Apply sends your changes to the agent.'
];
const HINT_NEXT = 'Click an entity to select it, then drag the gizmo';

const root = document.documentElement;
const theme = () => {
    const t = localStorage.getItem(THEME_KEY);
    return THEMES.includes(t) ? t : 'system';
};
const applyTheme = (t) => (t === 'system' ? delete root.dataset.theme : (root.dataset.theme = t));
applyTheme(theme());

const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) {
            continue;
        }
        if (k === 'class') {
            el.className = v;
        } else if (k.startsWith('on')) {
            el.addEventListener(k.slice(2), v);
        } else if (k === 'value' || k === 'checked' || k === 'disabled') {
            el[k] = v;
        } else {
            el.setAttribute(k, v === true ? '' : String(v));
        }
    }
    el.append(...kids.flat(9).filter((x) => x != null && x !== false));
    return el;
};

const icon = (name) => {
    const s = document.createElementNS(SVG_NS, 'svg');

    // the playcanvas mark is filled; every other icon is a stroke
    const paint =
        name === 'logo'
            ? { fill: 'currentColor' }
            : {
                  fill: 'none',
                  stroke: 'currentColor',
                  'stroke-width': 1.75,
                  'stroke-linecap': 'round',
                  'stroke-linejoin': 'round'
              };
    for (const [k, v] of Object.entries({
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        ...paint,
        'aria-hidden': 'true'
    })) {
        s.setAttribute(k, v);
    }
    for (const d of ICONS[name].split('|')) {
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', d);
        s.append(p);
    }
    return s;
};

const ago = (iso) => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (!Number.isFinite(s)) {
        return '';
    }
    if (s < 45) {
        return 'just now';
    }
    if (s < 3600) {
        return `${Math.max(1, Math.round(s / 60))}m ago`;
    }
    if (s < 86400) {
        return `${Math.round(s / 3600)}h ago`;
    }
    if (s < 7 * 86400) {
        return `${Math.round(s / 86400)}d ago`;
    }
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
    });
};
const time = (iso) => h('time', { datetime: iso, title: new Date(iso).toLocaleString(), 'data-ago': true }, ago(iso));
setInterval(() => document.querySelectorAll('time[data-ago]').forEach((t) => (t.textContent = ago(t.dateTime))), 30000);

const tryCatch = (p) =>
    p.then(
        (r) => [null, r],
        (e) => [e]
    );
const api = async (path, method = 'GET', body) => {
    const r = await fetch(path, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body && JSON.stringify(body)
    });
    if (!r.ok) {
        throw new Error((await r.text()) || `${r.status} ${r.statusText}`);
    }
    return r.json();
};

// an image file as a webp (jpeg where the browser can't encode webp) data: url, scaled and compressed under the daemon's cap
const fit = async (file) => {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, ATTACH_EDGE / Math.max(bmp.width, bmp.height));
    const c = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    for (const q of [0.92, 0.8, 0.65, 0.5]) {
        const webp = c.toDataURL('image/webp', q);
        const url = webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', q);
        if (url.length <= IMAGE_MAX_CHARS) {
            return url;
        }
    }
    throw new Error('too large');
};

// an error, or a notice of any other kind, stays long enough to read
const toast = (msg, kind) => {
    const t = h('div', { class: `toast${kind ? ` ${kind}` : ''}`, role: kind === 'error' ? 'alert' : 'status' }, msg);
    const ms = kind ? TOAST_LONG_MS : TOAST_MS;
    const box = document.getElementById('toasts');

    // centred over the app, clear of the sidebars beside it
    const col = document.querySelector('.frame-col')?.getBoundingClientRect();
    box.style.left = col ? `${col.left + col.width / 2}px` : '';
    box.style.maxWidth = col ? `${col.width - 32}px` : '';
    box.append(t);

    // the oldest go first, but for the newest error, which stays its time
    const live = [...box.querySelectorAll('.toast:not(.out)')];
    const kept = live.findLast((x) => x.classList.contains('error'));
    for (const x of live.filter((x) => x !== kept).slice(0, Math.max(0, live.length - TOAST_MAX))) {
        x.remove();
    }
    setTimeout(() => t.classList.add('out'), ms);
    setTimeout(() => t.remove(), ms + TOAST_OUT_MS);
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const debounce = (fn, ms) => {
    let t;
    return () => (clearTimeout(t), (t = setTimeout(fn, ms)));
};

const themePicker = (onChange) => {
    const set = (t) => {
        localStorage.setItem(THEME_KEY, t);
        applyTheme(t);
        render();
        onChange?.(t);
    };
    const btns = THEMES.map((t) =>
        h(
            'button',
            {
                type: 'button',
                class: 'seg-btn',
                title: `${t[0].toUpperCase()}${t.slice(1)} theme`,
                'aria-label': `${t} theme`,
                onclick: () => set(t)
            },
            icon(THEME_ICON[t])
        )
    );

    // a narrow window has room for one button, which steps through the themes
    const after = () => THEMES[(THEMES.indexOf(theme()) + 1) % THEMES.length];
    const cycle = h('button', { type: 'button', class: 'seg-btn cycle', onclick: () => set(after()) });
    const render = () => {
        btns.forEach((b, i) => b.setAttribute('aria-pressed', String(theme() === THEMES[i])));
        cycle.replaceChildren(icon(THEME_ICON[theme()]));
        cycle.removeAttribute('data-tip');
        cycle.title = `Theme: ${theme()}. Switch to ${after()}`;
        cycle.setAttribute('aria-label', cycle.title);
    };
    render();
    return h('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' }, btns, cycle);
};

const notice = (title, text, link) =>
    h(
        'div',
        { class: 'notice' },
        h('h2', {}, title),
        text && h('p', {}, text),
        link && h('a', { class: 'btn', href: '/stages' }, 'All stages')
    );

// a strip under the header while the daemon's event stream is down; `set` hears it stop and come back
const offline = (es, set) => {
    const strip = h('div', { class: 'offline', role: 'alert', hidden: true }, OFFLINE);
    let timer = 0;
    const turn = (on) => {
        clearTimeout(timer);
        timer = 0;
        if (strip.hidden === on) {
            strip.hidden = !on;
            set(on);
        }
    };
    es.addEventListener('error', () => (timer ||= setTimeout(turn, DOWN_MS, true)));
    es.addEventListener('open', () => turn(false));
    return strip;
};

// gallery

const gallery = () => {
    document.title = 'PlayCanvas Director';
    const grid = h('div', { class: 'grid' });
    const count = h('span', { class: 'count' });
    let confirming = null;
    let list = [];

    const card = (a) => {
        const ask = (on) => {
            confirming = on ? a.id : null;
            render();
            document.querySelector(`[data-id="${a.id}"] ${on ? '.btn.ghost' : '.del'}`)?.focus();
        };
        const remove = async () => {
            const [e] = await tryCatch(api(`/api/s/${a.id}`, 'DELETE'));
            if (e) {
                return toast(`Couldn’t delete: ${e.message}`, 'error');
            }
            confirming = null;
            list = list.filter((x) => x.id !== a.id);
            render();
            toast('Stage deleted');
        };
        // a live app is running while its dev server answers, and has no versions of its own
        const state = !a.live ? 'page' : a.state === 'running' ? 'running' : 'stopped';
        const [said, tip, where] = {
            running: ['Running', `Its dev server answers at ${a.at}`, a.at],
            stopped:
                a.state === 'other'
                    ? ['Not running', `Another project's server holds ${a.at}`, `${a.at} in use`]
                    : ['Not running', `Start its dev server at ${a.at} to open it live`, a.at],
            page: ['Page', 'A published page']
        }[state];
        const meta = [
            h('span', { class: 'glyph' }, a.icon || (a.live ? 'app' : 'page')),
            h('span', {}, 'Updated ', time(a.updatedAt)),
            !a.live && h('span', {}, `v${a.seq}`)
        ];
        if (a.openThreads) {
            meta.push(h('span', { class: 'open-count' }, icon('comment'), plural(a.openThreads, 'open comment')));
        }
        return h(
            'article',
            { class: `card${confirming === a.id ? ' confirming' : ''}`, 'data-id': a.id, 'data-state': state },
            h(
                'div',
                { class: 'thumb' },
                a.thumbAt
                    ? h('img', { src: `/api/s/${a.id}/thumb?at=${Math.round(a.thumbAt)}`, alt: '', loading: 'lazy' })
                    : h('span', { class: 'thumb-mark' }, icon('logo')),
                h(
                    'span',
                    { class: 'status', title: tip },
                    h('span', { class: 'light', 'aria-hidden': 'true' }),
                    h('span', { class: 'status-text' }, said)
                )
            ),
            h(
                'div',
                { class: 'card-body' },
                h(
                    'h2',
                    { class: 'card-title' },
                    h('a', { class: 'stretch', href: `/stage/${a.id}` }, a.title || 'Untitled')
                ),
                a.description
                    ? h('p', { class: 'card-desc' }, a.description)
                    : h('p', { class: 'card-desc faint' }, 'No description'),
                where && h('span', { class: 'address' }, where)
            ),
            confirming === a.id
                ? h(
                      'div',
                      { class: 'card-foot confirm', onkeydown: (e) => e.key === 'Escape' && ask(false) },
                      h('span', {}, 'Delete this stage? This can’t be undone.'),
                      h(
                          'span',
                          { class: 'row' },
                          h('button', { type: 'button', class: 'btn ghost', onclick: () => ask(false) }, 'Cancel'),
                          h('button', { type: 'button', class: 'btn danger', onclick: remove }, 'Delete')
                      )
                  )
                : h(
                      'div',
                      { class: 'card-foot' },
                      h('span', { class: 'meta' }, meta),
                      h(
                          'button',
                          {
                              type: 'button',
                              class: 'iconbtn del',
                              title: 'Delete stage',
                              'aria-label': `Delete ${a.title}`,
                              onclick: () => ask(true)
                          },
                          icon('trash')
                      )
                  )
        );
    };

    const render = () => {
        count.textContent = list.length ? String(list.length) : '';
        grid.replaceChildren(
            ...(list.length
                ? list.map(card)
                : [
                      notice(
                          'No stages yet.',
                          'Ask your coding agent for one: “build my desk in 3D”, or “attach Director to my app”. It opens here.'
                      )
                  ])
        );
        grid.classList.toggle('empty', !list.length);
    };

    const load = async () => {
        const [e, r] = await tryCatch(api('/api/stages'));
        if (e) {
            return grid.replaceChildren(notice('Couldn’t load stages', e.message));
        }
        // running stages first, then the newest
        const up = (a) => (a.state === 'running' ? 0 : 1);
        list = r.sort((a, b) => up(a) - up(b) || b.updatedAt.localeCompare(a.updatedAt));
        if (confirming && !list.some((a) => a.id === confirming)) {
            confirming = null;
        }
        render();
    };

    const es = new EventSource('/api/events');
    document.getElementById('app').replaceChildren(
        h(
            'header',
            { class: 'bar' },
            h('div', { class: 'brand' }, h('span', { class: 'logo' }, icon('logo')), h('h1', {}, 'Director'), count),
            h('div', { class: 'spacer' }),
            themePicker()
        ),
        offline(es, (on) => on || load()),
        h('main', { class: 'gallery' }, grid)
    );
    load();
    const refresh = debounce(load, 150);
    for (const ev of ['version', 'comments', 'deleted', 'live', 'thumb']) {
        es.addEventListener(ev, refresh);
    }

    // another project's server taking a port, or leaving it, sends no event
    setInterval(() => document.visibilityState === 'visible' && refresh(), GALLERY_POLL_MS);
};

// viewer

const str = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : undefined);
// where a draft closed with Esc waits: its element and, on a live app, the entity its label names
const draftKey = (a) => `${a.path}\n${a.label}`;

const cleanAnchor = (a) => {
    if (!a || typeof a !== 'object') {
        return undefined;
    }
    const out = { path: str(a.path, 1024), label: str(a.label, 128), snippet: str(a.snippet, 200) };
    const quote = str(a.span && a.span.quote, 512);
    if (quote) {
        out.span = { quote };
    }
    const g = a.region;
    const unit = (v) => typeof v === 'number' && v >= 0 && v <= 1;
    if (!quote && g && [g.x0, g.y0, g.x1, g.y1].every(unit) && g.x0 < g.x1 && g.y0 < g.y1) {
        out.region = { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
        const inside = Array.isArray(a.inside)
            ? a.inside
                  .map((v) => str(v, 200))
                  .filter(Boolean)
                  .slice(0, INSIDE_MAX)
            : [];
        if (inside.length) {
            out.inside = inside;
        }
    }
    if (a.at && unit(a.at.x) && unit(a.at.y)) {
        out.at = { x: a.at.x, y: a.at.y };
    }
    if (
        typeof a.image === 'string' &&
        a.image.length <= IMAGE_MAX_CHARS &&
        /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(a.image)
    ) {
        out.image = a.image;
    }
    return JSON.parse(JSON.stringify(out));
};

// more anchors Shift+clicked into one comment, each cleaned like the first
const ALSO_MAX = 8;
const cleanAlso = (v) =>
    (Array.isArray(v) ? v.slice(0, ALSO_MAX) : [])
        .map((x) => cleanAnchor(x))
        .filter((x) => x?.path)
        .map(({ path, label, snippet, image }) => JSON.parse(JSON.stringify({ path, label, snippet, image })));

// the page reports where a draft's box goes, in its own viewport px
const validAt = (a) =>
    a && Number.isFinite(a.x) && Number.isFinite(a.y) ? { x: a.x, y: a.y, shown: a.shown === true } : null;

// what a frame reports of its scene tools, which the page can post as the frame does: none of it is words to show.
// each tool is off, pressed or hidden, with why by a code; a count is a number; a status is a code with a count; and
// the paths of the selection and of a status are the app's own text, tidied here and drawn as data. the words are
// all in ./live/words.mjs, and what names no tool, reason or status there is dropped
const bounded = (v) => (Number.isInteger(v) && v >= 0 ? Math.min(v, COUNT_MAX) : 0);
const pathsOf = (v, max) =>
    (Array.isArray(v) ? v.slice(0, max) : []).map((p) => tidy(p)).filter((p) => p.startsWith('/'));
const cleanTools = (st) => {
    const all = st && typeof st === 'object' && st.buttons && typeof st.buttons === 'object' ? st.buttons : null;
    return (
        all && {
            buttons: Object.fromEntries(
                Object.keys(TOOLS).map((id) => {
                    const b = all[id] && typeof all[id] === 'object' ? all[id] : {};
                    return [
                        id,
                        {
                            pressed: typeof b.pressed === 'boolean' ? b.pressed : null,
                            disabled: b.disabled === true,
                            hidden: b.hidden === true,
                            why: Object.hasOwn(REASONS, b.why) ? b.why : null
                        }
                    ];
                })
            ),
            edits: bounded(st.edits),
            flagged: st.flagged === true,
            selection: pathsOf(st.selection, SEL_MAX),
            status: (Array.isArray(st.status) ? st.status.slice(0, STATUS_PARTS) : [])
                .filter((x) => x && typeof x === 'object' && Object.hasOwn(STATUS, x.code))
                .map((x) => ({ code: x.code, n: bounded(x.n), paths: pathsOf(x.paths, PATHS_MAX) }))
        }
    );
};

const viewer = async (id) => {
    const app = document.getElementById('app');
    const [err, meta] = await tryCatch(api(`/api/s/${id}`));
    if (err) {
        return app.replaceChildren(notice('Stage not found', 'It may have been deleted.', true));
    }
    const devKey = `${DEVICE_KEY}:${id}`;
    const [dev, orient, zoom, guides] = (localStorage.getItem(devKey) ?? '').split(':');
    const seenKey = `${SEEN_KEY}:${id}`;
    const readKey = `${READ_KEY}:${id}`;
    const appliedKey = `${APPLIED_KEY}:${id}`;

    const S = {
        meta,
        view: null,
        loaded: null,
        latest: meta.ver,
        saving: new Set(),
        threads: [],
        mode: false,
        playing: false,
        panel: localStorage.getItem(PANEL_KEY),
        draft: null,
        draftText: '',
        draftAt: null,
        replies: new Map(),
        draftImages: [],
        replyImages: new Map(),
        active: null,
        confirm: null,
        showResolved: false,
        seen: new Set((localStorage.getItem(seenKey) ?? '').split(',')),
        read: new Map(
            (localStorage.getItem(readKey) ?? '')
                .split(',')
                .filter(Boolean)
                .map((x) => x.split(':'))
        ),
        held: null,

        // text Esc closed a comment box on, by its anchor's path or its thread
        stash: new Map(),
        posting: false,
        offline: false,
        tools: null,
        presence: 'none',
        send: localStorage.getItem(SEND_KEY) !== '0',
        review: localStorage.getItem(REVIEW_KEY) === '1',
        device: DEVICES.some((d) => d.id === dev) ? dev : 'responsive',
        land: orient === 'land',
        fit: zoom === 'fit',
        guides: SNAP_VIEWS.some(([v]) => v === guides) ? guides : 'carousel',

        // where the frame sits in its wrap and its scale, to place the comment box over it
        at: { x: 0, y: 0, s: 1 },
        gone: false
    };
    const hash = ANCHOR_RE.test(location.hash) ? location.hash : '';
    const shown = () => S.view ?? S.meta.ver;

    // what a comment anchors to here, and where: an entity of a live app, an element of a page
    const words = () => (S.meta.live ? ['an entity', 'the app'] : ['an element', 'the page']);
    const seqOf = (ver) => S.meta.versions.find((v) => v.ver === ver)?.seq;

    const frame = h('iframe', {
        title: meta.title,
        sandbox: SANDBOX,
        allow: 'fullscreen; screen-wake-lock',
        referrerpolicy: 'no-referrer'
    });
    const post = (msg) => !S.gone && frame.contentWindow?.postMessage({ da: 1, ...msg }, S.meta.frameOrigin);

    // header

    const title = h('h1', { class: 'title' });
    const picker = h('select', {
        class: 'version',
        'aria-label': 'Version',
        onchange: (e) => ((S.view = e.target.value === S.meta.ver ? null : e.target.value), loadFrame())
    });
    const modeBtn = h(
        'button',
        {
            type: 'button',
            class: 'iconbtn mode',
            'aria-pressed': 'false',
            'aria-keyshortcuts': 'C',
            'aria-label': 'Comment',
            onclick: () => setMode(!S.mode)
        },
        icon('comment'),

        // named in words where there is room, to tell it from the Comments button beside it
        h('span', { class: 'btn-label' }, 'Comment')
    );

    // what the button says it does: the mode on, it ends it; with Director stopped, why it is off
    const nameMode = () => {
        modeBtn.disabled = S.offline && !S.mode;
        modeBtn.setAttribute('aria-pressed', String(S.mode));
        modeBtn.setAttribute('aria-label', S.mode ? 'Done commenting' : 'Comment');
        modeBtn.title = S.mode
            ? 'Done commenting (C or Esc)'
            : `Comment on ${words()[1]} (C): ${S.offline ? 'Director isn’t running' : `${S.playing ? 'pauses the app, then ' : ''}click ${words()[0]} or drag across an area`}`;
    };
    nameMode();
    const countEl = h('span', { class: 'badge-count' });

    // and what the agent did or is doing, to see with the panel shut: a spinner while it works on a thread, and
    // the count of its replies not yet seen
    const busyEl = h('span', { class: 'spinner', hidden: true });
    const unreadEl = h('span', { class: 'unread' });
    const panelBtn = h(
        'button',
        {
            type: 'button',
            class: 'iconbtn panel-btn',
            title: 'Show comments',
            'aria-label': 'Toggle comments',
            'aria-pressed': 'false',
            onclick: () => setPanel(!S.panel)
        },
        icon('panel'),
        countEl,
        busyEl,
        unreadEl
    );

    // a live app's inspector panel opens beside it, off its canvas: in a blank page on the app's origin, which the
    // panel moves into from the app's frame, so it still reads the app and a device keeps its own size. the frame
    // says when the panel can open and whether it is open; its page loads at the first open
    const inspectFrame = h('iframe', { name: 'director-inspector', title: 'Inspector', sandbox: SANDBOX });
    const inspectPanel = h('aside', { class: 'inspector', 'aria-label': 'Inspector' }, inspectFrame);
    let inspectLoaded = false;
    const inspectBtn = h(
        'button',
        {
            type: 'button',
            class: 'iconbtn',
            title: "Inspector: the app's entities, components, assets and rendering, read-only",
            'aria-label': 'Inspector',
            'aria-pressed': 'false',
            hidden: true,
            onclick: () => {
                if (inspectLoaded) {
                    return post({ type: 'inspector' });
                }

                // a click while it loads would open the panel over the canvas, with nowhere to move to yet
                if (inspectFrame.src) {
                    return;
                }
                inspectFrame.addEventListener(
                    'load',
                    () => {
                        inspectLoaded = true;
                        post({ type: 'inspector' });
                    },
                    { once: true }
                );
                inspectFrame.src = `${S.meta.frameOrigin}/_frame/live/inspector.html`;
            }
        },
        icon('inspect')
    );

    // and its engine's mini-stats, drawn over the app's canvas
    const statsBtn = h(
        'button',
        {
            type: 'button',
            class: 'iconbtn',
            title: 'MiniStats: frame time, GPU and CPU timings, draw calls and memory',
            'aria-label': 'MiniStats',
            'aria-pressed': 'false',
            hidden: true,
            onclick: () => post({ type: 'stats' })
        },
        icon('stats')
    );
    const openLink = h(
        'a',
        {
            class: 'iconbtn',
            target: '_blank',
            rel: 'noopener noreferrer',
            title: 'Open in new tab',
            'aria-label': 'Open in new tab'
        },
        icon('external')
    );

    // one menu for the device the page shows at, scaled to fit: which device, its orientation and fit, and for a web lens
    // snapchat's own controls sketched over it; a choice resizes the page in place, without a reload, and the menu stays
    // open for the next
    const choice = (name, value, label, detail) =>
        h(
            'label',
            { class: 'menu-item' },
            h('input', {
                type: 'radio',
                name,
                value: String(value),
                checked: S[name] === value,
                onchange: () => setDevice({ [name]: value })
            }),
            h('span', {}, label),
            detail && h('span', { class: 'menu-detail' }, detail)
        );
    const [orientSet, sizeSet] = [
        h(
            'fieldset',
            {},
            h('legend', {}, 'Orientation'),
            choice('land', false, 'Portrait'),
            choice('land', true, 'Landscape')
        ),

        // actual size shrinks the device only when it does not fit; fit to screen scales it up or down to fill the space
        h(
            'fieldset',
            {},
            h('legend', {}, 'Size'),
            choice('fit', true, 'Fit to screen'),
            choice('fit', false, 'Actual size')
        )
    ];
    const snapSet = h(
        'fieldset',
        {},
        h('legend', {}, 'Overlay'),
        SNAP_VIEWS.map(([v, label]) => choice('guides', v, label))
    );
    const deviceMenu = h(
        'div',
        { id: 'device-menu', class: 'menu', popover: '', role: 'dialog', 'aria-label': 'Device' },
        h(
            'fieldset',
            {},
            h('legend', {}, 'Device'),
            DEVICES.map((d) => choice('device', d.id, d.label, d.w && `${d.w}×${d.h}`))
        ),
        orientSet,
        sizeSet,
        snapSet
    );
    const deviceBtn = h('button', {
        type: 'button',
        class: 'version',
        popovertarget: 'device-menu',
        'aria-haspopup': 'dialog',
        title: `Device: show ${words()[1]} at a phone or tablet viewport`
    });
    deviceMenu.addEventListener('toggle', (e) => {
        if (e.newState !== 'open') {
            return;
        }
        const r = deviceBtn.getBoundingClientRect();
        Object.assign(deviceMenu.style, { left: `${r.left}px`, top: `${r.bottom + 4}px` });
    });

    // a Tab stop that reads out and shows its detail; a change is announced beside it
    const presenceText = h('span', { class: 'sr-only', role: 'status' });
    const presenceEl = h('span', { class: 'presence', role: 'img', tabindex: 0 }, icon('agent'));
    const setPresence = (s) => {
        S.presence = PRESENCE[s] ? s : 'none';
        const [label, detail] = PRESENCE[S.presence];
        presenceEl.dataset.state = S.presence;
        presenceEl.dataset.tip = `${label}. ${detail}`;
        presenceEl.setAttribute('aria-label', presenceEl.dataset.tip);
        presenceText.textContent = label;
    };
    setPresence(meta.presence);

    // the app threw since it loaded: said beside the title until dismissed or the next load, as a count the frame
    // gives and words of the shell's own. the errors themselves are the agent's to read
    let threwQuiet = false;
    const threwText = h('span');
    const threwEl = h(
        'span',
        { class: 'threw', role: 'status', hidden: true, 'data-tip': THREW_TIP, tabindex: 0 },
        threwText,
        h(
            'button',
            {
                type: 'button',
                class: 'iconbtn',
                title: 'Dismiss',
                'aria-label': 'Dismiss',
                onclick: () => ((threwQuiet = true), setThrew(0))
            },
            icon('close')
        )
    );
    const setThrew = (n) => {
        threwEl.hidden = !n || threwQuiet;
        threwText.textContent = `The ${S.meta.live ? 'app' : 'page'} threw ${plural(n, 'error')}`;
    };
    const header = h(
        'header',
        { class: 'bar' },
        h('a', { class: 'iconbtn', href: '/stages', title: 'All stages', 'aria-label': 'All stages' }, icon('back')),
        h('div', { class: 'title-wrap' }, title, picker),
        threwEl,
        h('div', { class: 'spacer' }),

        // first of the group, as they show only once the app is found: nothing to their right moves then
        inspectBtn,
        statsBtn,
        deviceBtn,
        deviceMenu,
        themePicker((t) => post({ type: 'theme', theme: t })),
        modeBtn,
        panelBtn,
        openLink,
        presenceEl,
        presenceText
    );

    const renderHeader = () => {
        title.textContent = S.meta.title;
        title.title = S.meta.title;
        document.title = S.meta.title;
        frame.title = S.meta.title;
        const vs = [...S.meta.versions].reverse();
        picker.replaceChildren(
            ...vs.map((v) =>
                h(
                    'option',
                    { value: v.ver },
                    [
                        `Version ${v.seq} · ${ago(v.at)}`,
                        v.label && ` — ${v.label}`,
                        v.by === 'page' && ' (saved from the page)',
                        v.ver === S.meta.ver && ' · latest'
                    ]
                        .filter(Boolean)
                        .join('')
                )
            )
        );
        picker.value = shown();
        picker.hidden = !!S.meta.live || (vs.length < 2 && !vs[0]?.label);
        openLink.href = S.meta.live ? liveSrc() : `${S.meta.frameOrigin}/v/${shown()}/`;
    };

    // frame

    // comment mode's hint: over a page, and for a live app in its tools strip, where it shortens as room runs out
    const hint = h(
        'div',
        { class: 'mode-hint', hidden: true },
        h('span', { class: 'long' }, `Click ${words()[0]} or drag across an area to comment`),
        h('span', { class: 'short' }, 'Click or drag to comment'),
        h('span', { class: 'long' }, h('kbd', {}, 'C'), ' or'),
        h('span', {}, h('kbd', {}, 'Esc'), ' when done')
    );
    // a new comment is written in a box at its anchor in the page; the sidebar only notes the draft
    const pop = h('section', { class: 'draft-pop', hidden: true, role: 'dialog', 'aria-label': 'New comment' });
    // a live stage's dev server: a banner while it is not answering
    const liveEl = h('div', { class: 'live-state', role: 'status', hidden: true });
    let liveState = 'waiting';
    let problem = null;

    // what the frame gave in words of its own, which the page may have written: shown as the page's, never as a problem
    let said = null;

    // whether the frame was writing an edit when it last reported its tools
    let writing = false;

    // when the daemon last said the agent cleared edits
    let clearedAt = 0;

    // a frame that loaded with the server down holds the daemon's waiting page: hidden, for the one message here
    let down = false;

    // the wait for a live page's scene tools, and whether its notice was dismissed
    let lost = 0;
    let quiet = false;
    const setLive = (state = liveState) => {
        const l = S.meta.live;
        liveState = state;
        liveEl.hidden = !l || (state === 'attached' && !problem && !said);
        frameWrap.classList.toggle('down', !!l && down && state !== 'attached');
        if (!l) {
            return;
        }
        liveEl.dataset.state = state !== 'attached' ? state : problem ? 'problem' : 'page';
        liveEl.textContent =
            state === 'attached'
                ? (problem ?? `This page says: “${said}”`)
                : state === 'unreachable'
                  ? `The dev server at ${l.url} stopped answering. Start it again and the app comes back here.`
                  : `Waiting for the dev server at ${l.url}. Start it (the project's dev command) and this view attaches on its own.`;
        if (state === 'attached' && problem === NO_APP) {
            liveEl.append(
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'iconbtn',
                        title: 'Dismiss',
                        'aria-label': 'Dismiss',
                        onclick: () => ((quiet = true), (problem = null), setLive())
                    },
                    icon('close')
                )
            );
        }
    };
    const found = () => {
        clearTimeout(lost);
        if (problem === NO_APP) {
            problem = null;
            setLive();
        }
    };
    frame.addEventListener('load', () => ((down = liveState !== 'attached'), setLive()));
    const sizeEl = h('div', { class: 'device-size', hidden: true });
    const guidesEl = h('div', { class: 'device-guides', hidden: true, 'aria-hidden': 'true' });
    const frameWrap = h('div', { class: 'frame-wrap' }, frame, guidesEl, hint, pop, liveEl, sizeEl);

    // a live app's scene tools sit in a strip above it, off its canvas: the frame reports their state, and a click
    // goes back to it, with the keyboard, so the app's keys still work after
    const toolBtns = {};

    // Apply is asked of the daemon here, from the shell: the app's own page has no route to it. what it sent is all
    // the edits until the frame writes another, unless it was writing one as it went
    const applyEdits = async () => {
        const r = await act(api(`/api/s/${id}/apply`, 'POST', { review: S.review }), ...sent());
        if (r) {
            localStorage.setItem(appliedKey, (!saving(S.tools) && asked(applied())) || '');
            renderTools(S.tools);
        }
    };

    // the Apply thread still open, which one that only holds Director's records is not, and the request of it the
    // agent last got
    const applied = () => S.threads.find((t) => t.kind === 'apply' && !t.resolved_at && t.agent_activated_at);
    const asked = (t) => t?.comments.findLast((c) => c.to_agent_at)?.to_agent_at;

    // whether the frame is writing an edit
    const saving = (st) => !!st?.status.some((x) => x.code === 'saving');

    // a review-first thread the agent has answered waits for the person's word
    const proposed = (t) => !!t.review && !t.resolved_at && !t.approved_at && t.comments.at(-1)?.author === 'agent';
    const toolSel = h('span', { class: 'tools-sel' });

    // the frame's status, and beside it the shell's own of an Apply the agent has not finished, so neither hides the other
    const toolStatus = h('span', { class: 'tools-status', role: 'status' });
    const applyStatus = h('span', { class: 'tools-apply', role: 'status' });
    const renderApply = () => {
        const t = applied();
        const s = t?.agent?.status;

        // comment mode's hint has its place meanwhile
        applyStatus.textContent =
            !t || S.mode || toolsBar.hidden
                ? ''
                : s === 'working'
                  ? 'Agent is working on it…'
                  : s === 'waiting'
                    ? 'Agent hasn’t replied yet'
                    : s
                      ? told(t)
                          ? 'Sent to the agent'
                          : 'Queued for the agent'
                      : proposed(t)
                        ? 'Agent proposed a change: review it in Comments'
                        : t.comments.at(-1)?.author === 'agent'
                          ? 'Agent replied: see Comments'
                          : '';
    };

    // one setting for a new comment and for Apply: the agent proposes its change and waits for approval
    const setReview = (on) => {
        S.review = on;
        localStorage.setItem(REVIEW_KEY, on ? '1' : '0');
        for (const el of document.querySelectorAll('.review input')) {
            el.checked = on;
        }
    };
    const reviewBox = (keep) =>
        h(
            'label',

            // in the strip a click leaves the keyboard where it was, as a tool's does
            { class: 'review', 'data-tip': REVIEW_TIP, onmousedown: keep && ((e) => e.preventDefault()) },
            h('input', { type: 'checkbox', checked: S.review, onchange: (e) => setReview(e.target.checked) }),
            'Review first'
        );

    // a first visit is told the loop, in the strip beside the tools: how to pause or comment, then once paused how to
    // move something, until dismissed or the person selects or comments
    const hintText = h('span');
    let hinted;
    const drawHint = () => {
        const step = localStorage.getItem(HINT_KEY);
        const next = step === '2';

        // the second step is for a paused app: playing, a click is the app's
        hintEl.hidden = step === '1' || (next && S.playing);
        if (step !== hinted) {
            hinted = step;
            hintText.title = next ? HINT_NEXT : HINT.join('');
            hintText.replaceChildren(...(next ? [HINT_NEXT] : [HINT[0], h('span', { class: 'more' }, HINT[1])]));
        }
    };
    const endHint = () => {
        localStorage.setItem(HINT_KEY, '1');
        drawHint();
    };
    const hintEl = h(
        'span',
        { class: 'tools-hint', role: 'note' },
        hintText,
        h(
            'button',
            { type: 'button', class: 'iconbtn', title: 'Dismiss', 'aria-label': 'Dismiss', onclick: endHint },
            icon('close')
        )
    );
    drawHint();

    const applyReview = reviewBox(true);

    // the selection and the hints take what a row has left, and a row of their own when that is too little
    const toolsInfo = h('span', { class: 'tools-info' }, toolSel, hintEl);

    // short of room the strip wraps, a group at a time, so no tool is ever cut off; the statuses follow whole
    const toolsBar = h(
        'div',
        { class: 'tools-bar', role: 'toolbar', 'aria-label': 'Scene tools', hidden: true },
        TOOL_GROUPS.map((g, i) => [
            i > 0 && h('span', { class: 'tools-sep' }),
            h(
                'span',
                { class: 'tools-group' },
                g.map(
                    (id) =>
                        (toolBtns[id] = h(
                            'button',
                            {
                                type: 'button',
                                class: 'iconbtn',
                                'data-id': id,
                                onpointerdown: (e) => e.preventDefault(),
                                onclick: (e) => {
                                    if (toolBtns[id].getAttribute('aria-disabled') === 'true') {
                                        return;
                                    }
                                    if (id === 'discard') {
                                        return askDiscard();
                                    }
                                    if (id === 'send') {
                                        applyEdits();
                                        return frame.focus();
                                    }
                                    post({ type: 'tool', id });

                                    // a pointer click only: pressed with Enter or Space, the button keeps the keyboard
                                    if (e.detail) {
                                        frame.focus();
                                    }
                                }
                            },
                            (TOOL_ICONS[id] ?? [id]).map(icon),

                            // with edits to send, Apply is named in words beside their count
                            id === 'send' && [
                                h('span', { class: 'tools-label' }, 'Apply'),
                                h('span', { class: 'tools-count' })
                            ]
                        ))
                )
            )
        ]),
        applyReview,
        toolsInfo,
        h('span', { class: 'tools-said' }, applyStatus, toolStatus)
    );
    // Discard asks first: the edits are gone once the page reloads
    const discardTitle = h('span', { class: 'where' });
    const discardText = h('p', { class: 'text' });
    const discardPop = h(
        'section',
        { class: 'draft-pop tools-confirm', role: 'alertdialog', 'aria-label': 'Discard edits', hidden: true },
        h('div', { class: 'thread-head' }, discardTitle),
        discardText,
        h(
            'div',
            { class: 'editor-row' },
            h('button', { type: 'button', class: 'btn ghost', onclick: () => closeDiscard() }, 'Cancel'),
            h('div', { class: 'spacer' }),
            h(
                'button',
                {
                    type: 'button',
                    class: 'btn danger',
                    onclick: () => {
                        closeDiscard();
                        post({ type: 'tool', id: 'discard' });

                        // with nothing left to apply, an Apply the agent has not answered yet goes too
                        act(api(`/api/s/${id}/apply`, 'DELETE'));
                    }
                },
                'Discard'
            )
        )
    );

    // opened from the keyboard, it hands the keyboard back to its button
    let discardFrom = frame;
    const closeDiscard = () => {
        discardPop.hidden = true;
        discardFrom.focus();
    };
    const askDiscard = () => {
        const n = S.tools?.edits ?? 0;
        discardTitle.textContent = `Discard ${n} edit${n === 1 ? '' : 's'}?`;

        // an Apply the agent has not answered is withdrawn with them: one no session was told of was never applied
        const open = S.threads.find((t) => t.kind === 'apply' && t.agent);
        discardText.textContent = `${n === 1 ? 'The entity goes' : 'The entities go'} back to where the app placed ${n === 1 ? 'it' : 'them'}, and ${!open ? 'nothing is sent to the agent' : open.agent.status === 'queued' && !told(open) ? 'the Apply waiting for the agent is withdrawn' : 'the agent is told to undo what it applied'}.`;
        discardPop.hidden = false;
        const r = toolBtns.discard.getBoundingClientRect();
        const c = frameCol.getBoundingClientRect();
        discardPop.style.left = `${Math.max(8, Math.min(r.left - c.left, c.width - discardPop.offsetWidth - 8))}px`;
        discardPop.style.top = `${r.bottom - c.top + 6}px`;
        discardFrom = document.activeElement === toolBtns.discard ? toolBtns.discard : frame;
        discardPop.querySelector('.ghost').focus({ focusVisible: discardFrom !== frame });
    };
    addEventListener('pointerdown', (e) => {
        if (!discardPop.hidden && !discardPop.contains(e.target) && !toolBtns.discard.contains(e.target)) {
            closeDiscard();
        }
    });

    // `st` is what the frame reported, cleaned: every word drawn from it here is the shell's own
    const renderTools = (st) => {
        S.tools = st;
        toolsBar.hidden = !st;

        // playing, the viewer around the app dims, as Unity's editor does, and the play button is lit
        const playing = st?.buttons.play.pressed === true;
        document.body.classList.toggle('playing', playing);
        if (playing !== S.playing) {
            S.playing = playing;
            setMode(S.mode && !playing);
            sendPins();
        }

        // with the strip, comment mode's hint is in it, off the app's canvas
        const home = st ? toolsInfo : frameWrap;
        if (hint.parentNode !== home) {
            home.append(hint);
        }
        renderApply();
        if (!st) {
            return;
        }

        // the first of the selection's paths, and how many more there are
        const more = st.selection.length - PATHS_MAX;
        const selection = `${st.selection.slice(0, PATHS_MAX).join(', ')}${more > 0 ? ` +${more}` : ''}`;

        // paused for the first time, the hint moves on to selecting, and is over once something is
        const step = localStorage.getItem(HINT_KEY);
        if (!playing && step !== '1' && (selection || !step)) {
            localStorage.setItem(HINT_KEY, selection ? '1' : '2');
        }
        drawHint();

        // an Apply the agent has yet to answer: a press sends the edits again once they have changed, and not before.
        // one it has answered, with no edit changed since, would go as a new request
        const t = applied();
        const open = !!t?.agent;
        const same = !!t && localStorage.getItem(appliedKey) === asked(t);
        for (const [id, el] of Object.entries(toolBtns)) {
            const b = st.buttons[id];
            const [label, tip] = TOOLS[id]({ pressed: b.pressed === true, edits: st.edits, flagged: st.flagged });

            // Apply and Discard go through the daemon
            const gone = S.offline && (id === 'send' || id === 'discard');
            const again = id === 'send' && open && !b.disabled && !gone;
            const anew =
                id === 'send' && !open && same && !b.disabled && !gone && t.comments.at(-1)?.author === 'agent';
            const off = gone || b.disabled || (again && same);
            el.hidden = b.hidden;
            if (b.pressed === null) {
                el.removeAttribute('aria-pressed');
            } else {
                el.setAttribute('aria-pressed', String(b.pressed));
            }
            el.setAttribute('aria-disabled', String(off));

            // off, a tool is no Tab stop, and still says it is off
            el.tabIndex = off ? -1 : 0;
            el.setAttribute(
                'aria-label',
                again
                    ? same
                        ? 'Apply: already sent, waiting for the agent'
                        : 'Update: send the edits to the agent again, as they are now'
                    : anew
                      ? 'Apply again: sends these edits as a new request'
                      : label
            );
            el.dataset.tip = gone
                ? 'Director isn’t running'
                : again
                  ? same
                      ? 'Already sent: waiting for the agent'
                      : 'Update: send the edits to the agent again, as they are now'
                  : anew
                    ? 'Sends these edits as a new request'
                    : [tip, off && REASONS[b.why]].filter(Boolean).join('\n');
            if (id === 'send') {
                el.querySelector('.tools-count').textContent = st.edits ? `${st.edits}${st.flagged ? '!' : ''}` : '';
                el.querySelector('.tools-label').textContent = again ? 'Update' : anew ? 'Apply again' : 'Apply';
                applyReview.hidden = off;
            }
        }
        toolSel.textContent = selection;
        toolSel.title = selection;

        // a path shortens, but never to nothing: it keeps this many characters
        toolSel.style.setProperty('--keep', String(Math.min(selection.length, SEL_KEEP)));

        // "Saved" once an undo took the last edit would read as something kept. a path in a status is the app's
        // text inside the shell's sentence: quoted, and drawn as data
        const by = Date.now() - clearedAt < CLEARED_MS;
        toolStatus.replaceChildren(
            ...st.status
                .filter((x) => x.code !== 'saved' || st.edits)
                .flatMap((x, i) => [
                    i ? ' · ' : '',
                    ...worded({ ...x, by }).map((w) => (w.path ? h('code', { class: 'path' }, `“${w.path}”`) : w))
                ])
        );
    };

    const frameCol = h('div', { class: 'frame-col' }, toolsBar, frameWrap, discardPop);

    // the page asks for full screen; the frame goes with its tools, comment box and hint, so they still work there
    // safari before 16.4 has only the prefixed api, and an iphone has none: the frame then fills the window instead
    const native = () => (document.fullscreenElement ?? document.webkitFullscreenElement) === frameCol;
    const isFull = () => native() || frameCol.classList.contains('filled');
    const fill = (on) => {
        frameCol.classList.toggle('filled', on);
        post({ type: 'fullscreen', on });
    };
    const setFull = async (on) => {
        if (!on) {
            if (native()) {
                return tryCatch(
                    Promise.resolve((document.exitFullscreen ?? document.webkitExitFullscreen).call(document))
                );
            }
            return fill(false);
        }
        const req = frameCol.requestFullscreen ?? frameCol.webkitRequestFullscreen;
        const [e] = req ? await tryCatch(Promise.resolve(req.call(frameCol))) : [true];
        if (e) {
            fill(true);
        }
    };
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) {
        document.addEventListener(ev, () => post({ type: 'fullscreen', on: isFull() }));
    }

    // a live app sits at its own page on the frame origin; its query is the app's, so the theme goes by message only
    const liveSrc = () => {
        const u = new URL(S.meta.live.url);
        return `${S.meta.frameOrigin}${u.pathname}${u.search}${hash || u.hash}`;
    };
    const loadFrame = () => {
        const t = theme();
        S.loaded = shown();
        down = !!S.meta.live && S.meta.live.state !== 'attached';
        frame.src = S.meta.live
            ? liveSrc()
            : `${S.meta.frameOrigin}/v/${S.loaded}/${t === 'system' ? '' : `?theme=${t}`}${hash}`;
        renderHeader();
        setLive(S.meta.live?.state);
    };

    const onVersion = async (save) => {
        const own = S.saving.delete(save);
        const [e, m] = await tryCatch(api(`/api/s/${id}`));
        if (e || S.gone || m.ver === S.latest) {
            return;
        }
        S.meta = m;
        S.latest = m.ver;
        const v = m.versions.at(-1);

        // the frame already shows what it just saved
        if (own && S.view === null) {
            S.loaded = m.ver;
            renderHeader();
        } else if (S.view === null) {
            loadFrame();
            toast(
                m.live
                    ? `Attached to ${m.live.url}`
                    : `Updated to version ${v.seq}${v.by === 'page' ? ' (saved from the page)' : ''}`
            );
        } else {
            renderHeader();
            toast(`Version ${v.seq} is available`);
        }
    };

    // comments panel

    const list = h('div', { class: 'threads' });
    const panelCount = h('span', { class: 'count' });

    // a sidebar's left edge drags (or arrow keys step) its width, kept across stages, taken from the frame down to its
    // least; a double-click resets it
    const resizable = (side, key, label) => {
        const setWidth = (w) => {
            if (w == null) {
                side.style.removeProperty('--panel-w');
                localStorage.removeItem(key);
            } else {
                w = Math.round(Math.max(PANEL_MIN, Math.min(side.offsetWidth + frameCol.offsetWidth - FRAME_MIN, w)));
                side.style.setProperty('--panel-w', `${w}px`);
                localStorage.setItem(key, String(w));
            }
            grip.setAttribute('aria-valuenow', String(side.offsetWidth));
        };
        const grip = h('div', {
            class: 'panel-grip',
            role: 'separator',
            tabindex: 0,
            'aria-orientation': 'vertical',
            'aria-label': label,
            'aria-valuemin': PANEL_MIN,
            title: 'Drag to resize, double-click to reset',
            onpointerdown: (e) => {
                if (e.button !== 0) {
                    return;
                }
                e.preventDefault();
                grip.setPointerCapture(e.pointerId);
                document.body.classList.add('resizing');
            },
            onpointermove: (e) =>
                grip.hasPointerCapture(e.pointerId) && setWidth(side.getBoundingClientRect().right - e.clientX),
            onlostpointercapture: () => document.body.classList.remove('resizing'),
            ondblclick: () => setWidth(null),
            onkeydown: (e) => {
                const d = { ArrowLeft: PANEL_STEP, ArrowRight: -PANEL_STEP }[e.key];
                if (d) {
                    e.preventDefault();
                    setWidth(side.offsetWidth + d);
                }
            }
        });
        const w = Number(localStorage.getItem(key));
        if (w) {
            side.style.setProperty('--panel-w', `${w}px`);
            grip.setAttribute('aria-valuenow', String(w));
        }
        side.prepend(grip);
    };
    resizable(inspectPanel, INSPECTOR_W_KEY, 'Resize inspector');
    const panel = h(
        'aside',
        { class: 'panel', 'aria-label': 'Comments' },
        h(
            'div',
            { class: 'panel-head' },
            h('h2', {}, 'Comments'),
            panelCount,
            h('div', { class: 'spacer' }),
            h(
                'button',
                {
                    type: 'button',
                    class: 'iconbtn',
                    title: 'Close',
                    'aria-label': 'Close comments',
                    onclick: () => setPanel(false)
                },
                icon('close')
            )
        ),
        list
    );
    resizable(panel, PANEL_W_KEY, 'Resize comments');

    const sorted = () => [...S.threads].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const numbers = () => new Map(sorted().map((t, i) => [t.id, i + 1]));

    const sendPins = () => {
        const n = numbers();
        post({
            type: 'pins',
            pins:
                S.panel && !S.playing
                    ? S.threads
                          .filter((t) => !t.resolved_at && t.anchor?.path)
                          .map((t) => ({
                              tid: t.id,
                              n: n.get(t.id),
                              path: t.anchor.path,
                              region: t.anchor.region,
                              at: t.anchor.at,
                              snippet: t.anchor.snippet,
                              inside: t.anchor.inside
                          }))
                    : []
        });
    };

    const setPanel = (on) => {
        S.panel = !!on;
        localStorage.setItem(PANEL_KEY, S.panel ? '1' : '0');
        document.body.classList.toggle('panel-open', S.panel);
        panelBtn.setAttribute('aria-pressed', String(S.panel));
        if (S.panel && innerWidth <= SHEET_W && document.body.classList.contains('inspecting')) {
            post({ type: 'inspector' });
        }
        sendPins();
        markRead();
    };

    // comment mode stays on across comments until the toggle, "Done commenting" or Esc turns it off. a live app
    // playing has the input, so a comment started then pauses it (its frame does, on hearing of the mode), playing
    // again leaves the mode, and pins wait for a pause
    const setMode = (on) => {
        // a comment could not be posted with the daemon stopped; a mode already on can still be left
        if (on && !S.mode && S.offline) {
            return;
        }
        S.mode = !!on;
        nameMode();
        if (!S.mode && S.draft) {
            closeDraft(true);
        }
        hint.hidden = !S.mode;
        post({ type: 'mode', on: S.mode });
        if (S.mode) {
            endHint();
            setPanel(true);
        }
        renderApply();
        renderPanel();
    };

    const focusThread = (t, scroll) => {
        S.active = t.id;
        for (const el of list.querySelectorAll('.thread')) {
            el.classList.toggle('active', el.dataset.tid === t.id);
        }
        if (t.anchor?.path) {
            post({
                type: 'focus',
                path: t.anchor.path,
                scroll,
                region: t.anchor.region,
                snippet: t.anchor.snippet,
                inside: t.anchor.inside,
                also: t.anchor.also
            });
        }
    };

    const act = async (p, ...ok) => {
        const [e, r] = await tryCatch(p);
        if (e) {
            toast(e.message, 'error');
            return;
        }
        if (ok[0]) {
            toast(...ok);
        }
        await loadThreads();
        return r;
    };

    // what a comment sent to the agent is told: sent, or where it waits when no session is there to hear it
    const sent = () => [PRESENCE[S.presence][2], S.presence !== 'watching' && 'note'];

    // a thread the agent resolved stays with the open ones until it has been looked at, and while it is
    const unseen = (t) => !!t.resolved_at && t.resolved_by === 'agent' && !(S.seen.has(t.id) && S.held !== t.id);
    const see = (t, on) => {
        S.seen[on ? 'add' : 'delete'](t.id);
        localStorage.setItem(
            seenKey,
            S.threads
                .filter((x) => S.seen.has(x.id))
                .map((x) => x.id)
                .join(',')
        );
    };

    // a reply of the agent's is unread until it has been in view in the open panel; the Comments button counts
    // those, and shows the agent working on a thread
    const lastReply = (t) => t.comments.findLast((c) => c.author === 'agent')?.id;
    const unread = (t) => (!t.resolved_at || unseen(t)) && !!lastReply(t) && S.read.get(t.id) !== lastReply(t);
    const markRead = () => {
        const box = list.getBoundingClientRect();
        const seen =
            S.panel && document.visibilityState === 'visible'
                ? S.threads.filter(unread).filter((t) => {
                      const r = [...list.querySelectorAll(`[data-tid="${t.id}"] .comment.agent:not(.pending)`)]
                          .at(-1)
                          ?.getBoundingClientRect();
                      return r?.height && r.top < box.bottom && r.bottom > box.top;
                  })
                : [];
        for (const t of seen) {
            S.read.set(t.id, lastReply(t));
        }
        if (seen.length) {
            localStorage.setItem(
                readKey,
                S.threads
                    .filter((t) => S.read.has(t.id))
                    .map((t) => `${t.id}:${S.read.get(t.id)}`)
                    .join(',')
            );
        }
        const n = S.threads.filter(unread).length;
        const busy = S.threads.some((t) => t.agent?.status === 'working');
        const bits = [n && plural(n, 'unread reply', 'unread replies'), busy && 'agent working'].filter(Boolean);
        unreadEl.textContent = n ? String(n) : '';
        busyEl.hidden = !busy;
        panelBtn.setAttribute('aria-label', ['Toggle comments', ...bits].join(', '));
        const tip = [S.panel ? 'Hide comments' : 'Show comments', bits.join(', ')].filter(Boolean).join(': ');

        // a tooltip is its title until a hover takes it
        if (panelBtn.title !== tip && panelBtn.dataset.tip !== tip) {
            panelBtn.title = tip;
        }
    };
    list.addEventListener('scroll', markRead, { passive: true });
    document.addEventListener('visibilitychange', markRead);

    const setSend = (v) => {
        S.send = v;
        localStorage.setItem(SEND_KEY, v ? '1' : '0');
    };

    // a 3d anchor reads as its entity path, or as an area of the scene, in place of the canvas tag that carries it
    const named = (s) => ENTITY_RE.exec(s ?? '')?.[1] ?? (AREA_RE.test(s ?? '') ? 'area' : s);

    // a drawn area is tagged, with what it covers in the tag's tooltip
    const areaTag = (a) => [
        a?.region &&
            h(
                'span',
                { class: 'tag', title: a.inside?.map(named).join('\n') },
                a.inside?.length ? `Area · ${plural(a.inside.length, S.meta.live ? 'object' : 'element')}` : 'Area'
            ),
        a?.also?.length > 0 &&
            h(
                'span',
                { class: 'tag', title: a.also.map((x) => x.label || named(x.snippet) || x.path).join('\n') },
                `+${a.also.length} more`
            )
    ];

    // what a drawn area looked like: a thumbnail, shown larger on hover or focus in one floating preview,
    // since the comment box and the sidebar both clip their contents
    const preview = h('img', { class: 'shot-preview', alt: '', hidden: true });
    document.body.append(preview);
    let owner = null;

    // a rerender (submitting while hovering, a comment update) drops the thumbnail without a mouseleave, so the preview goes with it
    new MutationObserver(() => owner && !owner.isConnected && ((preview.hidden = true), (owner = null))).observe(
        document.body,
        { childList: true, subtree: true }
    );
    const shot = (src, attached) => {
        const show = (e) => {
            const r = e.currentTarget.getBoundingClientRect();
            owner = e.currentTarget;
            preview.src = src;
            preview.hidden = false;
            const [w, hgt] = [preview.offsetWidth, preview.offsetHeight];
            const left =
                r.left - w - DRAFT_GAP > 0
                    ? r.left - w - DRAFT_GAP
                    : Math.min(innerWidth - w - DRAFT_GAP, r.right + DRAFT_GAP);
            Object.assign(preview.style, {
                left: `${Math.max(DRAFT_GAP, left)}px`,
                top: `${Math.max(DRAFT_GAP, Math.min(innerHeight - hgt - DRAFT_GAP, r.top))}px`
            });
        };
        const hide = () => ((preview.hidden = true), (owner = null));
        return h(
            'span',
            {
                class: 'shot',
                tabindex: 0,
                title: attached
                    ? 'An image you attached; the agent gets it'
                    : 'What you saw here; the agent gets this image',
                onmouseenter: show,
                onfocus: show,
                onmouseleave: hide,
                onblur: hide
            },
            h('img', {
                src,
                alt: attached ? 'Attached image' : 'Captured view',
                onload: (e) =>
                    e.target.parentNode.matches(':hover, :focus') && show({ currentTarget: e.target.parentNode })
            })
        );
    };

    // a comment's captures side by side: its anchor's, then one per Shift-picked object that brought one
    const shots = (srcs, attached) =>
        srcs.some(Boolean)
            ? h(
                  'div',
                  { class: 'shots' },
                  srcs.filter(Boolean).map((x) => shot(x, attached))
              )
            : '';

    // pasted, dropped or picked images onto a comment's pending list, re-encoded to fit
    const attach = async (files, urls, redraw) => {
        for (const f of files.filter((x) => x.type.startsWith('image/'))) {
            if (urls.length >= ATTACH_MAX) {
                return toast(`A comment holds at most ${ATTACH_MAX} images`, 'error');
            }
            const [e, url] = await tryCatch(fit(f));
            if (e) {
                toast(`Couldn’t attach ${f.name || 'the image'}`, 'error');
                continue;
            }
            urls.push(url);
            redraw();
        }
    };

    // a comment box's images: pasted into its textarea, dropped onto it or picked with its button, shown until it is sent
    const attachable = (box, ta, urls) => {
        const tray = h('div', { class: 'shots' });
        const redraw = () => {
            tray.hidden = !urls.length;
            tray.replaceChildren(
                ...urls.map((u, i) =>
                    h(
                        'span',
                        { class: 'attachment' },
                        shot(u, true),
                        h(
                            'button',
                            {
                                type: 'button',
                                class: 'unattach',
                                title: 'Remove image',
                                'aria-label': 'Remove image',
                                onclick: () => (urls.splice(i, 1), redraw())
                            },
                            icon('close')
                        )
                    )
                )
            );
        };
        redraw();

        // an image copied with text beside it (a spreadsheet's cells) pastes both
        ta.addEventListener('paste', (e) => {
            const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
            if (!files.length) {
                return;
            }
            if (!e.clipboardData.types.includes('text/plain')) {
                e.preventDefault();
            }
            attach(files, urls, redraw);
        });

        // handlers, not listeners: the draft box outlives its contents
        box.ondragover = (e) => e.dataTransfer.types.includes('Files') && e.preventDefault();
        box.ondrop = (e) => {
            if (!e.dataTransfer.files.length) {
                return;
            }
            e.preventDefault();
            attach([...e.dataTransfer.files], urls, redraw);
        };
        const pick = h('input', {
            type: 'file',
            accept: 'image/*',
            multiple: true,
            hidden: true,
            onchange: (e) => (attach([...e.target.files], urls, redraw), (e.target.value = ''))
        });
        const button = h(
            'button',
            {
                type: 'button',
                class: 'btn ghost attach',
                title: 'Attach images (or paste or drop them)',
                'aria-label': 'Attach images',
                onclick: () => pick.click()
            },
            icon('image')
        );
        return { tray, button: [button, pick] };
    };

    const where = (a) => {
        const bits = [];
        if (a?.span?.quote) {
            bits.push(h('blockquote', { class: 'quote' }, a.span.quote));
        }
        if (a?.snippet) {
            bits.push(h('code', { class: 'snippet', title: named(a.snippet) }, named(a.snippet)));
        }
        return bits;
    };

    // a reply's textarea, with the new-comment box's keys and its two actions; keeps its text across re-renders
    const editor = ({ key, placeholder, value, images, onInput, submit, cancel, label }) => {
        const ta = h('textarea', { rows: 3, placeholder, 'data-key': key, value });
        const wrap = h('div', { class: 'editor' });
        const img = attachable(wrap, ta, images);
        const plain = h('button', { type: 'button', class: `btn ${S.send ? 'ghost' : 'primary'}` }, label);
        const send = h(
            'button',
            { type: 'button', class: `btn ${S.send ? 'primary' : 'ghost'}` },
            icon('agent'),
            'Send to Agent'
        );
        const sync = () => (plain.disabled = send.disabled = S.offline || !ta.value.trim());
        const run = async (toAgent) => {
            if (!ta.value.trim() || send.disabled) {
                return;
            }
            plain.disabled = send.disabled = true;
            setSend(toAgent);
            await submit(ta.value, toAgent);
            sync();
        };
        ta.addEventListener('input', () => (onInput(ta.value), sync()));
        ta.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                run(S.send);
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cancel(true);
            }
        });
        plain.addEventListener('click', () => run(false));
        send.addEventListener('click', () => run(true));
        sync();
        wrap.append(
            ta,
            img.tray,
            h(
                'div',
                { class: 'editor-row' },
                h('button', { type: 'button', class: 'btn ghost', onclick: cancel }, 'Cancel'),
                img.button,
                h('div', { class: 'spacer' }),
                plain,
                send
            )
        );
        return wrap;
    };

    // what a comment is on, as its title: the stage's own title and the entity path its anchor names, or "area", built
    // here. a label is the page's text (a heading of it, or anything it posts as the frame does), so it shows as that,
    // quoted and drawn as data, never as the shell's title
    const titleOf = (a) => {
        const [path] = pathsOf([ENTITY_RE.exec(a?.snippet ?? '')?.[1]], 1);
        const label = tidy(a?.label);
        return path || AREA_RE.test(a?.snippet ?? '')
            ? [`${S.meta.title} › `, path ? h('code', { class: 'path' }, path) : 'area']
            : label && h('code', { class: 'path' }, `“${label}”`);
    };

    const draftNote = () =>
        h(
            'section',
            { class: 'composer', onclick: () => pop.querySelector('textarea')?.focus() },
            h(
                'div',
                { class: 'thread-head' },
                h('span', { class: 'num new' }, '+'),
                h('span', { class: 'where' }, titleOf(S.draft) || 'New comment'),
                h('div', { class: 'tags' }, areaTag(S.draft))
            ),
            h('p', { class: 'hint' }, `Writing a comment in ${words()[1]}…`)
        );

    // Enter repeats the last choice between Comment and Send to Agent; Shift+Enter is a new line; the corner grip resizes it
    const renderDraft = () => {
        post({ type: 'draft', open: !!S.draft });
        if (!S.draft) {
            return ((pop.hidden = true), pop.replaceChildren());
        }
        const ta = h('textarea', {
            rows: 3,
            placeholder: 'Leave a comment…',
            'aria-label': 'Comment',
            value: S.draftText
        });
        const plain = h('button', { type: 'button', class: `btn ${S.send ? 'ghost' : 'primary'}` }, 'Comment');
        const send = h(
            'button',
            { type: 'button', class: `btn ${S.send ? 'primary' : 'ghost'}` },
            icon('agent'),
            'Send to Agent'
        );
        const img = attachable(pop, ta, S.draftImages);
        const sync = () => (plain.disabled = send.disabled = S.offline || !ta.value.trim());
        const run = async (toAgent) => {
            if (!ta.value.trim() || send.disabled) {
                return;
            }
            plain.disabled = send.disabled = true;
            setSend(toAgent);
            const { image, also, ...rest } = S.draft;
            const anchor = { ...rest, ...(also && { also: also.map(({ image: _image, ...x }) => x) }) };
            const body = {
                text: ta.value,
                anchor,
                ver: shown(),
                toAgent,
                review: S.review,
                image,
                images: S.draftImages,
                also_images: also?.map((x) => x.image ?? null)
            };
            S.posting = true;
            const t = await act(api(`/api/s/${id}/comments`, 'POST', body), ...(toAgent ? sent() : []));
            S.posting = false;
            if (!t) {
                return sync();
            }
            S.active = t.id;
            closeDraft();

            // it lands last, below every open thread: shown at once, and again when its capture has its size
            const show = () => list.querySelector(`[data-tid="${t.id}"]`)?.scrollIntoView({ block: 'nearest' });
            show();
            await tryCatch(Promise.all([...list.querySelectorAll(`[data-tid="${t.id}"] img`)].map((i) => i.decode())));
            show();
        };
        ta.addEventListener('input', () => ((S.draftText = ta.value), sync()));
        ta.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                run(S.send);
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeDraft(true);
            }
        });
        plain.addEventListener('click', () => run(false));
        send.addEventListener('click', () => run(true));
        pop.replaceChildren(
            h(
                'div',
                { class: 'thread-head' },
                h('span', { class: 'where' }, titleOf(S.draft) || 'New comment'),
                h(
                    'span',
                    { class: 'tag off-view', title: 'What this comment is on is outside the view' },
                    'Off screen'
                ),
                areaTag(S.draft)
            ),
            shots([S.draft.image, ...(S.draft.also ?? []).map((x) => x.image)]),
            ta,
            img.tray,
            reviewBox(),
            h(
                'div',
                { class: 'editor-row' },
                h('button', { type: 'button', class: 'btn ghost', onclick: closeDraft }, 'Cancel'),
                img.button,
                h('div', { class: 'spacer' }),
                plain,
                send
            )
        );
        pop.hidden = false;
        placeDraft();
        sync();
        ta.focus();
    };

    // below the anchor point, flipped above it near the bottom, kept inside the page area
    // while the viewer drags the box's corner it only stays inside the page area, instead of snapping to its anchor.
    // a box being written in always shows: with its point outside the view (scrolled away, or an entity the camera
    // does not see) it sits at the nearest edge and says so, and with no point at all, at the top left
    let resizing = false;
    const placeDraft = () => {
        const at = S.draftAt ?? { x: 0, y: 0 };
        pop.classList.toggle('off-view', !at.shown);
        const [w, hgt] = [frameWrap.clientWidth, frameWrap.clientHeight];
        const [pw, ph] = [pop.offsetWidth, pop.offsetHeight];
        const [ax, ay] = [
            Math.max(0, Math.min(w, S.at.x + at.x * S.at.s)),
            Math.max(0, Math.min(hgt, S.at.y + at.y * S.at.s))
        ];
        const below = ay + DRAFT_GAP;
        const [x, y] = resizing
            ? [pop.offsetLeft, pop.offsetTop]
            : [ax, below + ph > hgt - DRAFT_GAP ? ay - ph - DRAFT_GAP : below];
        pop.style.left = `${Math.max(DRAFT_GAP, Math.min(w - pw - DRAFT_GAP, x))}px`;
        pop.style.top = `${Math.max(DRAFT_GAP, Math.min(hgt - ph - DRAFT_GAP, y))}px`;
    };
    addEventListener('resize', placeDraft);

    // the box grows after it is placed (its capture loads, the viewer resizes it), so re-place it then
    new ResizeObserver(placeDraft).observe(pop);
    pop.addEventListener('pointerdown', () => (resizing = true));
    addEventListener('pointerup', () => (resizing = false));

    // a device's frame is centered in the wrap, above its size, and scaled down when the wrap is smaller
    const fitFrame = () => {
        const d = DEVICES.find((x) => x.id === S.device);
        frameWrap.classList.toggle('device', !!d.w);
        sizeEl.hidden = !d.w;
        if (!d.w) {
            frame.removeAttribute('style');
            guidesEl.hidden = true;
            S.at = { x: 0, y: 0, s: 1 };
            post({ type: 'zoom', s: 1 });
            return placeDraft();
        }
        const [w, hgt] = S.land ? [d.h, d.w] : [d.w, d.h];
        const [aw, ah] = [
            frameWrap.clientWidth - 2 * DEVICE_PAD,
            frameWrap.clientHeight - 2 * DEVICE_PAD - DEVICE_LABEL
        ];
        const s = Math.max(0.1, Math.min(S.fit ? Infinity : 1, aw / w, ah / hgt));
        S.at = { x: (frameWrap.clientWidth - w * s) / 2, y: DEVICE_PAD + Math.max(0, (ah - hgt * s) / 2), s };

        // zoomed, not transformed: chrome loses a webgl canvas's backdrop-filter in a scaled frame. zoom scales the
        // frame's own left and top too, so they are given unzoomed
        Object.assign(frame.style, {
            width: `${w}px`,
            height: `${hgt}px`,
            left: `${S.at.x / s}px`,
            top: `${S.at.y / s}px`,
            zoom: String(s)
        });
        frame.style.setProperty('--s', String(s));
        guidesEl.hidden = !(d.id === 'lens' && !S.land && LENS_GUIDES[S.guides]);
        if (!guidesEl.hidden) {
            guidesEl.innerHTML = LENS_GUIDES[S.guides];
        }
        Object.assign(guidesEl.style, {
            width: frame.style.width,
            height: frame.style.height,
            left: `${S.at.x}px`,
            top: `${S.at.y}px`,
            transform: `scale(${s})`
        });
        post({ type: 'zoom', s });
        sizeEl.style.top = `${S.at.y + hgt * s + 6}px`;
        sizeEl.textContent = `${w} × ${hgt}${s === 1 ? '' : ` · ${Math.round(s * 100)}%`}`;
        placeDraft();
    };
    const setDevice = (patch) => {
        Object.assign(S, patch);
        const d = DEVICES.find((x) => x.id === S.device);
        if (d.portrait) {
            S.land = false;
        }
        const off = S.device === 'responsive';
        if (off) {
            localStorage.removeItem(devKey);
        } else {
            localStorage.setItem(
                devKey,
                `${S.device}:${S.land ? 'land' : 'port'}:${S.fit ? 'fit' : 'actual'}:${S.guides}`
            );
        }
        const [w, hgt] = S.land ? [d.h, d.w] : [d.w, d.h];
        deviceBtn.textContent = d.w ? `${d.label} ${w}×${hgt}` : d.label;
        orientSet.hidden = off || !!d.portrait;
        sizeSet.hidden = off;
        for (const i of deviceMenu.querySelectorAll('input')) {
            i.checked = String(S[i.name]) === i.value;
        }
        snapSet.hidden = S.device !== 'lens';
        fitFrame();
    };
    new ResizeObserver(fitFrame).observe(frameWrap);

    // the device kept from last time names the button and picks the menu's sections
    setDevice({});

    const closeDraft = (keep) => {
        // Esc while the comment is on its way leaves the box to the post, which closes it
        if (!S.draft || (keep === true && S.posting)) {
            return;
        }

        // typing in the box took keyboard focus from the page; hand it back, so its keys (a 3d camera's W/A/S/D) work again
        if (pop.contains(document.activeElement)) {
            frame.focus();
        }

        // closed with Esc or by leaving comment mode, what was typed waits for the next comment on the same anchor;
        // Cancel or posting drops it
        if (keep === true && (S.draftText.trim() || S.draftImages.length)) {
            S.stash.set(draftKey(S.draft), [S.draftText, S.draftImages]);
            toast('Draft kept: comment there again to continue it');
        } else {
            S.stash.delete(draftKey(S.draft));
        }
        S.draft = null;
        S.draftText = '';
        S.draftImages = [];
        S.draftAt = null;
        post({ type: 'focus', path: null });
        renderDraft();
        renderPanel();
    };

    // whether a session was told of the request a thread is waiting on
    const told = (t) => !!t.comments.findLast((c) => c.to_agent_at)?.delivered_at;

    // where the agent is on a thread sent to it, as a placeholder reply until it answers: queued for a session,
    // sent to one that has not read it, working, or overdue
    const pendingReply = (t) => {
        const s = !t.resolved_at && t.agent?.status;
        if (!s) {
            return null;
        }
        const text =
            s === 'working'
                ? 'Working on it…'
                : s !== 'queued'
                  ? 'Hasn’t replied yet'
                  : told(t)
                    ? 'Sent to the agent, not read yet'
                    : 'Queued for an agent session';
        return h(
            'li',
            { class: 'comment agent pending', role: 'status' },
            h('div', { class: 'comment-meta' }, h('span', { class: 'author' }, 'Agent')),
            h(
                'p',
                { class: 'text' },
                s === 'working' ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : icon('agent'),
                text
            )
        );
    };

    const threadCard = (t, n) => {
        const base = `/api/s/${id}/comments/${t.id}`;

        // the delete confirm opens on Cancel, and Cancel or Esc hands the keyboard back to the delete button
        const ask = (on) => {
            S.confirm = on ? t.id : null;
            renderPanel();
            list.querySelector(`[data-tid="${t.id}"] .actions ${on ? '.ghost' : '.danger'}`)?.focus();
        };
        const lastUser = t.comments.findLast((c) => c.author === 'user');

        // Director's record of edits the agent cleared is no request
        const canSend = !t.resolved_at && lastUser && !lastUser.to_agent_at && !lastUser.cleared;
        const openReply = () => (
            S.replies.set(t.id, reply ?? S.stash.get(t.id) ?? ''),
            renderPanel(),
            list.querySelector(`[data-key="r:${t.id}"]`)?.focus()
        );
        const reply = S.replies.get(t.id);
        const head = h(
            'div',
            { class: 'thread-head' },
            h('span', { class: 'num' }, String(n)),
            h(
                'span',
                { class: 'where' },
                titleOf(t.anchor) ||
                    (t.anchor?.path ? 'Element' : t.kind === 'apply' ? 'Apply' : S.meta.live ? 'App' : 'Page')
            ),
            h(
                'div',
                { class: 'tags' },
                areaTag(t.anchor),
                t.ver && t.ver !== shown() && seqOf(t.ver) && h('span', { class: 'tag' }, `v${seqOf(t.ver)}`),
                t.approved_at
                    ? h('span', { class: 'tag' }, icon('check'), 'Approved')
                    : t.review &&
                          t.agent_activated_at &&
                          h('span', { class: 'tag', title: REVIEW_TIP }, 'Review first'),
                t.resolved_at &&
                    h(
                        'span',
                        { class: 'tag' },
                        icon('check'),
                        t.edits_left > 0
                            ? `Resolved with ${plural(t.edits_left, 'edit')} still pending`
                            : t.resolved_by === 'agent'
                              ? 'Resolved by Agent'
                              : 'Resolved'
                    )
            )
        );
        const comments = h(
            'ol',
            { class: 'comments' },
            t.comments.map((c) =>
                h(
                    'li',
                    { class: `comment ${c.author}` },
                    h(
                        'div',
                        { class: 'comment-meta' },
                        h(
                            'span',
                            { class: 'author' },
                            c.author === 'agent' ? 'Agent' : t.kind === 'apply' ? 'Director' : 'You'
                        ),
                        time(c.created_at),
                        c.to_agent_at && h('span', { class: 'sent' }, icon('agent'), 'Sent to Agent'),
                        c.restored_at && h('span', { class: 'sent' }, icon('reopen'), 'Restored')
                    ),
                    h('p', { class: 'text' }, c.text),
                    c.images &&
                        shots(
                            c.images.map((_, k) => `/api/s/${id}/comments/${t.id}/attachment/${c.id}/${k}`),
                            true
                        ),

                    // edits the agent cleared go back as they were, but for an entity edited again since
                    c.cleared?.length > 0 &&
                        !c.restored_at &&
                        h(
                            'button',
                            {
                                type: 'button',
                                class: 'btn sm',
                                disabled: S.offline,
                                onclick: async () => {
                                    const [e, r] = await tryCatch(api(`${base}/restore`, 'POST', { comment: c.id }));
                                    toast(
                                        e
                                            ? e.message
                                            : r.restored
                                              ? `Restored ${plural(r.restored, 'edit')}`
                                              : 'Nothing to restore: each of those entities has an edit again',
                                        e && 'error'
                                    );
                                    loadThreads();
                                }
                            },
                            icon('reopen'),
                            'Restore'
                        )
                )
            ),
            pendingReply(t),
            proposed(t) &&
                h(
                    'li',
                    { class: 'comment review-row' },
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn primary sm',
                            disabled: S.offline,
                            onclick: () =>
                                act(api(base, 'POST', { text: APPROVE, toAgent: true, approve: true }), ...sent())
                        },
                        icon('check'),
                        'Approve'
                    ),
                    h(
                        'button',
                        { type: 'button', class: 'btn sm', disabled: S.offline, onclick: openReply },
                        'Ask for changes'
                    )
                )
        );
        const actions =
            S.confirm === t.id
                ? h(
                      'div',
                      {
                          class: 'actions confirm',
                          onkeydown: (e) => e.key === 'Escape' && (e.stopPropagation(), ask(false))
                      },

                      // the agent is told to drop a request it is on, or was told of
                      h(
                          'span',
                          {},
                          t.agent && (t.agent.status !== 'queued' || told(t))
                              ? 'Delete and tell the agent to revert its changes for it?'
                              : 'Delete this thread?'
                      ),
                      h('div', { class: 'spacer' }),
                      h('button', { type: 'button', class: 'btn ghost sm', onclick: () => ask(false) }, 'Cancel'),
                      h(
                          'button',
                          {
                              type: 'button',
                              class: 'btn danger sm',
                              onclick: () => ((S.confirm = null), act(api(base, 'DELETE'), 'Thread deleted'))
                          },
                          'Delete'
                      )
                  )
                : h(
                      'div',
                      { class: 'actions' },
                      !t.resolved_at &&
                          h('button', { type: 'button', class: 'act', onclick: openReply }, icon('reply'), 'Reply'),
                      canSend &&
                          h(
                              'button',
                              {
                                  type: 'button',
                                  class: 'act agent',
                                  disabled: S.offline,
                                  onclick: () => act(api(`${base}/send`, 'POST'), ...sent())
                              },
                              icon('agent'),
                              'Send to Agent'
                          ),

                      // no reply in the agent's working window: the same request, queued for it again
                      t.agent?.status === 'waiting' &&
                          h(
                              'button',
                              {
                                  type: 'button',
                                  class: 'act agent',
                                  disabled: S.offline,
                                  onclick: () => act(api(`${base}/send`, 'POST'), ...sent())
                              },
                              icon('agent'),
                              'Send again'
                          ),
                      h(
                          'button',
                          {
                              type: 'button',
                              class: 'act',
                              disabled: S.offline,
                              onclick: () => act(api(`${base}/resolve`, 'POST', { resolved: !t.resolved_at }))
                          },
                          icon(t.resolved_at ? 'reopen' : 'check'),
                          t.resolved_at ? 'Reopen' : 'Resolve'
                      ),
                      h('div', { class: 'spacer' }),
                      h(
                          'button',
                          {
                              type: 'button',
                              class: 'act danger',
                              title: 'Delete thread',
                              'aria-label': 'Delete thread',
                              disabled: S.offline,
                              onclick: () => ask(true)
                          },
                          icon('trash')
                      )
                  );
        if (reply !== undefined && !S.replyImages.has(t.id)) {
            S.replyImages.set(t.id, []);
        }

        // closed with Esc, what was typed waits for the next Reply; Cancel or posting drops it
        const drop = (keep) => {
            const text = S.replies.get(t.id) ?? '';
            if (keep === true && (text.trim() || S.replyImages.get(t.id)?.length)) {
                S.stash.set(t.id, text);
                toast('Draft kept: Reply opens it again');
            } else {
                S.stash.delete(t.id);
                S.replyImages.delete(t.id);
            }
            S.replies.delete(t.id);
            renderPanel();
        };
        const replyBox =
            reply !== undefined &&
            !t.resolved_at &&
            editor({
                key: `r:${t.id}`,
                label: 'Reply',
                placeholder: 'Reply…',
                value: reply,
                images: S.replyImages.get(t.id),
                onInput: (v) => S.replies.set(t.id, v),
                cancel: drop,
                submit: async (text, toAgent) => {
                    const images = S.replyImages.get(t.id);
                    const r = await act(api(base, 'POST', { text, toAgent, images }), ...(toAgent ? sent() : []));
                    if (r) {
                        drop();
                    }
                }
            });
        return h(
            'article',
            {
                class: `thread${S.active === t.id ? ' active' : ''}${t.resolved_at && !unseen(t) ? ' resolved' : ''}`,
                'data-tid': t.id,
                onclick: (e) => !e.target.closest('button, textarea, input, label, a') && focusThread(t, true)
            },
            head,
            where(t.anchor),
            shots([
                t.anchor?.image && `/api/s/${id}/comments/${t.id}/image`,
                ...(t.anchor?.also ?? []).map((x, i) => x.image && `/api/s/${id}/comments/${t.id}/image/${i + 1}`)
            ]),
            comments,
            actions,
            replyBox
        );
    };

    // a redraw takes focus out of the list and puts it back, which is no one leaving or arriving
    let drawing = false;
    const renderPanel = () => {
        // keep focus and caret in whichever editor the user is typing in, and focus on a thread's button, by its name
        const f = document.activeElement;
        const key = f?.dataset?.key;
        const sel = key && [f.selectionStart, f.selectionEnd];
        const name = (b) => b.getAttribute('aria-label') ?? b.textContent;
        const tid = f?.closest?.('.thread button') && f.closest('.thread').dataset.tid;
        const n = numbers();
        const open = sorted().filter((t) => !t.resolved_at || unseen(t));
        const done = sorted().filter((t) => t.resolved_at && !unseen(t));
        const kids = [];
        if (S.draft) {
            kids.push(draftNote());
        }
        if (S.mode && !S.draft) {
            kids.push(
                h(
                    'p',
                    { class: 'hint' },
                    `Click ${words()[0]} in ${words()[1]}, or drag across an area of it, to anchor a comment there.`
                )
            );
        }
        kids.push(...open.map((t) => threadCard(t, n.get(t.id))));
        if (!open.length && !S.draft && !S.mode) {
            kids.push(
                h(
                    'div',
                    { class: 'empty' },
                    h('p', {}, 'No open comments.'),
                    h(
                        'button',
                        { type: 'button', class: 'btn', disabled: S.offline, onclick: () => setMode(true) },
                        icon('comment'),
                        `Comment on ${words()[1]}`
                    )
                )
            );
        }
        if (done.length) {
            const d = h(
                'details',
                { class: 'resolved-group', ontoggle: () => (S.showResolved = d.open) },
                h('summary', {}, `Resolved (${done.length})`),
                done.map((t) => threadCard(t, n.get(t.id)))
            );
            d.open = S.showResolved;
            kids.push(d);
        }
        drawing = true;
        list.replaceChildren(...kids);
        panelCount.textContent = open.length ? String(open.length) : '';
        countEl.textContent = open.length ? String(open.length) : '';
        if (key) {
            const el = list.querySelector(`[data-key="${CSS.escape(key)}"]`);
            if (el) {
                el.focus();
                el.setSelectionRange(...sel);
            }
        }
        if (tid) {
            [...list.querySelectorAll(`[data-tid="${tid}"] button`)].find((b) => name(b) === name(f))?.focus();
        }
        drawing = false;
        markRead();
    };

    // an agent-resolved thread is seen once the pointer or the keyboard is on it, and joins the resolved ones when both
    // have left, so it never moves from under either. watched on the list, which outlives its cards
    const look = (e) => {
        const t = S.threads.find((x) => x.id === e.target.closest?.('.thread')?.dataset.tid);
        if (!drawing && t && unseen(t)) {
            see(t, true);
            S.held = t.id;
        }
    };
    const leave = (e) => {
        // focus moving on within the list is left to its focusin, when the redraw can keep it
        if (drawing || !S.held || (e.type === 'focusout' && list.contains(e.relatedTarget))) {
            return;
        }
        const card = list.querySelector(`[data-tid="${S.held}"]`);
        const to = e.type === 'focusout' ? e.relatedTarget : document.activeElement;
        if (!card?.matches(':hover') && !card?.contains(to)) {
            S.held = null;
            renderPanel();
        }
    };
    for (const [n, f] of [
        ['mouseover', look],
        ['focusin', look],
        ['mouseover', leave],
        ['focusin', leave],
        ['mouseleave', leave],
        ['focusout', leave]
    ]) {
        list.addEventListener(n, f);
    }

    let known = null;
    const loadThreads = async () => {
        const [e, r] = await tryCatch(api(`/api/s/${id}/comments`));
        if (e || S.gone) {
            return;
        }
        S.threads = r.threads;

        // what the agent did since the last load is said in a toast, and a thread it resolved counts as not yet seen;
        // the first load only takes stock
        const n = numbers();
        const now = new Map();
        let asks = null;
        for (const t of r.threads) {
            const replies = t.comments.filter((c) => c.author === 'agent').length;
            const done = !!t.resolved_at && t.resolved_by === 'agent';
            const [r0, d0] = known?.get(t.id) ?? (known ? [0, false] : [replies, done]);

            // a proposal that just came waits for Approve or Ask for changes, which may be below the fold
            if (replies > r0 && proposed(t)) {
                asks = t.id;
            }
            const did = [replies > r0 && 'replied to', done && !d0 && 'resolved'].filter(Boolean);
            if (done && !d0) {
                see(t, false);
            }
            if (did.length) {
                toast(
                    `Agent ${did.join(' and ')} ${t.kind === 'apply' ? 'your Apply' : `comment ${n.get(t.id)}`}${done && !d0 && t.edits_left > 0 ? `, with ${plural(t.edits_left, 'edit')} still pending` : ''}`,
                    'note'
                );
            }
            now.set(t.id, [replies, done]);
        }
        known = now;

        // "working" lapses to "waiting" at its deadline with no event, so reload then
        clearTimeout(S.statusTimer);
        const next = Math.min(...r.threads.map((t) => Date.parse(t.agent?.until ?? '')).filter(Number.isFinite));
        if (Number.isFinite(next)) {
            S.statusTimer = setTimeout(loadThreads, next - Date.now() + STATUS_SLACK_MS);
        }
        if (S.panel === null) {
            setPanel(r.threads.some((t) => !t.resolved_at) && innerWidth > SHEET_W);
        }
        renderPanel();
        renderTools(S.tools);
        sendPins();
        if (asks && S.panel) {
            list.querySelector(`[data-tid="${asks}"] .review-row`)?.scrollIntoView({ block: 'nearest' });
        }
    };

    // frame messages: only from this stage's origin and this frame

    addEventListener('message', (e) => {
        if (e.origin !== S.meta.frameOrigin || e.source !== frame.contentWindow) {
            return;
        }
        const m = e.data;
        if (!m || m.da !== 1 || typeof m.type !== 'string') {
            return;
        }
        if (m.type === 'ready') {
            problem = said = null;
            threwQuiet = false;
            setThrew(0);
            clearTimeout(lost);
            lost = setTimeout(() => {
                if (S.meta.live && liveState === 'attached' && toolsBar.hidden && !problem && !quiet) {
                    problem = NO_APP;
                    setLive();
                }
            }, LOST_MS);
            inspectBtn.hidden = statsBtn.hidden = true;
            document.body.classList.remove('inspecting');
            renderTools(null);
            post({ type: 'theme', theme: theme() });
            post({ type: 'mode', on: S.mode });
            post({ type: 'fullscreen', on: isFull() });
            post({ type: 'zoom', s: S.at?.s ?? 1 });
            sendPins();
        } else if (m.type === 'anchor') {
            const a = cleanAnchor(m.anchor);
            if (!a?.path) {
                return;
            }
            const also = cleanAlso(m.also);
            if (also.length) {
                a.also = also;
            }
            S.draft = a;
            if (!S.draftText && !S.draftImages.length && S.stash.has(draftKey(a))) {
                [S.draftText, S.draftImages] = S.stash.get(draftKey(a));
                S.stash.delete(draftKey(a));
            }
            S.draftAt = validAt(m.at) ?? S.draftAt;
            setPanel(true);
            renderPanel();
            renderDraft();
        } else if (m.type === 'at') {
            if (!S.draft) {
                return;
            }

            // what the comment is on has left the page: the box stays where it was, as one off the view
            S.draftAt = validAt(m.at) ?? (S.draftAt && { ...S.draftAt, shown: false });
            placeDraft();
        } else if (m.type === 'mode') {
            setMode(!S.mode);
        } else if (m.type === 'fullscreen') {
            setFull(m.on === true);
        } else if (m.type === 'tools') {
            found();
            const st = cleanTools(m.state);

            // the frame writes an edit: what Apply sent is no longer all of them
            const now = saving(st);
            if (now && !writing) {
                localStorage.removeItem(appliedKey);
            }
            writing = now;
            renderTools(st);
        } else if (m.type === 'errors') {
            setThrew(bounded(m.n));
        } else if (m.type === 'inspector') {
            inspectBtn.hidden = m.available !== true;
            inspectBtn.setAttribute('aria-pressed', String(m.open === true));
            document.body.classList.toggle('inspecting', m.open === true && m.popped !== true);
            if (m.open === true && m.popped !== true && innerWidth <= SHEET_W && S.panel) {
                setPanel(false);
            }
        } else if (m.type === 'stats') {
            statsBtn.hidden = m.available !== true;
            statsBtn.setAttribute('aria-pressed', String(m.open === true));
        } else if (m.type === 'dismiss') {
            dismiss();
        } else if (m.type === 'pin') {
            const t = S.threads.find((x) => x.id === m.tid);
            if (!t) {
                return;
            }
            setPanel(true);
            focusThread(t, false);
            list.querySelector(`[data-tid="${t.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: SMOOTH });
        } else if (m.type === 'version') {
            onVersion();
        } else if (m.type === 'saving' && typeof m.save === 'string') {
            S.saving.add(m.save);
        } else if (m.type === 'live') {
            clearTimeout(lost);

            // the page can post here as the frame does: it picks one of Director's messages, or its words are shown as its
            // own, on one line and with no quote of theirs to end the one they are shown in
            const known = Object.hasOwn(PROBLEMS, m.code) && (m.code !== 'old' || ENGINE_RE.test(m.version));
            problem = known ? PROBLEMS[m.code](m.version) : null;
            said = (!known && tidy(m.problem, PAGE_TEXT_MAX)) || null;
            setLive();
        }
    });

    // esc closes the draft first, then leaves comment mode; C toggles it when not typing (the page sends its own)
    const dismiss = () => (!discardPop.hidden ? closeDiscard() : S.draft ? closeDraft(true) : S.mode && setMode(false));

    // a paused app's editor keys reach it from here too, so a click in a sidebar does not strand them: all but the
    // keys a field types, and the release of each one passed on wherever it lands. so does Enter in comment mode,
    // pressed on no control, which starts a comment there
    const held = new Set();
    const pass = (e) => {
        const { type, key, code, shiftKey, metaKey, ctrlKey, repeat } = e;
        post({ type: 'key', on: type, key, code, shiftKey, metaKey, ctrlKey, repeat });
        held[type === 'keydown' ? 'add' : 'delete'](code);
    };
    const typing = (e) => !!e.target.closest?.('input, textarea, select, [contenteditable]');
    const editing = (e) =>
        !toolsBar.hidden &&
        !S.playing &&
        !typing(e) &&
        !e.target.closest?.('[popover]') &&
        !e.altKey &&
        (e.metaKey || e.ctrlKey
            ? e.code === 'KeyZ'
            : EDIT_KEYS.test(e.code) || (e.code === 'Enter' && S.mode && !S.draft && e.target === document.body));
    addEventListener('keydown', (e) => {
        // Tab stays inside an open confirm
        const box = e.key === 'Tab' && e.target.closest?.('[role="alertdialog"]');
        if (box) {
            const all = [...box.querySelectorAll('button')];
            e.preventDefault();
            return all.at((all.indexOf(e.target) + (e.shiftKey ? -1 : 1)) % all.length).focus();
        }

        // esc with nothing here to close goes on to the app, where it deselects
        if (e.key === 'Escape' && dismiss() !== false) {
            return;
        }
        if (e.code === 'KeyP' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !toolsBar.hidden) {
            e.preventDefault();
            post({ type: 'tool', id: e.altKey ? 'step' : 'play' });
            return frame.focus();
        }
        if (editing(e)) {
            return pass(e);
        }
        if (e.key.toLowerCase() === 'c' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e)) {
            setMode(!S.mode);
        }
    });
    addEventListener('keyup', (e) => held.has(e.code) && pass(e));
    addEventListener('blur', () => held.forEach((code) => pass({ type: 'keyup', key: '', code })));

    const es = new EventSource(`/api/events/${id}`);
    es.addEventListener('version', (e) => onVersion(JSON.parse(e.data).save));
    es.addEventListener('comments', debounce(loadThreads, 100));
    es.addEventListener('presence', (e) => setPresence(JSON.parse(e.data).state));
    es.addEventListener('live', (e) => setLive(JSON.parse(e.data).state));
    es.addEventListener('edits', (e) => {
        toast(`Agent cleared ${plural(JSON.parse(e.data).cleared, 'edit')}`, 'note');

        // the frame's status of an edit cleared elsewhere, which may have come first, names the agent
        clearedAt = Date.now();
        renderTools(S.tools);
    });

    // a restarted daemon knows no sessions yet and sends no change, so reread on every (re)connect
    es.addEventListener('open', async () => {
        const [e, m] = await tryCatch(api(`/api/s/${id}`));
        if (e) {
            return;
        }
        setPresence(m.presence);
        setLive(m.live?.state);
    });

    // stopped, what needs the daemon is off (comment mode, Apply, Discard, sending), and what was typed stays;
    // back, the threads are read again
    const stopped = offline(es, (on) => {
        S.offline = on;
        nameMode();
        renderTools(S.tools);
        renderPanel();
        pop.querySelector('textarea')?.dispatchEvent(new Event('input'));
        if (!on) {
            loadThreads();
        }
    });
    es.addEventListener('deleted', () => {
        S.gone = true;
        es.close();
        document.title = 'Stage deleted';
        document.body.classList.remove('viewer', 'panel-open', 'inspecting');
        app.replaceChildren(notice('This stage was deleted', null, true));
    });

    document.body.classList.add('viewer');
    app.replaceChildren(header, stopped, h('main', { class: 'stage' }, frameCol, inspectPanel, panel));
    if (S.panel !== null) {
        setPanel(S.panel === '1');
    }
    loadFrame();
    renderPanel();
    loadThreads();
};

// hover tooltips for every titled control: some browsers show a title late or not at all. a title moves to
// data-tip on hover, so code that sets a title later still shows it
const TIP_DELAY = 300;
const TIP_GAP = 6;
const tips = () => {
    const tip = h('div', { class: 'tip', role: 'tooltip', hidden: true });
    document.body.append(tip);
    let timer = 0;
    let on = null;

    // the control whose tip shows, which follows what the control says while it does
    let shown = null;
    new MutationObserver(() => shown?.dataset.tip && !tip.hidden && (tip.textContent = shown.dataset.tip)).observe(
        document.body,
        { subtree: true, attributes: true, attributeFilter: ['data-tip'] }
    );
    const take = (el) => {
        if (!el.title) {
            return;
        }
        el.dataset.tip = el.title;
        el.removeAttribute('title');
    };
    const hide = () => {
        clearTimeout(timer);
        tip.hidden = true;
        on = shown = null;
    };
    const show = (el) => {
        take(el);
        if (!el.dataset.tip || !el.isConnected) {
            return;
        }
        tip.textContent = el.dataset.tip;
        tip.hidden = false;
        shown = el;
        const r = el.getBoundingClientRect();
        const [w, ht] = [tip.offsetWidth, tip.offsetHeight];
        const below = r.bottom + TIP_GAP + ht <= innerHeight;
        tip.style.left = `${Math.max(TIP_GAP, Math.min(innerWidth - w - TIP_GAP, r.left + r.width / 2 - w / 2))}px`;
        tip.style.top = `${below ? r.bottom + TIP_GAP : r.top - TIP_GAP - ht}px`;
    };
    const target = (e) => e.target.closest?.('button[title], a[title], [data-tip]');
    addEventListener('pointerover', (e) => {
        const el = target(e);
        if (el === on) {
            return;
        }
        hide();
        if (!el) {
            return;
        }
        on = el;
        take(el);
        timer = setTimeout(() => show(el), TIP_DELAY);
    });

    // the pointer left for the app's frame, or the window, which no pointerover here tells of
    addEventListener('pointerout', (e) => on && !on.contains(e.relatedTarget) && hide());
    addEventListener('blur', hide);
    addEventListener('pointerdown', hide, true);
    addEventListener('scroll', hide, true);
    addEventListener('focusin', (e) => {
        const el = target(e);
        if (el?.matches(':focus-visible')) {
            show(el);
        }
    });
    addEventListener('focusout', hide);
};

const boot = () => {
    tips();
    const m = location.pathname.match(/^\/stage\/([0-9a-f-]{36})\/?$/);
    if (m) {
        viewer(m[1]);
    } else {
        gallery();
    }
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}
