// the scene tools on a live app: a hud, selection, gizmos, comments with captures and pins, undo, and edits kept in
// the stage db by entity path. the engine is the app's own, read through the bridge
import {
    BoundingBox,
    BoundingBoxGizmo,
    CameraGizmo,
    Color,
    Entity,
    Gizmo,
    GraphNode,
    Grid,
    IconGizmo,
    Layer,
    LAYERID_DEPTH,
    LAYERID_SKYBOX,
    LightGizmo,
    OutlineRenderer,
    Picker,
    Quat,
    Ray,
    RotateGizmo,
    ScaleGizmo,
    ShaderPass,
    TranslateGizmo,
    Vec3,
    version
} from 'playcanvas';

import {
    CHANNELS,
    EDITS,
    MAX_SELECTION,
    anchorAttrs,
    createHistory,
    docIdOf,
    satisfies,
    editState,
    editWrite,
    nodesAt,
    pathOf,
    round,
    sameOn,
    sameTransform,
    validEdit
} from './core.mjs';
import { createStats } from './stats.mjs';
import { DISCARD_SENT, PATHS_MAX, REASONS, TOOLS, worded } from './words.mjs';

const PICK_SLOP = 4;

// how long a click on an entity the picker can't draw says why
const UNPICKABLE_MS = 6000;
const CLICK_SLOP = 4;
const SNAP = { translate: 0.1, rotate: 15, scale: 0.1 };
const TOOL_KEYS = { 1: 'translate', 2: 'rotate', 3: 'scale' };

// the play and step keys are heard with ⌘ on a Mac and Ctrl off one. our hotkeys stop the event before the app (or the
// browser's print) hears it
const MAC = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');

// whether the mini-stats were showing, kept across the app's reloads
const STATS_KEY = 'director-ministats';

// what a reload of this tab keeps, in sessionStorage: whether the app was paused, the editor camera's world position
// and rotation ([x, y, z, qx, qy, qz, qw]), and the selected entities' paths
const PAUSED_KEY = 'director-paused';
const CAMERA_KEY = 'director-camera';
const SELECTION_KEY = 'director-selection';

// step runs the app's update once with this delta
const STEP_DT = 1 / 60;

// the editor camera's first orbit point, this far ahead when the scene gives no better one
const FOCUS_DEFAULT = 5;

// F frames what it focuses this many times its radius away, no nearer than this, and no farther than this share of
// the far clip, so a dome round the scene (a sky) isn't framed from where everything is clipped
const FOCUS_FIT = 3;
const FOCUS_MIN = 0.5;
const FOCUS_FAR = 0.5;

// the editor camera eases its moves, turns and zooms, settling in about 60 ms (camera-controls' 0.98 takes 150)
const EASE = 0.95;

// the roll a drive starts from eases out at this damping, gentler than its moves
const LEVEL = 0.99;

// the keys that fly the editor camera
const FLY_KEYS = /^(Key[WASDQE]|Arrow(Up|Down|Left|Right)|Page(Up|Down))$/;

// the editor keys the inspector's frame passes on to a paused app, as it does Z with ⌘ or Ctrl
const SIDE_KEYS = /^(Digit[123]|Key[FGUXWASDQE]|Bracket(Left|Right)|Escape)$/;

// [ and ] step the selection through what a click could select
const STEP_KEYS = { BracketLeft: -1, BracketRight: 1 };

// entities the app adds after attach get their edits on this beat
const APPEAR_MS = 500;

// an edit marked as moved by the app loses the mark once its entity has not moved for this many beats
const REST_BEATS = 2;

// an edit the source has taken says so for this long
const FOLDED_MS = 5000;

// with Director stopped, an edit is sent again after this long, then twice as long each time up to the longest
const RETRY_MS = 1000;
const RETRY_MAX_MS = 4000;

// the states of an edit that is not simply applied, each said beside the edit count with the first of its paths
const NOTES = ['differs', 'shared', 'missing', 'driven'];

// an edit cleared from elsewhere says so for this long
const CLEARED_MS = 5000;

// Enter's comment waits for the canvas to keep one size over this many frames in a row, for at most this many
const STEADY_FRAMES = 2;
const STEADY_MAX = 30;

// the db takes this many writes at once (the daemon's DB_BATCH_MAX)
const DB_BATCH = 50;

// what places each channel of an edit on its entity
const SETTERS = { pos: 'setLocalPosition', rot: 'setLocalEulerAngles', scale: 'setLocalScale' };

// layers that hold no pickable scene
const UNPICKED = ['Immediate', 'Skybox', 'Depth', 'UI'];
const SELECT_COLOR = new Color(1, 1, 1);

// the viewer's comment orange, gamma-encoded, since the outline pass draws it a gamma step darker
const COMMENT_COLOR = new Color(...[255, 102, 0].map((v) => (v / 255) ** (1 / 2.2)));

const MAX_AREA_OBJECTS = 16;
const AREA_IMAGE_PX = 800;
const AREA_IMAGE_QUALITY = 0.85;

// the gallery's thumbnail of a live app is taken this long after the tools are ready
const THUMB_AFTER_MS = 3000;
const OBJECT_IMAGE_PAD = 0.25;
const OBJECT_IMAGE_PAD_PX = 48;
const CSS_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
// a capture waits this long for the page's ui to draw (its fonts and images to load), then keeps the canvas alone
const PAGE_IMAGE_MS = 3000;
const SKEW_EPS = 1e-4;

// whether the ground grid shows while paused, kept across reloads
const GRID_KEY = 'director-grid';

// the app's html over its canvas (a hud, a splash) hides while paused, so the world shows as in the editor, unless the
// UI toggle (U) shows it to look at or comment on; director's own panels stay
const UI_KEY = 'director-ui';
const UI_HIDDEN =
    'body :not(:has(canvas[data-director-tools]), canvas[data-director-tools], director-tools, director-stats, .pc-inspector) { visibility: hidden !important; }';

// the inspector's toolbar beside the app, lined up with the viewer's: the tools strip's height, the comments panel's
// heading and padding, and no divider left over from the buttons hidden around it
const INSPECTOR_SIDE_CSS =
    '.pci-toolbar { box-sizing: border-box; height: 40px; padding: 0 8px 0 16px; flex-wrap: nowrap; } .pci-toolbar .pci-title { font-size: 15px; } .pci-toolbar .pci-sep { display: none; }';

// the gizmo is off while what it moves is this near the view, or behind it, as after View from camera; well inside
// FOCUS_MIN, so F on a camera doesn't park the view on the cutoff, where an orbit flickers the gizmo on and off
const GIZMO_MIN_DEPTH = FOCUS_MIN / 2;

const ICONS = {
    translate: 'M12 2v20M2 12h20m-7 7-3 3-3-3m10-10 3 3-3 3M9 5l3-3 3 3M5 15l-3-3 3-3',
    rotate: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8|M21 3v5h-5',
    scale: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
    world: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20|M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20',
    local: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z|m3.3 7 8.7 5 8.7-5M12 22V12',
    snap: 'm6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15|m5 8 4 4m3 3 4 4',
    grid: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z|M3 9h18|M3 15h18|M9 3v18|M15 3v18',
    ui: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z|M2 8h20|M6 4v4|M10 4v4',
    undo: 'M9 14 4 9l5-5|M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
    play: 'M6 4v16l14-8z',
    pause: 'M7 4v16M17 4v16',
    step: 'M5 4v16l10-8z|M19 4v16',
    apply: 'M18 6 7 17l-5-5|m22 10-7.5 7.5L13 16',
    discard: 'M4 7h16|M10 11v6|M14 11v6|M6 7l1 13h10l1-13|M9 7V4h6v3',
    focus: 'M3 7V5a2 2 0 0 1 2-2h2|M17 3h2a2 2 0 0 1 2 2v2|M21 17v2a2 2 0 0 1-2 2h-2|M7 21H5a2 2 0 0 1-2-2v-2|M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    view: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z|M16 13l5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5',
    redo: 'm15 14 5-5-5-5|M20 9H9.5a5.5 5.5 0 0 0 0 11H13'
};

const STYLE = `
:host { all: initial; position: fixed; z-index: 2147483646; display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
    font: 12px/1.4 -apple-system, BlinkMacSystemFont, sans-serif; --panel: #f6f7f4e6; --ink: #1d2320; --line: #c8cec8; --tool: #ff6600; --danger: #d34141; }
@media (prefers-color-scheme: dark) { :host(:not([data-theme="light"])) { --panel: #1d2220e6; --ink: #e3e8e4; --line: #333b37; } }
:host([data-theme="dark"]) { --panel: #1d2220e6; --ink: #e3e8e4; --line: #333b37; }
.tools { display: flex; gap: 2px; padding: 3px; background: var(--panel); border: 1px solid var(--line); border-radius: 7px; }
button { position: relative; display: grid; place-items: center; color: var(--ink); background: transparent; border: 0; border-radius: 5px; padding: 6px; cursor: pointer; }
button:hover { background: color-mix(in srgb, var(--tool) 18%, transparent); }
button[aria-pressed="true"] { background: var(--tool); color: #fff; }
button:disabled { cursor: default; }
button:disabled > * { opacity: 0.4; }
button[data-tip]:is(:hover, :focus-visible)::after { content: attr(data-tip); position: absolute; top: calc(100% + 8px); left: 0;
    width: max-content; max-width: 300px; padding: 5px 8px; border-radius: 5px; background: var(--ink); color: var(--panel);
    font: 12px/1.4 -apple-system, BlinkMacSystemFont, sans-serif; text-align: left; white-space: pre-line; pointer-events: none;
    z-index: 1; }
button[data-tip][data-off]:disabled:is(:hover, :focus-visible)::after { content: attr(data-tip) "\\A" attr(data-off); }
button[hidden], .sep:has(+ button[hidden]) { display: none; }
button:focus-visible { outline: 2px solid var(--tool); outline-offset: 1px; }
svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.sep { width: 1px; margin: 3px 4px; background: var(--line); }
p { margin: 0; padding: 2px 6px; border-radius: 4px; background: var(--panel); color: var(--ink); font: 11px/1.4 ui-monospace, monospace; max-width: 360px; }
p:empty { display: none; }
.confirm { display: flex; flex-direction: column; gap: 4px; width: 280px; padding: 12px 12px 10px; border: 1px solid var(--line);
    border-radius: 7px; background: var(--panel); color: var(--ink); }
.confirm[hidden] { display: none; }
.tools:has(~ .confirm:not([hidden])) button::after { content: none; }
.confirm strong { font-weight: 600; }
.confirm span { opacity: 0.7; font-size: 12px; }
.confirm div { display: flex; justify-content: flex-end; gap: 6px; margin-top: 8px; }
.confirm button { padding: 4px 10px; font-weight: 600; }
.confirm .danger { background: var(--danger); color: #fff; }
.confirm .danger:hover { background: var(--danger); filter: brightness(1.1); }
[data-action="space"][aria-pressed="true"] .world, [data-action="space"]:not([aria-pressed="true"]) .local { display: none; }
.count { position: absolute; top: -3px; right: -3px; min-width: 14px; padding: 0 3px; border-radius: 7px; background: var(--tool);
    color: #fff; font: 600 10px/14px -apple-system, BlinkMacSystemFont, sans-serif; }
.count:empty { display: none; }
:host([data-playing]) .tools > :not([data-action="play"]) { opacity: 0.45; }
.edge { position: fixed; box-shadow: inset 0 0 0 2px var(--tool); pointer-events: none; opacity: 0; transition: opacity 0.2s; }
:host([data-playing]) .edge { opacity: 1; }
`;

const attempt = (f) => {
    try {
        return [null, f()];
    } catch (e) {
        return [e];
    }
};
const settle = (p) =>
    p.then(
        (v) => [null, v],
        (e) => [e]
    );

// by its tag: a field of the inspector's frame is no HTMLElement of this window
const typing = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

// a url's bytes as a data: url, or null where they can't be read; fonts and images repeat across captures, so kept
const inlined = new Map();
const dataUrl = (u) => {
    if (!inlined.has(u)) {
        inlined.set(
            u,
            settle(fetch(u).then((r) => (r.ok ? r.blob() : null))).then(
                ([, b]) =>
                    b &&
                    new Promise((ok) => {
                        const f = new FileReader();
                        f.onload = () => ok(f.result);
                        f.onerror = () => ok(null);
                        f.readAsDataURL(b);
                    })
            )
        );
    }
    return inlined.get(u);
};

// a stylesheet as text, its urls (fonts, images) inlined against where it was loaded from; another origin's is
// fetched, and left out if that fails too
const cssOf = async (sheet) => {
    const base = sheet.href ?? document.baseURI;
    const [e, rules] = attempt(() => [...sheet.cssRules]);
    const text = e
        ? ((await settle(fetch(sheet.href).then((r) => (r.ok ? r.text() : ''))))[1] ?? '')
        : (
              await Promise.all(
                  rules.map((r) => (r instanceof CSSImportRule && r.styleSheet ? cssOf(r.styleSheet) : r.cssText))
              )
          ).join('\n');
    const urls = [...new Set([...text.matchAll(CSS_URL)].map((m) => m[2]).filter((u) => !/^(data:|#)/.test(u)))];
    const found = new Map(await Promise.all(urls.map(async (u) => [u, await dataUrl(new URL(u, base).href)])));
    const css = text.replace(CSS_URL, (m, _, u) => (found.get(u) ? `url("${found.get(u)}")` : m));
    const media = sheet.media?.mediaText;
    return media ? `@media ${media} {${css}}` : css;
};

/**
 * The page as it shows, as an svg image the size of the viewport: its html over the app's canvas (a game's hud)
 * then shows in a capture. The canvas shows `snap`, director's own ui (`ours`) and comment overlay are left out.
 * Null where the browser won't draw it.
 */
const pageImage = async (canvas, snap, ours) => {
    const doc = document.documentElement;
    const copy = doc.cloneNode(true);
    const to = [copy, ...copy.querySelectorAll('*')];
    const imgs = [];
    for (const [i, o] of [doc, ...doc.querySelectorAll('*')].entries()) {
        const t = to[i];
        if (
            (o.parentElement === doc && o !== document.head && o !== document.body) ||
            /^(SCRIPT|STYLE|LINK)$/.test(o.tagName)
        ) {
            t.remove();
        } else if (ours.has(o)) {
            t.style.setProperty('visibility', 'hidden', 'important');
        } else if (o instanceof HTMLCanvasElement) {
            const u = o === canvas ? snap : attempt(() => o.toDataURL())[1];
            if (u) {
                t.style.setProperty('background', `url("${u}") 0 0 / 100% 100% no-repeat`, 'important');
            }
        } else if (o instanceof HTMLImageElement && o.currentSrc) {
            imgs.push(
                dataUrl(o.currentSrc).then((u) => {
                    t.removeAttribute('srcset');
                    if (u) {
                        t.src = u;
                    }
                })
            );
        }
    }
    const sheets = [...document.styleSheets, ...document.adoptedStyleSheets].filter((s) => !s.disabled);
    const [css] = await Promise.all([Promise.all(sheets.map(cssOf)), Promise.all(imgs)]);
    const style = document.createElement('style');

    // in the svg the page's root is the svg, not its html
    style.textContent = css.join('\n').replace(/:root\b/g, 'html');
    copy.prepend(style);
    const [w, h] = [doc.clientWidth, doc.clientHeight];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(copy)}</foreignObject></svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return (await settle(img.decode()))[0] ? null : img;
};

const svg = (name, cls) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    if (cls) {
        s.setAttribute('class', cls);
    }
    for (const d of ICONS[name].split('|')) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', d);
        s.append(p);
    }
    return s;
};

const read = (e) => {
    const [p, r, s] = [e.getLocalPosition(), e.getLocalEulerAngles(), e.getLocalScale()];
    return { pos: round([p.x, p.y, p.z]), rot: round([r.x, r.y, r.z]), scale: round([s.x, s.y, s.z]) };
};
const place = (e, t, keys = CHANNELS) => {
    for (const k of keys) {
        e[SETTERS[k]](...t[k]);
    }
};

/** the hud over the app's canvas: tools, the selection and a status line, in an open shadow root */
const createHud = (canvas) => {
    const host = document.createElement('director-tools');
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const button = (attrs, ...kids) => {
        const b = document.createElement('button');
        b.type = 'button';
        for (const [k, v] of Object.entries(attrs)) {
            b.setAttribute(k, v);
        }
        b.append(...kids);
        return b;
    };
    const sep = () => Object.assign(document.createElement('span'), { className: 'sep' });
    const tools = Object.assign(document.createElement('div'), { className: 'tools' });
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', 'Director tools');
    const btn = {
        play: button({ 'data-action': 'play', 'aria-pressed': 'true' }, svg('play')),
        step: button({ 'data-action': 'step', disabled: '' }, svg('step')),
        focus: button({ 'data-action': 'focus', disabled: '' }, svg('focus')),
        view: button({ 'data-action': 'view', disabled: '' }, svg('view')),
        translate: button({ 'data-tool': 'translate', 'aria-pressed': 'true' }, svg('translate')),
        rotate: button({ 'data-tool': 'rotate', 'aria-pressed': 'false' }, svg('rotate')),
        scale: button({ 'data-tool': 'scale', 'aria-pressed': 'false' }, svg('scale')),
        space: button(
            { 'data-action': 'space', 'aria-pressed': 'false' },
            svg('world', 'world'),
            svg('local', 'local')
        ),
        snap: button({ 'data-action': 'snap', 'aria-pressed': 'false' }, svg('snap')),
        grid: button({ 'data-action': 'grid', 'aria-pressed': 'false' }, svg('grid')),
        ui: button({ 'data-action': 'ui', 'aria-pressed': 'false' }, svg('ui')),
        undo: button({ 'data-action': 'undo' }, svg('undo')),
        redo: button({ 'data-action': 'redo' }, svg('redo')),
        discard: button({ 'data-action': 'discard', disabled: '' }, svg('discard')),
        send: button(
            { 'data-action': 'send', disabled: '' },
            svg('apply'),
            Object.assign(document.createElement('span'), { className: 'count' })
        )
    };

    // a tool's name and tooltip, from the words the viewer has too, as its state is now; and why it is off, by a
    // code the viewer words the same
    const alone = window.parent === window;
    const name = (id, s) => {
        const [label, tip] = TOOLS[id]({ pressed: btn[id].getAttribute('aria-pressed') === 'true', alone, ...s });
        btn[id].setAttribute('aria-label', label);
        btn[id].dataset.tip = tip;
    };
    const why = (id, code) => {
        btn[id].dataset.why = code;
        btn[id].dataset.off = REASONS[code] ?? '';
    };
    for (const id of Object.keys(btn)) {
        name(id);
    }
    tools.append(
        btn.play,
        btn.step,
        sep(),
        btn.focus,
        btn.view,
        sep(),
        btn.translate,
        btn.rotate,
        btn.scale,
        sep(),
        btn.space,
        btn.snap,
        btn.grid,
        btn.ui,
        sep(),
        btn.undo,
        btn.redo,
        sep(),
        btn.discard,
        btn.send
    );
    const selection = document.createElement('p');
    selection.className = 'selection';
    const status = document.createElement('p');
    status.className = 'status';
    status.setAttribute('role', 'status');
    // Discard asks first: the edits are gone once the page reloads
    const confirm = Object.assign(document.createElement('div'), { className: 'confirm', hidden: true });
    confirm.setAttribute('role', 'alertdialog');
    const title = document.createElement('strong');
    const ask = document.createElement('span');
    const choices = document.createElement('div');
    choices.append(
        button({ 'data-confirm': 'cancel' }, 'Cancel'),
        button({ 'data-confirm': 'discard', class: 'danger' }, 'Discard')
    );
    confirm.append(title, ask, choices);
    root.append(style, tools, confirm, selection, status);

    // in the viewer, the viewer draws the toolbar above the app from the state we report; on its own, it is over the canvas
    if (!alone) {
        return { host, tools, btn, selection, status, root, confirm, title, ask, name, why };
    }
    document.documentElement.append(host);

    // playing, an edge around the canvas, as the viewer draws around the app
    const edge = Object.assign(document.createElement('div'), { className: 'edge' });
    root.append(edge);

    // the hud follows the canvas wherever the app's layout puts it, and the viewer's theme
    const follow = () => {
        const r = canvas.getBoundingClientRect();
        host.style.left = `${Math.max(0, r.left) + 12}px`;
        host.style.top = `${Math.max(0, r.top) + 12}px`;
        Object.assign(edge.style, {
            left: `${r.left}px`,
            top: `${r.top}px`,
            width: `${r.width}px`,
            height: `${r.height}px`
        });
        const t = document.documentElement.dataset.theme;
        if (t) {
            host.dataset.theme = t;
        } else {
            delete host.dataset.theme;
        }
    };
    const loop = () => (follow(), requestAnimationFrame(loop));
    loop();
    return { host, tools, btn, selection, status, root, confirm, title, ask, name, why };
};

export const mountTools = async (entry) => {
    const { app } = entry;
    const director = globalThis[Symbol.for('playcanvas.director')];
    const canvas = app.graphicsDevice.canvas;
    const db = (await window.agent?.use('db')) ?? null;
    const col = db?.collection(EDITS);
    const label = document.title || 'App';

    // our own entities (the gizmos' roots) never count as the app's
    const mine = new Set();
    const isMine = (e) => {
        for (let n = e; n; n = n.parent) {
            if (mine.has(n)) {
                return true;
            }
        }
        return false;
    };
    const pathOfE = (e) => pathOf(e, app.root);
    const appNodesAt = (path) => nodesAt(app.root, path).filter((n) => n instanceof Entity && !isMine(n));

    // the camera the tools look through: the app's last enabled camera drawing to the screen
    const findCam = () =>
        app.systems.camera.cameras
            .filter((c) => c.enabled && c.entity.enabled && !c.renderTarget && !isMine(c.entity))
            .at(-1)?.entity ?? null;
    let cam = findCam();
    while (!cam) {
        await new Promise((r) => app.once('frameend', r));
        cam = findCam();
    }
    const first = col ? await settle(col.get()) : null;

    // everything below registers its listeners inside ours(), so they are the tools', not the app's
    return director.ours(() => setup());
    function setup() {
        // `app.on('update')` made in our scope during this setup goes to our list, which runs only while paused;
        // made later (the inspector's) it goes to both, so the inspector reads the app playing and paused
        const updates = new Set();
        const appOn = app.on;
        let both = false;
        app.on = function (name, cb, scope) {
            if (name !== 'update' || !director.inOurs()) {
                return appOn.call(this, name, cb, scope);
            }
            const h = { off: () => updates.delete(h), run: (dt) => cb.call(scope, dt) };
            updates.add(h);
            if (!both) {
                return h;
            }
            const real = appOn.call(this, name, cb, scope);
            return { off: () => (h.off(), real.off()) };
        };

        const hud = createHud(canvas);

        // what is under the root as we arrive is the app's: all that is added there while we set up is ours
        const found = new Set(app.root.children);

        // the status line says what just happened, and otherwise which edits are not simply applied: each a code with
        // its entity paths and a count ({ code, paths, n }), worded here for the hud and by the viewer for its strip
        let sayTimer = 0;
        let said = null;
        let notes = [];
        const text = (list) =>
            list
                .map((s) =>
                    worded(s)
                        .map((x) => x.path ?? x)
                        .join('')
                )
                .join(' · ');
        const say = (code, ms = 0, more) => {
            clearTimeout(sayTimer);
            said = code ? { code, ...more } : null;
            hud.status.textContent = text(said ? [said] : notes);
            if (ms) {
                sayTimer = setTimeout(say, ms);
            }
        };

        // picking: the mesh instance under a point, and the entity it belongs to
        const picker = new Picker(app, 1, 1, true);
        const ourLayers = new Set();
        const pickLayers = () =>
            cam.camera.layers
                .map((id) => app.scene.layers.getLayerById(id))
                .filter((l) => l && !ourLayers.has(l) && !UNPICKED.includes(l.name));
        const prepare = () => {
            picker.resize(Math.max(1, canvas.clientWidth | 0), Math.max(1, canvas.clientHeight | 0));
            picker.prepare(cam.camera, app.scene, pickLayers());
        };
        const owner = (node) => {
            let n = node;
            while (n && !(n instanceof Entity)) {
                n = n.parent;
            }
            return n && n !== app.root && !isMine(n) ? n : null;
        };
        const gpuPick = async (x, y) => {
            prepare();
            let [mi] = await picker.getSelectionAsync(x, y);
            if (!mi) {
                [mi] = await picker.getSelectionAsync(
                    Math.max(0, x - PICK_SLOP),
                    Math.max(0, y - PICK_SLOP),
                    PICK_SLOP * 2 + 1,
                    PICK_SLOP * 2 + 1
                );
            }
            const e = mi?.node ? owner(mi.node) : null;
            const p = e && (await picker.getWorldPointAsync(x, y));
            return { e, p: p ? [p.x, p.y, p.z] : null };
        };

        // selection outlines in their own layer, drawn as the editor draws them
        const outlineLayer = new Layer({ name: 'DirectorOutline' });
        app.scene.layers.push(outlineLayer);
        ourLayers.add(outlineLayer);
        const outline = new OutlineRenderer(app, outlineLayer);
        mine.add(outline.outlineCameraEntity);
        const immediate = app.scene.layers.getLayerByName('Immediate');

        let sel = [];
        let hov = null;
        let marked = [];
        let commenting = false;
        let drafting = false;
        let capturing = 0;
        let paused = false;
        let inspector = null;
        const INSPECTOR = '/_frame/live/inspector';

        // the selection is shown while paused; playing, the view is the app's (and the inspector's, when open)
        const shown = () => (commenting || capturing || !paused ? [] : sel);

        const boundsOf = (list, out) => {
            let empty = true;
            for (const e of list) {
                for (const r of e.findComponents('render')) {
                    for (const mi of r.meshInstances) {
                        if (empty) {
                            out.copy(mi.aabb);
                        } else {
                            out.add(mi.aabb);
                        }
                        empty = false;
                    }
                }
            }
            return empty ? null : out;
        };

        const paint = () => {
            outline.removeAllEntities();
            if (capturing) {
                return;
            }
            const on = shown();
            for (const e of on) {
                outline.addEntity(e, SELECT_COLOR);
            }
            for (const e of marked) {
                if (!on.includes(e)) {
                    outline.addEntity(e, COMMENT_COLOR);
                }
            }
            if (commenting && !drafting && hov && !marked.includes(hov)) {
                outline.addEntity(hov, COMMENT_COLOR);
            }
        };

        // the app's own timers run on while paused: an entity it destroys, or takes out of the scene, leaves the
        // selection, the outlines and the gizmos at once, and a mesh it destroys leaves the outline before a frame
        // culls it
        const inScene = (e) => e.isDescendantOf(app.root);
        const prune = () => {
            let stale = !sel.every(inScene) || !marked.every(inScene) || (!!hov && !inScene(hov));
            for (const mi of outline.outlinedMeshInstances) {
                stale ||= !mi.mesh;
            }

            // one it renames or reparents stays selected, under its new path
            const moved = hud.selection.textContent !== sel.map(pathOfE).join(', ');
            if (!stale && !moved) {
                return;
            }
            marked = marked.filter(inScene);
            hov = hov && inScene(hov) ? hov : null;
            if (moved || !sel.every(inScene)) {
                select(sel);
            } else {
                paint();
            }
            placeHelpers();
        };

        // the ground grid, in a layer of the editor camera's alone after the world's transparent part, never picked
        const gridLayer = new Layer({ name: 'DirectorGrid' });
        const world = app.scene.layers.getLayerByName('World');
        if (world) {
            app.scene.layers.insert(gridLayer, app.scene.layers.getTransparentIndex(world) + 1);
        } else {
            app.scene.layers.push(gridLayer);
        }
        ourLayers.add(gridLayer);

        // the engine's grid: anti-aliased 10 m, 1 m and 0.1 m lines that follow the camera and fade out with distance,
        // black over light parts of the scene and white over dark ones (from the editor camera's scene colour), with
        // the axes in their colours
        const gridLines = new Grid(app.graphicsDevice);
        gridLines.contrast = true;
        for (const mi of gridLines.meshInstances) {
            mi.pick = false;
        }
        const grid = new Entity('DirectorGrid');
        mine.add(grid);
        grid.addComponent('render', {
            meshInstances: gridLines.meshInstances,
            layers: [gridLayer.id],
            castShadows: false
        });
        grid.enabled = false;
        app.root.addChild(grid);
        let gridOn = localStorage.getItem(GRID_KEY) !== '0';
        const placeGrid = () => {
            const on = gridOn && paused && !capturing;
            if (grid.enabled !== on) {
                grid.enabled = on;

                // the lines pick their ink from the scene's colour, which the editor camera captures only while it shows
                editor.camera.requestSceneColorMap(on);
                skyInGrab(on);
            }
        };
        // the capture happens where the depth layer is, before the skybox by default: while the grid shows (paused, so
        // only the editor camera and the app's render-target cameras draw), the depth layer moves after the skybox, so
        // the lines pick their ink over a sky too, and goes back after
        let depthAt = -1;
        const skyInGrab = (on) => {
            const L = app.scene.layers;
            const [depth, sky] = [L.getLayerById(LAYERID_DEPTH), L.getLayerById(LAYERID_SKYBOX)];
            if (!depth || !sky) {
                return;
            }
            if (on && depthAt < 0 && L.getOpaqueIndex(depth) < L.getOpaqueIndex(sky)) {
                depthAt = L.getOpaqueIndex(depth);
                L.removeOpaque(depth);
                L.insertOpaque(depth, L.getOpaqueIndex(sky) + 1);
            } else if (!on && depthAt >= 0) {
                L.removeOpaque(depth);
                L.insertOpaque(depth, depthAt);
                depthAt = -1;
            }
        };
        const setGrid = (on) => {
            gridOn = on;
            localStorage.setItem(GRID_KEY, on ? '1' : '0');
            hud.btn.grid.setAttribute('aria-pressed', String(on));
        };
        setGrid(gridOn);

        const uiSheet = attempt(() => new CSSStyleSheet())[1];
        attempt(() => uiSheet?.replaceSync(UI_HIDDEN));
        let uiOn = localStorage.getItem(UI_KEY) === '1';
        const showUi = () => {
            const rest = document.adoptedStyleSheets.filter((x) => x !== uiSheet);
            document.adoptedStyleSheets = uiSheet && paused && !uiOn ? [...rest, uiSheet] : rest;
        };
        const setUi = (on) => {
            uiOn = on;
            localStorage.setItem(UI_KEY, on ? '1' : '0');
            hud.btn.ui.setAttribute('aria-pressed', String(on));
            showUi();
        };
        setUi(uiOn);

        // the editor's helpers, the engine's own as in its editor example: an icon at each camera and light of the app,
        // a selected camera's frustum and a selected light's shape, and corner brackets round the selection's bounds.
        // they keep the scene's depth, so what is behind something draws faint, in a layer before the transform
        // gizmos', which clears it; they draw for the editor camera alone, while paused. their handles would edit clip
        // planes, light ranges and sizes past the kept edits, which hold transforms only, so they are off: the scale
        // gizmo sizes things. a click on an icon selects what it stands for
        const hlayer = Gizmo.createLayer(app, 'DirectorHelpers', undefined, true);
        ourLayers.add(hlayer);

        // the helpers are placed ahead of their own draw each frame, so a change shows on the frame it happens
        app.on('prerender', () => {
            prune();
            placeHelpers();
        });

        // gizmos, created before our canvas listeners so a handle press is known when ours runs, and the transform
        // gizmos before the helpers, so a press on a handle goes to it rather than to an icon behind
        const glayer = Gizmo.createLayer(app, 'DirectorGizmo');
        ourLayers.add(glayer);
        const gizmos = {
            translate: new TranslateGizmo(cam.camera, glayer),
            rotate: new RotateGizmo(cam.camera, glayer),
            scale: new ScaleGizmo(cam.camera, glayer)
        };
        const helpers = {
            icons: new IconGizmo(cam.camera, hlayer),
            cameras: new CameraGizmo(cam.camera, hlayer),
            lights: new LightGizmo(cam.camera, hlayer),
            bounds: new BoundingBoxGizmo(cam.camera, hlayer)
        };
        // a press on an icon names what it stands for, for our click handling, which hears the press too: the click
        // selects it unless something of the scene stands in front of it there (a light inside a model)
        let iconTook = null;
        const pickIcon = (node) => (iconTook = node);
        for (const g of [...Object.values(gizmos), ...Object.values(helpers)]) {
            mine.add(g.root);
            g.on('icon:select', pickIcon);
        }
        for (const h of [helpers.cameras, helpers.lights, helpers.bounds]) {
            h.handles = false;
            h.readout = false;
        }

        // ours too are what the outline and the gizmos put under the root beside their own roots: the outline's camera,
        // the gizmos' guides. all of ours stay last there, wherever the app adds its own after them, so what it looks for
        // from the root (its first camera, say) is its own. only the order of the root's children changes: no entity
        // leaves the hierarchy, so nothing is disabled or drawn anew
        for (const n of app.root.children) {
            if (!found.has(n)) {
                mine.add(n);
            }
        }
        app.root.on('childinsert', (node) => {
            const kids = app.root.children;
            const at = kids.lastIndexOf(node);
            let to = at;
            while (to > 0 && mine.has(kids[to - 1])) {
                to--;
            }
            if (!mine.has(node) && to < at) {
                kids.splice(at, 1);
                kids.splice(to, 0, node);
            }
        });

        // a selected camera or light shows its frustum or shape rather than an icon, which, with the view at the
        // camera (View from camera), would cover the view and take every click
        helpers.cameras.icon = false;
        helpers.lights.icon = false;

        // the cameras and lights of the app, each shown by its icon until selected
        let helperNodes = [];
        const syncIcons = () => {
            const of = (type) => app.root.findComponents(type).map((c) => c.entity);
            helperNodes = [...new Set([...of('camera'), ...of('light')])].filter((e) => !isMine(e));
        };
        // a camera or light at the view, or behind it, shows no icon: the game camera's would fill the view after a pause
        const toHelper = new Vec3();
        const ahead = (e) => toHelper.sub2(e.getPosition(), cam.getPosition()).dot(cam.forward) > cam.camera.nearClip;
        const placeHelpers = () => {
            const on = paused && !commenting && !capturing;
            const picked = on ? shown().filter((e) => !isMine(e)) : [];
            const want = {
                icons: on ? helperNodes.filter((e) => !picked.includes(e) && ahead(e)) : [],
                cameras: picked.filter((e) => e.camera),
                lights: picked.filter((e) => e.light),
                bounds: picked
            };
            for (const [k, h] of Object.entries(helpers)) {
                const nodes = want[k];
                if (nodes.length === h.nodes.length && nodes.every((n, i) => n === h.nodes[i])) {
                    continue;
                }
                if (nodes.length) {
                    h.attach(nodes);
                } else {
                    h.detach();
                }
            }
        };

        // playing, the app may destroy, disable or swap its camera at any time: the one held is found again once it
        // no longer draws, and is null while the app has none
        const look = () => {
            if (!paused && !(cam?.camera?.enabled && cam.enabled)) {
                useCam(findCam());
            }
            return cam;
        };

        // the outline follows the camera once the frame's pose is final, playing or paused
        app.on('prerender', () => {
            if (!look()) {
                return;
            }
            outline.frameUpdate(cam, immediate, false);
            placeGrid();
            eyeCheck();
        });

        // edits: one doc per entity path, holding the transform its entity had before the first edit (`from`) and the
        // channels the person changed. one applies when an entity appears at its path where the edit found it, so
        // another level's entity, a respawn elsewhere or a source that moved it keeps its own transform; the app's
        // own writes win after that
        const editable = !!col;
        const framed = window.parent !== window;
        const docs = new Map();
        const base = new WeakMap();

        // what an edit last placed each entity at, what one whose edit differs was first seen at, and what each edit
        // is doing, by path: applied, folded (the source has it), or why not (see NOTES)
        const placed = new WeakMap();
        const met = new WeakMap();
        const state = new Map();
        const dragging = new Set();

        // the first entity seen at each edit's path since the page loaded, and the path each entity's edit is kept at
        const sighted = new Map();
        const keyed = new WeakMap();

        // an entity whose edit is marked driven, as last seen and for how many beats; and those put on their edit again
        // after coming to rest where the source has them, which happens once
        const still = new WeakMap();
        const retried = new WeakSet();

        // the edits the db does not have yet, by entity: the path and the transform each is to hold. a write is made
        // from the latest when it is sent, so one sent again never puts an older edit over a newer one
        const unsaved = new Map();
        let saving = Promise.resolve();
        let retry = 0;
        let wait = 0;

        // the ids of the edits this view deleted itself (an undo back, Discard, a fold), until they are seen gone: one
        // that goes without being here was cleared elsewhere, by the agent or in another view
        const dropped = new Set();

        // an edit is kept under an id made from its path, but one written by another hand (the agent's) has its own
        const idOf = (path) => docs.get(path)?.id ?? docIdOf(path);

        // more writes than the db takes at once go in turns, and the first to fail ends them
        const save = async (writes) => {
            const ids = writes.filter((w) => w.op === 'delete').map((w) => w.path.slice(EDITS.length + 1));
            ids.forEach((id) => dropped.add(id));

            // written again before it was seen gone, an edit is no longer one this view deleted
            writes.filter((w) => w.op !== 'delete').forEach((w) => dropped.delete(w.path.slice(EDITS.length + 1)));
            for (let i = 0; i < writes.length; i += DB_BATCH) {
                const [e] = await settle(db.batch(writes.slice(i, i + DB_BATCH)));
                if (e) {
                    ids.forEach((id) => dropped.delete(id));
                    return e;
                }
            }
            return null;
        };
        const put = (e, t, keys) => {
            if (!base.has(e)) {
                base.set(e, read(e));
            }
            place(e, t, keys);
            placed.set(e, read(e));
            tellControls(e);
        };

        // the engine's camera-controls script keeps its own pose and writes it every frame, so a camera it drives is
        // told where it was put: it looks the way it was turned, at the distance it orbited at
        const tellControls = (e) => {
            const s = e.script?.get?.('cameraControls');
            if (!s || !('focusPoint' in s)) {
                return;
            }
            const d = s.focusPoint.distance(e.getPosition()) || FOCUS_DEFAULT;
            s.focusPoint = e.forward.clone().mulScalar(d).add(e.getPosition());
        };

        // the app moves an edited entity itself: its doc says so, for Apply to tell the agent
        const flag = (path) => {
            docs.get(path).driven = true;
            settle(db.batch([{ op: 'update', path: `${EDITS}/${idOf(path)}`, data: { driven: true } }]));
            return 'driven';
        };
        const stateOf = (path, t, again) => {
            const at = appNodesAt(path);
            if (at.length !== 1) {
                return at.length ? 'shared' : 'missing';
            }
            const [e] = at;
            keyed.set(e, path);
            if (!sighted.has(path)) {
                sighted.set(path, e);
            }
            if (dragging.has(e) || unsaved.has(e)) {
                // being edited: what the person just placed is applied, whatever its edit was before
                return placed.has(e) ? 'applied' : state.get(path);
            }
            const keys = t.changed ?? CHANNELS;
            const now = read(e);
            if (t.driven && !paused) {
                // driven says what the app does now, not what it once did: an entity at rest on its edit, or where the
                // source has it (a tween that ran as it spawned), is not driven. from the source's place it takes the
                // edit again, once: an app that holds it there would only undo that every time
                const r = still.get(e);
                const there = sameOn(now, t, keys);
                if (!r || !sameOn(r.at, now, keys)) {
                    still.set(e, { at: now, n: 0 });
                } else if (++r.n >= REST_BEATS && (there || (editState(t, now) === 'apply' && !retried.has(e)))) {
                    still.delete(e);
                    docs.get(path).driven = false;
                    settle(db.batch([{ op: 'update', path: `${EDITS}/${idOf(path)}`, data: { driven: false } }]));
                    delete t.driven;
                    if (!there) {
                        retried.add(e);
                        placed.delete(e);
                    }
                }
            }
            const was = placed.get(e);
            if (was) {
                // placed here before: a newer edit is placed again, and one the app has written over since is driven
                if (again) {
                    put(e, t, keys);
                } else if (!t.driven && sameOn(was, t, keys) && !sameOn(now, was, keys)) {
                    return flag(path);
                }
                return t.driven ? 'driven' : 'applied';
            }
            const s = editState(t, now);
            if (s === 'apply') {
                put(e, t, keys);
                return 'applied';
            }
            if (s === 'folded') {
                // only for the first entity seen at the path: one that comes later with the edit's values (another
                // level's, written to by mistake) shows them already, and the edit stays for the one it was made on
                if (sighted.get(path) !== e) {
                    return 'applied';
                }
                dropped.add(idOf(path));
                settle(col.doc(idOf(path)).delete());
                return s;
            }
            if (t.driven) {
                return 'driven';
            }

            // it differs. one that moves between beats is the app's to move: on a channel of the edit it is driven,
            // and on its position alone it is still the entity the edit was made on
            const seen = met.get(e) ?? now;
            met.set(e, seen);
            if (!sameOn(seen, now, keys)) {
                return flag(path);
            }
            if (!sameOn(seen, now, ['pos']) && sameOn(now, t.from, keys)) {
                put(e, t, keys);
                return 'applied';
            }
            return s;
        };
        const apply = (paths, again = false) => {
            const folded = [];
            for (const path of paths) {
                const t = validEdit(docs.get(path));
                if (t) {
                    const s = stateOf(path, t, again);
                    if (s === 'folded' && state.get(path) !== s) {
                        folded.push(path);
                    }
                    state.set(path, s);
                }
            }

            // an edit cleared because the source has it is never cleared in silence
            if (folded.length) {
                say('in-source', FOLDED_MS, { paths: folded.slice(0, 1), n: folded.length });
            }
            showSend();
        };
        const sync = (r) => {
            const next = new Map();
            const changed = [];
            for (const d of r.docs) {
                const data = d.data();
                if (typeof data?.path !== 'string') {
                    continue;
                }
                const was = docs.get(data.path);
                next.set(data.path, { ...data, version: d.version, id: d.id });

                // a doc whose target is as it was (the driven mark) moves nothing again
                if (was?.version !== d.version && !(validEdit(was) && validEdit(data) && sameTransform(was, data))) {
                    changed.push(data.path);
                }
            }
            const gone = [...docs.keys()].filter((p) => !next.has(p));
            const pins = gone.map(idOf);

            // an edit cleared elsewhere (its doc is gone, by no doing of this view, and no page load brought a new
            // source): its entity goes back where the edit found it, if it is still where the edit put it and is not
            // being edited now, since the source has not changed. one the source has (a fold) or that this view took
            // back (Discard, an undo) is this view's own, and stays as it is
            const ids = new Set([...next.values()].map((d) => d.id));
            const back = [];
            for (const p of gone) {
                const [e, more] = appNodesAt(p);
                const t = validEdit(docs.get(p));
                const keys = t?.changed ?? CHANNELS;
                const was = e && placed.get(e);
                if (ids.has(idOf(p)) || dropped.delete(idOf(p)) || !t || !was || more) {
                    continue;
                }
                if (!dragging.has(e) && !unsaved.has(e) && sameOn(was, t, keys) && sameOn(read(e), was, keys)) {
                    place(e, base.get(e), keys);
                    placed.delete(e);
                    tellControls(e);
                    back.push(p);
                }
            }
            docs.clear();
            for (const [k, v] of next) {
                docs.set(k, v);
            }
            for (const p of gone) {
                state.delete(p);
            }
            if (gone.length) {
                repin(pins);
            }
            apply(changed, true);
            if (back.length) {
                say('cleared', CLEARED_MS, { paths: back.slice(0, 1), n: back.length });
            }
        };

        // the edit count on Apply, marked when some edits are not simply applied, which the status line then names
        let tally;
        const showSend = () => {
            const by = {};
            let n = 0;
            for (const p of docs.keys()) {
                const s = state.get(p);
                if (s === 'folded') {
                    continue;
                }
                n++;
                if (NOTES.includes(s)) {
                    (by[s] ??= []).push(p);
                }
            }
            const next = NOTES.filter((k) => by[k]).map((k) => ({
                code: k,
                paths: by[k].slice(0, PATHS_MAX),
                n: Math.max(0, by[k].length - PATHS_MAX)
            }));
            if (tally === `${n}|${text(next)}`) {
                return;
            }
            tally = `${n}|${text(next)}`;
            notes = next;
            if (!said) {
                hud.status.textContent = text(notes);
            }
            const edits = { edits: n, flagged: notes.length > 0 };

            // only the viewer can send them: a page on its own has no route to the agent
            hud.btn.send.disabled = !editable || !n || !framed;
            hud.name('send', edits);
            hud.why('discard', editable ? 'no-edits' : '');
            hud.why('send', n && !framed ? 'viewer-only' : editable ? 'no-edits' : '');
            hud.btn.send.querySelector('.count').textContent = editable && n ? `${n}${notes.length ? '!' : ''}` : '';
            hud.btn.discard.disabled = !editable || !n;
            hud.name('discard', edits);
        };

        // Discard: each edited entity back where the app placed it, and its edit deleted, as one undoable change; then
        // every doc left in the collection is deleted, read anew: an edit whose entity isn't here (or was never moved
        // in this view), a second one for a path, and one that names no path
        const discard = async () => {
            const n = docs.size;
            const op = [];
            for (const path of docs.keys()) {
                const at = appNodesAt(path);
                if (at.length === 1 && base.has(at[0])) {
                    op.push({ id: at[0], before: read(at[0]), after: base.get(at[0]) });
                }
            }
            if (op.length) {
                history.push(op);
                showHistory();
                await commit(op.map((o) => ({ id: o.id, to: o.after })));
            }
            const [ge, r] = await settle(col.get());
            const e = ge ?? (await save(r.docs.map((d) => ({ op: 'delete', path: d.path }))));
            if (e) {
                console.error(`Director: edits not discarded: ${e.message}`);
                return say('not-discarded');
            }
            say('discarded', 2000, { n });
        };

        // a collection read keeps the runtime's version pin of a deleted doc; a doc read resets it
        const repin = (ids) => Promise.all(ids.map((id) => settle(col.doc(id).get())));
        if (col) {
            const [ge, r] = first;
            if (ge) {
                console.error(`Director: edits could not be read: ${ge.message}`);
            } else {
                sync(r);
            }
            col.onSnapshot(
                (r) => {
                    sync(r);

                    // Director answers again: what waited for it goes now
                    if (wait) {
                        flush();
                    }
                },
                (err) => console.error(`Director: edits stopped syncing: ${err.message}`)
            );

            // playing or paused: the app's timers run on through a pause, and an edit's entity can come or go on them
            setInterval(() => docs.size && apply([...docs.keys()]), APPEAR_MS);
        }

        // an entity whose path others share can't be keyed, so it can't be moved
        const shared = (e) => appNodesAt(pathOfE(e)).length > 1;

        // the write for an unsaved edit. one whose entity the app renamed or reparented since keeps its doc, under the
        // new path, so there is one doc for the entity
        const writeOf = (e) => {
            const u = unsaved.get(e);
            const k = keyed.get(e);
            const at = !docs.has(u.path) && docs.has(k) && !appNodesAt(k).length ? k : u.path;
            return editWrite(u.path, u.to, base.get(e), docs.has(at), idOf(at));
        };
        const send = async () => {
            clearTimeout(retry);
            let sent;
            const writesOf = () => {
                sent = new Map(unsaved);
                return [...sent.keys()].map(writeOf).filter(Boolean);
            };
            const writes = writesOf();
            if (!writes.length) {
                // nothing left to save, as after an undo back to where the app placed it
                wait = 0;
                unsaved.clear();
                return said?.code === 'retrying' && say();
            }
            if (!wait) {
                say('saving');
            }
            let e = await save(writes);
            if (e && e.code !== 'unavailable') {
                // refresh the version pins of every written doc, then retry once
                const [re, r] = await settle(col.get());
                if (!re) {
                    sync(r);
                }
                await repin(writes.map((w) => w.path.slice(EDITS.length + 1)));
                e = re ?? (await save(writesOf()));
            }
            if (e?.code === 'unavailable') {
                // Director is stopped, or out of reach: the edits wait, and go again on a timer and when it answers
                if (!wait) {
                    console.warn(`Director: edits not saved yet: ${e.message}`);
                }
                wait = Math.min(wait * 2 || RETRY_MS, RETRY_MAX_MS);
                retry = setTimeout(flush, wait);
                return say('retrying');
            }
            wait = 0;
            for (const [x, u] of sent) {
                if (unsaved.get(x) === u) {
                    unsaved.delete(x);
                }
            }
            if (e) {
                console.error(`Director: edits not saved: ${e.message}`);
                return say('not-saved');
            }
            say('saved', 1500);
        };

        // one send at a time, each of everything unsaved by then
        const flush = () =>
            (saving = saving.then(send).catch((e) => console.error(`Director: edits not saved: ${e?.message ?? e}`)));
        const commit = (all) => {
            // what the app has destroyed since (an undo of its move, a drag it ended) has no place to keep an edit
            for (const c of all.filter((x) => inScene(x.id))) {
                const path = pathOfE(c.id);
                put(c.id, c.to);
                unsaved.set(c.id, { path, to: c.to });

                // seen at its path from now, not from when its edit comes back from the db: by then the app may have
                // put another entity there
                if (!sighted.has(path)) {
                    sighted.set(path, c.id);
                }
            }
            return flush();
        };

        const history = createHistory();

        // undo and redo are off with nothing to take back or bring back
        const showHistory = () => {
            for (const n of ['undo', 'redo']) {
                hud.btn[n].disabled = !paused || !editable || !history.has(n);
                hud.why(n, !paused ? 'pause-first' : !editable ? 'no-db' : `nothing-${n}`);
            }
        };
        let tool = 'translate';
        let space = 'world';
        let snapLatch = false;
        let snapHeld = false;
        let onHandle = false;
        let before = null;

        const skewed = (e) => {
            for (let n = e.parent; n && n !== app.root; n = n.parent) {
                const s = n.getLocalScale();
                if (Math.abs(s.x - s.y) > SKEW_EPS || Math.abs(s.y - s.z) > SKEW_EPS) {
                    return true;
                }
            }
            return false;
        };
        const moveOnly = () => sel.some(skewed);
        let atEye = false;
        const selMid = new Vec3();
        const eyeCheck = () => {
            let near = false;
            if (paused && sel.length) {
                selMid.set(0, 0, 0);
                for (const e of sel) {
                    selMid.add(e.getPosition());
                }
                selMid.mulScalar(1 / sel.length).sub(cam.getPosition());
                near = selMid.dot(cam.forward) < GIZMO_MIN_DEPTH;
            }
            if (near === atEye) {
                return;
            }
            atEye = near;
            attach();
        };
        const movable = () => paused && editable && !atEye && shown().length > 0 && !sel.some(shared);
        const attach = () => {
            for (const [name, g] of Object.entries(gizmos)) {
                const on = movable() && name === tool;
                if (on) {
                    g.attach(sel);
                } else {
                    g.detach();
                }
                g.enabled = on;
            }
        };
        // View from camera needs a camera selected, and the editor camera, so a pause
        const selCam = () => sel.find((e) => e.camera && !isMine(e));
        const showView = () => {
            hud.btn.view.disabled = !paused || !selCam();
            hud.why('view', paused ? 'select-camera' : 'pause-first');
        };

        // one selection with the inspector panel: each side follows the other
        let syncing = false;
        const select = (list) => {
            sel = list.filter(inScene).slice(0, MAX_SELECTION);
            if (sel.length && said?.code === 'select-first') {
                say();
            }
            for (const e of sel) {
                e.off('destroy', prune);
                e.once('destroy', prune);
            }
            if (inspector && !syncing) {
                syncing = true;
                inspector._hierarchy.select(sel.at(-1) ?? null);
                syncing = false;
            }
            hud.selection.textContent = sel.map(pathOfE).join(', ');
            const only = moveOnly();
            for (const n of ['rotate', 'scale']) {
                hud.btn[n].disabled = only;
            }
            if (only && tool !== 'translate') {
                setTool('translate');
            }
            const dup = sel.find(shared);
            if (dup) {
                say('shared-path', 0, { paths: [pathOfE(dup)], n: appNodesAt(pathOfE(dup)).length });
            } else if (said?.code === 'shared-path') {
                say();
            }
            showView();
            attach();
            paint();
        };

        for (const [name, g] of Object.entries(gizmos)) {
            g.coordSpace = space;

            // the rotate gizmo snaps angles by its own increment
            g[name === 'rotate' ? 'snapAngleIncrement' : 'snapIncrement'] = SNAP[name];
            g.enabled = false;
            g.on('pointer:down', (_x, _y, mi) => {
                if (name !== tool) {
                    return;
                }
                onHandle = !!mi;
            });
            g.on('pointer:up', () => {
                if (name !== tool) {
                    return;
                }
                onHandle = false;
            });
            g.on('transform:start', () => {
                before = sel.map((e) => ({ id: e, before: read(e) }));
                for (const b of before) {
                    dragging.add(b.id);
                }
            });
            g.on('transform:end', () => {
                const op = (before ?? [])
                    .map((b) => ({ ...b, after: read(b.id) }))
                    .filter((o) => !sameTransform(o.before, o.after));
                for (const b of before ?? []) {
                    dragging.delete(b.id);
                    if (!base.has(b.id)) {
                        base.set(b.id, b.before);
                    }
                }
                before = null;
                if (!op.length) {
                    return;
                }
                history.push(op);
                showHistory();
                commit(op.map((o) => ({ id: o.id, to: o.after })));
            });
        }

        const setSnap = () => {
            for (const g of Object.values(gizmos)) {
                g.snap = snapLatch || snapHeld;
            }
            hud.btn.snap.setAttribute('aria-pressed', String(snapLatch));
        };
        const setTool = (t) => {
            if (t !== 'translate' && moveOnly()) {
                return;
            }
            tool = t;
            for (const n of ['translate', 'rotate', 'scale']) {
                hud.btn[n].setAttribute('aria-pressed', String(n === t));
            }
            attach();
        };
        const setSpace = (s) => {
            space = s;
            for (const g of Object.values(gizmos)) {
                g.coordSpace = s;
            }
            hud.btn.space.setAttribute('aria-pressed', String(s === 'local'));
            hud.name('space');
        };
        const undoRedo = (redo) => {
            const ch = redo ? history.redo() : history.undo();
            showHistory();
            if (ch) {
                commit(ch);
            }
        };
        // a press on the hud keeps focus where it was, so keys go back to the game after Play
        hud.tools.addEventListener('pointerdown', (e) => e.target.closest('button') && e.preventDefault());
        // a press on the toolbar here asks before Discard; the viewer's asks in its own strip and then sends it
        const act = (b, asked = false) => {
            if (b === hud.btn.discard && !asked) {
                const n = docs.size;
                hud.title.textContent = `Discard ${n} edit${n === 1 ? '' : 's'}?`;
                hud.ask.textContent = `${n === 1 ? 'The entity goes' : 'The entities go'} back to where the app placed ${n === 1 ? 'it' : 'them'}. ${DISCARD_SENT.alone}`;
                hud.confirm.hidden = false;
                return;
            }
            if (b.dataset.tool) {
                setTool(b.dataset.tool);
            } else if (b === hud.btn.focus) {
                focus();
            } else if (b === hud.btn.view) {
                viewFrom();
            } else if (b === hud.btn.space) {
                setSpace(space === 'world' ? 'local' : 'world');
            } else if (b === hud.btn.snap) {
                snapLatch = !snapLatch;
                setSnap();
            } else if (b === hud.btn.grid) {
                setGrid(!gridOn);
            } else if (b === hud.btn.ui) {
                setUi(!uiOn);
            } else if (b === hud.btn.undo || b === hud.btn.redo) {
                undoRedo(b === hud.btn.redo);
            } else if (b === hud.btn.play) {
                toggle();
            } else if (b === hud.btn.step) {
                step();
            } else if (b === hud.btn.discard) {
                discard();
            }
        };
        hud.tools.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (b) {
                act(b);
            }
        });
        hud.confirm.addEventListener('pointerdown', (e) => e.target.closest('button') && e.preventDefault());
        hud.confirm.addEventListener('click', (e) => {
            const c = e.target.closest('[data-confirm]')?.dataset.confirm;
            if (!c) {
                return;
            }
            hud.confirm.hidden = true;
            if (c === 'discard') {
                discard();
            }
        });

        // the viewer's toolbar: it clicks by id, and draws what the toolbar here shows whenever that changes
        document.addEventListener('agent:tool', (e) => {
            const b = hud.btn[e.detail?.id];
            if (b && !b.disabled && !b.hidden) {
                act(b, true);
            }
        });
        let reporting = false;
        const report = () => {
            reporting = false;
            const buttons = {};
            for (const [k, b] of Object.entries(hud.btn)) {
                buttons[k] = { disabled: b.disabled, hidden: b.hidden, why: b.dataset.why ?? '' };
                if (b.hasAttribute('aria-pressed')) {
                    buttons[k].pressed = b.getAttribute('aria-pressed') === 'true';
                }
            }

            // no words of ours go to the viewer, which has its own: only which tools are off, pressed or hidden and
            // why by a code, the count of edits, and the paths of the selection and of the status
            const detail = {
                buttons,
                edits: parseInt(hud.btn.send.querySelector('.count').textContent, 10) || 0,
                flagged: notes.length > 0,
                selection: sel.map(pathOfE),
                status: said ? [said] : notes
            };
            document.dispatchEvent(new CustomEvent('agent:tools', { detail }));
        };
        new MutationObserver(() => reporting || ((reporting = true), queueMicrotask(report))).observe(hud.root, {
            subtree: true,
            attributes: true,
            childList: true,
            characterData: true
        });

        // keys reach the tools only while something is selected, so the app keeps its own otherwise
        addEventListener('keydown', (e) => {
            if (typing(e.target)) {
                return;
            }
            if (e.key === 'Escape' && !hud.confirm.hidden) {
                return void (hud.confirm.hidden = true);
            }
            const k = e.key.toLowerCase();
            if ((e.metaKey || e.ctrlKey) && k === 'z') {
                if (!editable) {
                    return;
                }
                e.preventDefault();
                return undoRedo(e.shiftKey);
            }
            if (e.key === 'Shift') {
                snapHeld = true;
                return setSnap();
            }
            if (e.metaKey || e.ctrlKey || e.altKey) {
                return;
            }
            if (!sel.length) {
                // paused, a tool's key with nothing to use it on says so; playing, the key is the app's
                if (paused && editable && (TOOL_KEYS[k] || k === 'x')) {
                    say('select-first', 2000);
                }
                return;
            }
            if (k === 'escape') {
                select([]);
            } else if (editable && TOOL_KEYS[k]) {
                setTool(TOOL_KEYS[k]);
            } else if (editable && k === 'x') {
                setSpace(space === 'world' ? 'local' : 'world');
            }
        });
        addEventListener('keyup', (e) => {
            if (e.key !== 'Shift') {
                return;
            }
            snapHeld = false;
            setSnap();
        });
        addEventListener('blur', () => {
            snapHeld = false;
            setSnap();
        });

        // comment mode: what a click would comment on is outlined, down to the part under the cursor
        const anchorOf = (e, p) => {
            const a = anchorAttrs(e ? pathOfE(e) : null, p);
            canvas.dataset.entity = a.entity;
            canvas.dataset.point = a.point;
        };
        const corner = new Vec3();
        const screen = new Vec3();
        const screenBox = (e, c) => {
            const b = boundsOf([e], new BoundingBox());
            if (!b) {
                return null;
            }
            const [lo, hi] = [b.getMin(), b.getMax()];
            let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
            for (let i = 0; i < 8; i++) {
                corner.set(i & 1 ? hi.x : lo.x, i & 2 ? hi.y : lo.y, i & 4 ? hi.z : lo.z);
                cam.camera.worldToScreen(corner, screen);
                [x0, y0, x1, y1] = [
                    Math.min(x0, screen.x),
                    Math.min(y0, screen.y),
                    Math.max(x1, screen.x),
                    Math.max(y1, screen.y)
                ];
            }
            [x0, y0, x1, y1] = [Math.max(x0, 0), Math.max(y0, 0), Math.min(x1, c.width), Math.min(y1, c.height)];
            return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
        };

        // the page's own visible ui over an area of the canvas (a game's html hud), not director's
        const uiOver = (r) =>
            [...document.body.querySelectorAll('*')].some((n) => {
                if (n.contains(canvas) || director.gate.ui.has(n)) {
                    return false;
                }
                const b = n.getBoundingClientRect();
                return (
                    b.width * b.height > 0 &&
                    b.right > r.left &&
                    b.left < r.left + r.width &&
                    b.bottom > r.top &&
                    b.top < r.top + r.height &&
                    n.checkVisibility({ opacityProperty: true, visibilityProperty: true })
                );
            });

        // the canvas as the viewer saw it, without outlines, and the page's ui over it: a webgl canvas is readable only
        // as a frame ends
        const capture = (r) => {
            capturing++;
            paint();
            return new Promise((ok) =>
                app.once('frameend', () =>
                    app.once('frameend', async () => {
                        const c = canvas.getBoundingClientRect();
                        const [sx, sy] = [canvas.width / c.width, canvas.height / c.height];
                        const [x, y, w, h] = [
                            (r.left - c.left) * sx,
                            (r.top - c.top) * sy,
                            r.width * sx,
                            r.height * sy
                        ];
                        const k = Math.min(1, AREA_IMAGE_PX / Math.max(w, h));
                        const out = document.createElement('canvas');
                        [out.width, out.height] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
                        const g = out.getContext('2d');
                        g.drawImage(canvas, x, y, w, h, 0, 0, out.width, out.height);
                        const snap = uiOver(r) && document.createElement('canvas');
                        if (snap) {
                            [snap.width, snap.height] = [Math.ceil(canvas.width * k), Math.ceil(canvas.height * k)];
                            snap.getContext('2d').drawImage(canvas, 0, 0, snap.width, snap.height);
                        }
                        capturing--;
                        paint();
                        const [, page] = snap
                            ? await settle(
                                  Promise.race([
                                      pageImage(canvas, snap.toDataURL('image/webp'), director.gate.ui),
                                      new Promise((ok) => setTimeout(ok, PAGE_IMAGE_MS, null))
                                  ])
                              )
                            : [];

                        // a browser that taints a canvas drawn an svg of html keeps the canvas alone
                        const ui = page && document.createElement('canvas');
                        if (ui) {
                            [ui.width, ui.height] = [out.width, out.height];
                            const u = ui.getContext('2d');
                            u.drawImage(page, r.left, r.top, r.width, r.height, 0, 0, out.width, out.height);
                            if (!attempt(() => u.getImageData(0, 0, 1, 1))[0]) {
                                g.drawImage(ui, 0, 0);
                            }
                        }
                        const [, webp] = attempt(() => out.toDataURL('image/webp', AREA_IMAGE_QUALITY));
                        ok(
                            webp?.startsWith('data:image/webp')
                                ? webp
                                : attempt(() => out.toDataURL('image/jpeg', AREA_IMAGE_QUALITY))[1]
                        );
                    })
                )
            );
        };

        // a comment's anchor on an entity at a world point; `shot` adds the entity as the view shows it, with some room
        const anchored = async (e, p, c, shot) => {
            const a = anchorAttrs(pathOfE(e), p);
            const b = shot && screenBox(e, c);
            const pad = b && Math.max(Math.max(b.x1 - b.x0, b.y1 - b.y0) * OBJECT_IMAGE_PAD, OBJECT_IMAGE_PAD_PX);
            const image = b
                ? await capture({
                      left: c.left + Math.max(0, b.x0 - pad),
                      top: c.top + Math.max(0, b.y0 - pad),
                      width: Math.min(c.width, b.x1 + pad) - Math.max(0, b.x0 - pad),
                      height: Math.min(c.height, b.y1 + pad) - Math.max(0, b.y0 - pad)
                  })
                : undefined;
            return {
                label: `${label} › ${a.entity}`,
                snippet: `<canvas data-entity="${a.entity}" data-point="${a.point}">`,
                image
            };
        };
        window.agent?.pick?.(canvas, async (x, y, how) => {
            const c = canvas.getBoundingClientRect();
            const { e, p } = await gpuPick(x - c.left, y - c.top);
            return e ? anchored(e, p, c, how?.clicks) : false;
        });

        // Enter in comment mode comments on the entity selected last, at the middle of it, where the view shows that:
        // at the nearest edge for one outside the view, and at the middle of the view for one the view stands on. the
        // mode just on, the viewer's comments panel is still opening and the canvas taking its new size, which would
        // put the point where the entity was: it is taken once frames in a row have drawn at one size
        window.agent?.pickSelected?.(canvas, async () => {
            for (let i = 0, was = '', n = 0; i < STEADY_MAX && n < STEADY_FRAMES; i++) {
                await new Promise((r) => app.once('frameend', r));
                const now = `${canvas.clientWidth}x${canvas.clientHeight}`;
                n = now === was ? n + 1 : 0;
                was = now;
            }
            const e = sel.at(-1);
            if (!e || !look()) {
                return null;
            }
            const c = canvas.getBoundingClientRect();
            const at = boundsOf([e], new BoundingBox())?.center ?? e.getPosition();
            const v = onView(at, c);
            return { ...(await anchored(e, [at.x, at.y, at.z], c, true)), x: c.left + v.x, y: c.top + v.y };
        });

        const entityOfSnippet = (s) => {
            const path = /data-entity="([^"]+)"/.exec(s ?? '')?.[1];
            const at = path ? appNodesAt(path) : [];
            return at.length === 1 ? at[0] : null;
        };
        canvas.addEventListener('agent:focus', (ev) => {
            const d = ev.detail;
            marked = d ? [d.snippet, ...d.inside].map(entityOfSnippet).filter(Boolean) : [];
            if (marked.length) {
                ev.preventDefault();
            }
            paint();
        });

        // a pin sits on the world point it was placed at, or on the centre of the objects a drawn area lists
        const pinWorld = new Vec3();
        const pinScreen = new Vec3();
        const toPin = new Vec3();

        // where a world point shows in the canvas, whose box is `c`: in it, or `hidden` and at the edge nearest to it,
        // which is where a comment box on it waits. behind the camera a point comes out mirrored about the middle
        // of the view, and is put back on the side it is really on; one the view stands on is at the middle
        const onView = (at, c) => {
            cam.camera.worldToScreen(at, pinScreen);
            const [mx, my] = [c.width / 2, c.height / 2];
            let [x, y] = [
                Number.isFinite(pinScreen.x) ? pinScreen.x : mx,
                Number.isFinite(pinScreen.y) ? pinScreen.y : my
            ];
            const behind = toPin.sub2(at, cam.getPosition()).dot(cam.forward) <= 0;
            if (behind) {
                const k = Math.max(Math.abs(mx - x) / mx, Math.abs(my - y) / my) || 1;
                [x, y] = [mx + (mx - x) / k, my + (my - y) / k];
            }
            return {
                x: Math.min(Math.max(x, 0), c.width),
                y: Math.min(Math.max(y, 0), c.height),
                hidden: behind || x < 0 || y < 0 || x > c.width || y > c.height
            };
        };
        const pinBox = new BoundingBox();
        canvas.addEventListener('agent:pin', (ev) => {
            const d = ev.detail;
            const b = boundsOf(d.inside.map(entityOfSnippet).filter(Boolean), pinBox);
            const p = /data-point="([^"]+)"/.exec(d.snippet)?.[1]?.split(',').map(Number);
            if (b) {
                pinWorld.copy(b.center);
            } else if (p?.length === 3 && p.every(Number.isFinite)) {
                pinWorld.set(...p);
            } else {
                return;
            }
            if (!look()) {
                return void (d.hidden = true);
            }
            const c = canvas.getBoundingClientRect();
            const v = onView(pinWorld, c);
            d.hidden = v.hidden;
            [d.x, d.y] = [c.left + v.x, c.top + v.y];
        });

        window.agent?.pickRect?.(canvas, async (r) => {
            const c = canvas.getBoundingClientRect();
            const [rx0, ry0, rx1, ry1] = [
                r.left - c.left,
                r.top - c.top,
                r.left - c.left + r.width,
                r.top - c.top + r.height
            ];
            prepare();
            const [px, py] = [Math.max(0, rx0 | 0), Math.max(0, ry0 | 0)];
            const seen = new Set();
            for (const mi of await picker.getSelectionAsync(
                px,
                py,
                Math.max(1, (Math.min(rx1, c.width) - px) | 0),
                Math.max(1, (Math.min(ry1, c.height) - py) | 0)
            )) {
                const e = owner(mi.node);
                if (e) {
                    seen.add(e);
                }
            }

            // the outermost of them at least half inside the area
            const found = [];
            for (const e of seen) {
                let under = false;
                for (let n = e.parent; n && !under; n = n.parent) {
                    under = seen.has(n);
                }
                const b = screenBox(e, c);
                if (under || !b) {
                    continue;
                }
                const w = Math.max(0, Math.min(b.x1, rx1) - Math.max(b.x0, rx0));
                const h = Math.max(0, Math.min(b.y1, ry1) - Math.max(b.y0, ry0));
                if (w * h >= ((b.x1 - b.x0) * (b.y1 - b.y0)) / 2) {
                    found.push({ e, cover: w * h });
                }
            }
            const inside = found
                .sort((a, b) => b.cover - a.cover)
                .slice(0, MAX_AREA_OBJECTS)
                .map((f) => `<canvas data-entity="${pathOfE(f.e)}">`);
            const cp = cam.getPosition();
            const fw = cam.forward;
            const pose = [
                ...round([cp.x, cp.y, cp.z], 2),
                ...round([cp.x + fw.x, cp.y + fw.y, cp.z + fw.z], 2),
                cam.camera.fov
            ].join(',');
            const [p, image] = await Promise.all([
                inside.length ? null : gpuPick((rx0 + rx1) / 2, (ry0 + ry1) / 2).then((h) => h.p),
                capture(r)
            ]);
            const point = p ? ` data-point="${anchorAttrs(null, p).point}"` : '';
            return {
                label: `${label} › area`,
                snippet: `<canvas data-camera="${pose}"${point}>`,
                inside,
                image
            };
        });

        // pointer: a click selects what it landed on, Shift adds or removes; in comment mode the viewer takes clicks
        let hoverAt = null;
        let hoverRaf = 0;
        let over = false;
        let down = null;

        // a crosshair over the whole canvas in comment mode: a click comments on what it lands on, a drag on an area
        const showCursor = () =>
            commenting && !drafting
                ? canvas.style.setProperty('cursor', 'crosshair', 'important')
                : canvas.style.removeProperty('cursor');
        document.addEventListener('agent:draft', (e) => {
            drafting = !!e.detail?.open;
            if (drafting) {
                hov = null;
            }
            showCursor();
            paint();
        });
        document.addEventListener('agent:comment-mode', (e) => {
            commenting = !!e.detail?.on;
            showCursor();

            // a comment started while playing pauses at the game camera's view
            if (commenting && !paused) {
                pause(true);
            }
            attach();
            paint();
        });
        const hover = async () => {
            hoverRaf = 0;
            const { e, p } = await gpuPick(...hoverAt);
            if (!over) {
                return;
            }
            if (e !== hov) {
                hov = e;
                paint();
            }
            anchorOf(e, p);
        };
        canvas.addEventListener('pointermove', (e) => {
            if (e.pointerType !== 'mouse' || down || !commenting) {
                return;
            }
            over = true;
            hoverAt = [e.offsetX, e.offsetY];
            hoverRaf ||= requestAnimationFrame(hover);
        });
        canvas.addEventListener('pointerleave', () => {
            over = false;
            hov = null;
            paint();
            anchorOf(null, null);
        });
        let lastPose = NaN;
        app.on('prerender', () => {
            if (!cam) {
                return;
            }
            const [c, r] = [cam.getPosition(), cam.getRotation()];
            const pose = c.x + c.y * 7 + c.z * 13 + r.x * 17 + r.y * 19 + r.z * 23 + r.w * 29;
            if (pose === lastPose) {
                return;
            }
            lastPose = pose;
            document.dispatchEvent(new Event('agent:layout'));
        });
        canvas.addEventListener('pointerdown', (e) => {
            const icon = iconTook;
            iconTook = null;
            if (e.button !== 0) {
                return;
            }
            down = { x: e.offsetX, y: e.offsetY, handle: onHandle, icon };
        });
        canvas.addEventListener('pointerup', async (e) => {
            const d = down;
            down = null;
            if (!d || d.handle || Math.hypot(e.offsetX - d.x, e.offsetY - d.y) > CLICK_SLOP) {
                return;
            }
            const picked = await gpuPick(e.offsetX, e.offsetY);
            let hit = picked.e;
            if (d.icon) {
                const eye = cam.getPosition();
                const at = picked.p && eye.distance(toHelper.set(...picked.p));
                if (!at || at > eye.distance(d.icon.getPosition())) {
                    hit = owner(d.icon);
                }
            }
            const toggled = hit && (sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit]);
            select(hit ? (e.shiftKey ? toggled : [hit]) : e.shiftKey ? sel : []);
            if (!hit) {
                // a mesh whose shader failed to build for the picker draws nothing there, so the miss says why
                const c = cam.camera;
                const passes = ShaderPass.get(app.graphicsDevice);
                const from = c.screenToWorld(e.offsetX, e.offsetY, c.nearClip);
                const ray = new Ray(from, c.screenToWorld(e.offsetX, e.offsetY, c.farClip).sub(from).normalize());
                const bad = pickLayers()
                    .flatMap((l) => l.meshInstances)
                    .find(
                        (mi) =>
                            mi.visible &&
                            owner(mi.node) &&
                            mi.aabb.intersectsRay(ray) &&
                            [...(mi._shaderCache?.values() ?? [])].some(
                                (si) => si.shader?.failed && passes.getByIndex(si.hashes?.[0])?.name.includes('pick')
                            )
                    );
                if (bad) {
                    say('no-pick', UNPICKABLE_MS, { paths: [pathOfE(owner(bad.node))] });
                }
            }
        });

        // pause: the app's update is replaced on the instance, so the engine still renders but runs none of the app's
        // systems or update handlers; ours run from it instead. an editor camera renders while paused
        let game = cam;
        let editor = null;

        // a game camera whose look comes from the engine's camera-frame script (tone mapping, bloom, ssao and the
        // rest) lends the editor camera one of the same kind, or the paused view is the untouched hdr image
        let gameFrame = null;
        let editorFrame = null;
        const FRAME_PARTS = [
            'rendering',
            'ssao',
            'bloom',
            'grading',
            'colorLUT',
            'vignette',
            'taa',
            'fringing',
            'colorEnhance',
            'dof'
        ];
        const frameOf = (e) => e?.script?.scripts.find((x) => x.engineCameraFrame && x.rendering) ?? null;
        const followFrame = () => {
            gameFrame = frameOf(game);
            if (!gameFrame) {
                return;
            }
            if (editorFrame?.constructor !== gameFrame.constructor) {
                if (!editor.script) {
                    editor.addComponent('script');
                }
                editorFrame = editor.script.create(gameFrame.constructor);
            }
            copyFrame();
        };
        const copyFrame = () => {
            for (const part of FRAME_PARTS) {
                if (gameFrame[part] && editorFrame[part]) {
                    Object.assign(editorFrame[part], gameFrame[part]);
                }
            }
        };
        let gameCams = [];
        let audio = null;
        const scene = new BoundingBox();

        // one editor camera, as in the PlayCanvas Editor: drag to orbit, middle or Shift-drag to pan, the wheel to zoom,
        // right-drag to look and W/A/S/D/Q/E to fly, F to focus. it is driven by the inspector's orbit and fly, swapped
        // as the input asks for one or the other, and extended for an editor: the pose it writes stays (the inspector
        // puts the camera back after each frame), it is written first in the paused tick so the outline, gizmos and pins
        // see the pose the frame is drawn from, it eases as camera-controls did, and the pointer is shared with selection
        // and gizmos. this reads the inspector's internals, so an app's own copy of another version may need this updated
        let drives = null;
        let car = null;
        let kind = null;
        let span = 0;
        const pivot = new GraphNode('DirectorPivot');
        const pivotBox = new BoundingBox();

        // a drive holds no roll: one that starts from a rolled view turns its pose about the view's axis by the roll
        // left, which eases out as it moves rather than going at once
        const lean = new Quat();
        const leaned = new Quat();
        const steered = (Base) =>
            class extends Base {
                constructor(...a) {
                    super(...a);
                    this.app.off('prerender', this._onPrerender, this);
                    this.app.off('postrender', this._onPostrender, this);
                    this._capture.destroy();
                    window.removeEventListener('keydown', this._keyDownListener, true);
                    window.removeEventListener('keyup', this._keyUpListener, true);
                    window.removeEventListener('blur', this._blurListener);
                    Object.assign(this._controller, { moveDamping: EASE, rotateDamping: EASE, zoomDamping: EASE });

                    // the pose it writes stays
                    this._onPostrender = () => {};
                }

                _onPrerender() {
                    super._onPrerender();
                    editor.setRotation(leaned.mul2(editor.getRotation(), lean));
                }
            };
        const uncontrolled = (err) =>
            console.warn(`Director: the editor camera has no controls: ${err?.message ?? err}`);
        import(`${INSPECTOR}/src/viewport-tools.js`)
            .then((m) => {
                drives = { orbit: steered(m.CameraOrbit), fly: steered(m.CameraFly) };
                restart();
            })
            .catch(uncontrolled);

        // a new drive starts where the camera is; orbit turns about a point ahead, as far as the last orbit was. as
        // a drive holds no roll, one starts only once the view is driven: until then it keeps the pose it was given
        const drive = (k) =>
            director.ours(() => {
                if (kind === 'orbit' && car) {
                    span = pivot.getPosition().distance(editor.getPosition());
                }
                car?.destroy();
                car = null;
                kind = null;
                if (!k || !drives || !paused || !editor) {
                    return;
                }
                if (k === 'orbit') {
                    pivot.setPosition(
                        span
                            ? editor.getPosition().clone().add(editor.forward.clone().mulScalar(span))
                            : focusOf(editor)
                    );
                }
                const [err, d] = attempt(() =>
                    k === 'fly'
                        ? new drives.fly(app, editor.camera, () => {})
                        : new drives.orbit(app, editor.camera, pivot, () => {})
                );
                if (err) {
                    return uncontrolled(err);
                }
                [car, kind] = [d, k];
                const { x, y, z } = d._pose.angles;
                lean.setFromEulerAngles(x, y, z).invert().mul(editor.getRotation());
            });
        const use = (k) => kind === k || drive(k);
        const restart = () => {
            span = 0;
            drive();
        };

        // F: the selection, or the whole scene, framed from where the camera looks, and orbited
        const focus = () => {
            const list = sel.length
                ? sel
                : app.root
                      .findComponents('render')
                      .map((r) => r.entity)
                      .filter((x) => !isMine(x));
            let b = boundsOf(list, pivotBox);

            // what has no mesh, as a camera, is framed where it stands
            if (!b && sel.length) {
                b = pivotBox;
                b.center.copy(sel[0].getPosition());
                b.halfExtents.set(0, 0, 0);
                for (const e of sel) {
                    b.add(new BoundingBox(e.getPosition(), new Vec3()));
                }
            }
            if (!b) {
                return;
            }
            use('orbit');
            if (kind !== 'orbit') {
                return;
            }
            const at = b.center.clone();
            const fit = Math.min(
                Math.max(b.halfExtents.length() * FOCUS_FIT, FOCUS_MIN),
                editor.camera.farClip * FOCUS_FAR
            );
            const from = at.clone().sub(editor.forward.clone().mulScalar(fit));
            pivot.setPosition(at);
            car._center.set(0, 0, 0);
            car._focus.copy(at);
            car._controller.attach(new car._pose.constructor().look(from, at), true);
        };

        // the drive hears the canvas's pointer and keys, but not a press on a gizmo handle: a right-drag flies, any
        // other drag orbits, and so does the wheel
        let steering = false;
        let press = null;
        const steer = (e) => {
            if (!drives) {
                return;
            }
            if (e.type === 'pointerdown') {
                if (onHandle) {
                    return;
                }
                steering = true;
                canvas.setPointerCapture?.(e.pointerId);

                // with no drive yet, a press waits to be a drag, so a click that selects leaves the view as it is
                if (!car) {
                    return void (press = e);
                }
                use(e.button === 2 ? 'fly' : 'orbit');
            } else if (e.type === 'pointermove' && press) {
                if (Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) <= CLICK_SLOP) {
                    return;
                }
                use(press.button === 2 ? 'fly' : 'orbit');
                car?._pointerListener(press);
                press = null;
            } else if (e.type === 'pointerup') {
                press = null;
                if (!steering) {
                    return;
                }
                steering = false;
            } else if (e.type === 'wheel') {
                e.preventDefault();
                use('orbit');
            }
            car?._pointerListener(e);
        };
        for (const t of ['pointerdown', 'pointermove', 'pointerup']) {
            canvas.addEventListener(t, steer);
        }
        canvas.addEventListener('wheel', steer, { passive: false });
        canvas.addEventListener('contextmenu', (e) => paused && e.preventDefault());

        // [ and ]: the selection steps through what a click could select (the entities whose meshes the picker draws,
        // and those shown by an icon) in hierarchy order, and the status line says where it is. in comment mode, where
        // the selection is not outlined, it is outlined as what a comment would be on
        const cycle = (d) => {
            const can = new Set(helperNodes);
            for (const l of pickLayers()) {
                for (const mi of l.meshInstances) {
                    const e = mi.pick && owner(mi.node);
                    if (e) {
                        can.add(e);
                    }
                }
            }
            const all = [];
            app.root.forEach((n) => can.has(n) && all.push(n));
            if (!all.length) {
                return;
            }
            const i = all.indexOf(sel.at(-1));
            const e = all[i < 0 && d < 0 ? all.length - 1 : (i + d + all.length) % all.length];
            hov = commenting ? e : hov;
            say('selected', 2000, { paths: [pathOfE(e)] });
            select([e]);
        };

        // in the capture phase, as the inspector's panel keeps the keys pressed on it to itself
        addEventListener(
            'keydown',
            (e) => {
                if (!paused || typing(e.composedPath()[0]) || e.metaKey || e.ctrlKey || e.altKey) {
                    return;
                }
                if (FLY_KEYS.test(e.code)) {
                    use('fly');
                } else if (e.code === 'KeyF' && !e.repeat && !e.shiftKey) {
                    return focus();
                } else if (e.code === 'KeyV' && !e.repeat && !e.shiftKey) {
                    return viewFrom();
                } else if (e.code === 'KeyG' && !e.repeat && !e.shiftKey) {
                    return setGrid(!gridOn);
                } else if (e.code === 'KeyU' && !e.repeat && !e.shiftKey) {
                    return setUi(!uiOn);
                } else if (e.code === 'KeyP' && !e.repeat && !e.shiftKey) {
                    // a click picks a model's deepest mesh node: P goes up to its parent entity, as far as the top
                    return select([...new Set(sel.map((x) => owner(x.parent) ?? x))]);
                } else if (STEP_KEYS[e.code] && !e.shiftKey) {
                    return cycle(STEP_KEYS[e.code]);
                }
                car?._onKey(e, true);
            },
            true
        );
        addEventListener('keyup', (e) => car?._onKey(e, false), true);
        addEventListener('blur', () => ((press = null), car?._onBlur()));

        const tick = (dt) => {
            // a camera the app made or enabled since the pause would draw over the editor's
            for (const c of app.systems.camera.cameras) {
                if (c.enabled && !c.renderTarget && !isMine(c.entity)) {
                    c.enabled = false;
                    gameCams.push(c);
                }
            }
            app.graphicsDevice.update();
            if (car) {
                lean.slerp(lean, Quat.IDENTITY, 1 - LEVEL ** (dt * 1000));
            }
            car?._onPrerender();
            if (gameFrame && editorFrame) {
                copyFrame();
                editorFrame.postUpdate(dt);
            }
            for (const h of [...updates]) {
                h.run(dt);
            }
        };
        const focusOf = (e) => {
            const b = boundsOf(
                app.root
                    .findComponents('render')
                    .map((r) => r.entity)
                    .filter((x) => !isMine(x)),
                scene
            );
            const d = b ? Math.min(Math.max(b.center.distance(e.getPosition()), 1), 50) : FOCUS_DEFAULT;
            return e.getPosition().clone().add(e.forward.clone().mulScalar(d));
        };
        const poseFrom = (src) => {
            editor.setPosition(src.getPosition());
            editor.setRotation(src.getRotation());
        };

        // the editor camera sees what the game camera does, from its own view
        const makeEditor = () => {
            const g = game.camera;
            editor = new Entity('DirectorCamera');
            mine.add(editor);
            editor.addComponent('camera', {
                fov: g.fov,
                nearClip: g.nearClip,
                farClip: g.farClip,
                projection: g.projection,
                orthoHeight: g.orthoHeight,
                clearColor: g.clearColor.clone(),
                clearColorBuffer: g.clearColorBuffer,
                clearDepthBuffer: g.clearDepthBuffer,
                toneMapping: g.toneMapping,
                gammaCorrection: g.gammaCorrection,
                priority: g.priority,
                rect: g.rect.clone(),
                layers: [
                    ...g.layers.filter((id) => id !== glayer.id && id !== hlayer.id),
                    gridLayer.id,

                    // the grid's scene colour is captured where the depth layer is drawn
                    ...(g.layers.includes(LAYERID_DEPTH) ? [] : [LAYERID_DEPTH])
                ]
            });
            app.root.addChild(editor);

            // the helpers draw for the editor camera alone, which takes their layer off the game camera
            for (const h of Object.values(helpers)) {
                h.camera = editor.camera;
            }
            poseFrom(game);
        };
        const useCam = (c) => {
            cam = c;
            for (const g of Object.values(gizmos)) {
                g.camera = c?.camera ?? g.camera;
            }
            attach();
        };
        const showPlay = () => {
            // lit while playing, as Unity's play button is
            hud.btn.play.setAttribute('aria-pressed', String(!paused));
            hud.name('play');
            if (paused) {
                delete hud.host.dataset.playing;
            } else {
                hud.host.dataset.playing = '';
            }
            showUi();
            for (const n of ['step', 'focus', 'grid', 'ui']) {
                hud.btn[n].disabled = !paused;
                hud.why(n, 'pause-first');
            }
            showView();
            showHistory();
            for (const n of ['translate', 'rotate', 'scale', 'space', 'snap']) {
                const only = ['rotate', 'scale'].includes(n) && moveOnly();
                hud.btn[n].disabled = !paused || !editable || only;
                hud.why(n, !paused ? 'pause-first' : !editable ? 'no-db' : 'move-only');
            }
        };

        // a reload (a source change) keeps the pause, the editor camera's pose and the selection, for this tab
        const kept = (k) => attempt(() => JSON.parse(sessionStorage.getItem(k)))[1];
        const spot = kept(CAMERA_KEY);
        addEventListener('pagehide', () =>
            attempt(() => {
                sessionStorage.setItem(PAUSED_KEY, paused ? '1' : '0');
                sessionStorage.setItem(SELECTION_KEY, JSON.stringify(sel.map(pathOfE)));
                if (editor) {
                    const [p, r] = [editor.getPosition(), editor.getRotation()];
                    sessionStorage.setItem(CAMERA_KEY, JSON.stringify([p.x, p.y, p.z, r.x, r.y, r.z, r.w]));
                }
            })
        );
        const pause = (atGame = false) => {
            if (paused) {
                return;
            }
            game = findCam() ?? game;

            // the editor camera is made from the game's: with none yet, there is nothing to look through
            if (!editor && !game?.camera) {
                return say('no-camera', 3000);
            }
            paused = true;
            director.gate.paused = true;

            // the app lets go of the pointer and of every key and button it holds
            document.exitPointerLock?.();
            director.release();
            director.toApp(() => dispatchEvent(new FocusEvent('blur')));
            app.update = tick;
            gameCams = app.systems.camera.cameras.filter((c) => c.enabled && !c.renderTarget && !isMine(c.entity));
            if (!editor) {
                makeEditor();

                // where it was before a reload, unless the pause is for a comment on the game's view
                if (!atGame && Array.isArray(spot) && spot.length === 7 && spot.every(Number.isFinite)) {
                    editor.setPosition(...spot.slice(0, 3));
                    editor.setRotation(...spot.slice(3));
                }
            } else if (atGame) {
                poseFrom(game);
            }
            editor.enabled = true;
            followFrame();
            for (const c of gameCams) {
                c.enabled = false;
            }
            syncIcons();
            useCam(editor);
            restart();
            const ctx = app.soundManager?._context;
            if (ctx?.state === 'running') {
                audio = ctx;
                ctx.suspend().catch(() => {});
            }
            attempt(() => entry.pause?.());
            showPlay();
            paint();
        };
        const resume = () => {
            if (!paused) {
                return;
            }
            paused = false;
            director.gate.paused = false;
            delete app.update;
            restart();
            for (const c of gameCams) {
                // not one the app destroyed meanwhile
                if (c.entity?.camera === c) {
                    c.enabled = true;
                }
            }
            editor.enabled = false;
            useCam(findCam());
            audio?.resume().catch(() => {});
            audio = null;
            attempt(() => entry.resume?.());

            // the selection is kept, shown again on the next pause
            hov = null;
            showPlay();
            paint();
        };
        const toggle = () => (paused ? resume() : pause());

        // the app's real update, once, with a fixed delta; its own clocks (pause/resume) are not advanced
        const step = () => {
            if (!paused) {
                return;
            }
            delete app.update;
            app.update(STEP_DT);
            app.update = tick;
            syncIcons();
        };
        const viewFrom = () => {
            const c = selCam();
            if (!paused || !c || !editor) {
                return;
            }
            poseFrom(c);
            restart();
        };
        director.gate.ui.add(hud.host);

        // the inspector panel: a read-only view of the app beside our toolbar, on the engines it supports. the toolbar
        // holds every viewport control, so the panel's pause, step, pick, fly, orbit and gizmos are hidden (our picker also
        // finds world points and areas), as is its MCP switch, whose tools would pause and step the app past our toolbar;
        // the selection is shared, and shown once, as our outline while paused
        // its toggle is the viewer's, beside the comments panel's: we say whether it can open and whether it is open
        let canInspect = false;
        let inspecting = false;

        // a window of its own the panel is popped out into, from the viewer's frame beside the app
        let pop = null;
        const tellInspector = () =>
            document.dispatchEvent(
                new CustomEvent('agent:inspector', {
                    detail: { available: canInspect, open: inspecting, popped: !!pop }
                })
            );
        fetch(`${INSPECTOR}/package.json`)
            .then((r) => r.json())
            .then((p) => {
                canInspect = satisfies(p.peerDependencies?.playcanvas, version);
                tellInspector();
            })
            .catch(() => {});
        document.addEventListener('agent:inspector-toggle', () => canInspect && inspect());
        const inspect = async () => {
            if (inspector) {
                return void (inspector.visible = !inspector.visible);
            }
            const [e, m] = await settle(import(`${INSPECTOR}/src/index.js`));
            if (e) {
                console.error(`Director: the inspector did not load: ${e.message}`);
                return say('inspector-load');
            }
            const before = new Set(document.body.children);
            director.ours(() => {
                const [ie, x] = attempt(
                    () =>
                        new m.Inspector(app, {
                            dock: 'right',
                            pauseKey: '',
                            stepKey: '',
                            toggleKey: '',
                            storageKey: 'director-inspector',
                            theme: document.documentElement.dataset.theme ?? 'auto',
                            onVisibleChange: (v) => {
                                inspecting = v;
                                tellInspector();
                            }
                        })
                );
                if (ie) {
                    console.error(`Director: the inspector did not open: ${ie.message}`);
                    return say('inspector-open');
                }
                inspector = x;

                // the panel takes the viewer's theme, which the runtime sets on this page
                new MutationObserver(
                    () => (inspector.theme = document.documentElement.dataset.theme ?? 'auto')
                ).observe(document.documentElement, { attributeFilter: ['data-theme'] });
            });
            if (!inspector) {
                return;
            }
            for (const b of [
                inspector._pauseBtn,
                inspector._stepBtn,
                inspector._pickBtn,
                inspector._flyBtn,
                inspector._orbitBtn,
                inspector._mcpBtn,
                ...Object.values(inspector._transformBtns ?? {})
            ]) {
                b?.style.setProperty('display', 'none');
            }

            // its transform fields would edit past our undo and kept edits, so they stay read-only
            const render = inspector._properties._renderSections;
            inspector._properties._renderSections = function (model) {
                for (const s of model) {
                    for (const r of s.rows) {
                        delete r.value.edit;
                    }
                }
                render.call(this, model);
            };

            const own = inspector._hierarchy.onSelect;
            inspector._hierarchy.onSelect = (node) => {
                own(node);
                if (syncing) {
                    return;
                }
                syncing = true;
                const e = node && owner(node);
                select(e ? [e] : []);
                syncing = false;
            };
            const draw = inspector._drawHighlight;
            inspector._drawHighlight = function (node, color) {
                if (!(paused && sel.includes(node))) {
                    draw.call(this, node, color);
                }
            };
            if (sel.length) {
                select(sel);
            }
            const host = [...document.body.children].find((n) => !before.has(n));
            if (host) {
                director.gate.ui.add(host);
            }

            // in the viewer, the panel moves beside the app into its inspector frame, as it would to a pop-out window,
            // and stays there hidden; a page on its own keeps it docked over the canvas
            const [, side] = attempt(() => parent !== window && parent.frames['director-inspector']?.document);
            if (side?.body) {
                director.ours(() => {
                    const win = side.defaultView;
                    const move = (w) => w.document.body.replaceChildren(w.document.adoptNode(inspector._host));
                    move(win);
                    const css = side.createElement('style');
                    css.textContent = INSPECTOR_SIDE_CSS;
                    inspector._host.shadowRoot.append(css);

                    // the editor keys work with the keyboard in the panel too, but in a field that types them. heard in
                    // the capture phase: the panel stops the keys pressed on its tabs and buttons before they bubble here
                    const hook = (w) => {
                        w.addEventListener('keydown', inspector._onKeyDown);
                        for (const n of ['keydown', 'keyup']) {
                            w.addEventListener(
                                n,
                                (e) => {
                                    // play and step are heard from the panel too, not left to the browser's print
                                    if (n === 'keydown' && director.gate.hotkey?.(e)) {
                                        return e.preventDefault();
                                    }
                                    const edit = e.metaKey || e.ctrlKey ? e.code === 'KeyZ' : SIDE_KEYS.test(e.code);

                                    // Esc pressed on the panel is the panel's: it closes its menu or clears a range
                                    const own = e.code === 'Escape' && e.composedPath().includes(inspector._host);
                                    if (paused && edit && !own && !e.altKey && !typing(e.composedPath()[0])) {
                                        window.dispatchEvent(new KeyboardEvent(n, e));
                                    }
                                },
                                true
                            );
                        }
                    };
                    hook(win);
                    inspector._popup = win;

                    // back into the viewer's frame from the window, which closes
                    const dockSide = () => {
                        const w = pop;
                        pop = null;
                        inspector._popup = win;
                        move(win);
                        if (!w.closed) {
                            w.close();
                        }
                        inspector._applyLayout();
                        tellInspector();
                    };
                    const popOut = () => {
                        if (pop) {
                            return pop.focus();
                        }
                        const h = Math.max(480, Math.round(screen.availHeight * 0.8));
                        const w = win.open(
                            '',
                            'director-inspector-pop',
                            `popup=yes,width=${inspector._width},height=${h}`
                        );
                        if (!w) {
                            return say('inspector-pop');
                        }
                        w.document.title = 'Inspector';
                        w.document.documentElement.style.height = '100%';
                        w.document.body.style.cssText = 'margin: 0; height: 100%; overflow: hidden;';
                        pop = w;
                        inspector._popup = w;
                        move(w);
                        hook(w);
                        w.addEventListener('pagehide', () => pop === w && dockSide());
                        inspector._applyLayout();
                        tellInspector();
                    };

                    // the panel's own pop-out button pops it out of the viewer's frame, and docks it back there
                    const btn = inspector._popBtn.cloneNode(true);
                    inspector._popBtn.replaceWith(btn);
                    inspector._popBtn = btn;
                    btn.addEventListener('click', () => (pop ? dockSide() : popOut()));

                    // the panel docks into the viewer's frame, never over the canvas, when hidden or its window closes
                    const dock = inspector._dockBack;
                    inspector._dockBack = function () {
                        if (pop && this._popup === pop) {
                            dockSide();
                        } else if (this._popup !== win || win.closed) {
                            dock.call(this);
                        }
                    };
                    const layout = inspector._applyLayout;
                    inspector._applyLayout = function () {
                        layout.call(this);
                        btn.className = btn.className.replace(/\bpci-i-\S+/, `pci-i-${pop ? 'dock' : 'popout'}`);
                        btn.setAttribute('aria-label', pop ? 'Dock' : 'Pop out');
                        btn.dataset.tip = pop
                            ? 'Bring the panel back beside the app'
                            : 'Move the panel to a window of its own';
                    };
                    inspector._applyLayout();

                    // a reload takes its panel, and its window, with it
                    addEventListener('pagehide', () => {
                        inspector._host?.remove();
                        pop?.close();
                    });
                });
            }
            inspecting = true;
            tellInspector();
        };
        // the mini-stats over the app's canvas: frame time and its gpu and cpu passes, draw calls and memory. its
        // toggle is the viewer's too, and a reload keeps it as it was
        let stats = null;
        const tellStats = () =>
            document.dispatchEvent(
                new CustomEvent('agent:stats', { detail: { available: true, open: !!stats?.enabled } })
            );
        const showStats = (on) => {
            if (on && !stats) {
                director.ours(() => {
                    const [e, x] = attempt(() => createStats(app, canvas));
                    if (e) {
                        console.error(`Director: MiniStats did not open: ${e.message}`);
                        return say('stats-open');
                    }
                    stats = x;
                    director.gate.ui.add(stats.div);
                });
            } else if (stats) {
                stats.enabled = on;
            }
            if (on && !stats) {
                return;
            }
            localStorage.setItem(STATS_KEY, on ? '1' : '0');
            tellStats();
        };
        document.addEventListener('agent:stats-toggle', () => showStats(!stats?.enabled));
        if (localStorage.getItem(STATS_KEY) === '1') {
            showStats(true);
        } else {
            tellStats();
        }

        director.gate.hotkey = (e) => {
            if (e.code !== 'KeyP' || !(MAC ? e.metaKey : e.ctrlKey) || e.shiftKey) {
                return false;
            }
            if (!e.altKey) {
                toggle();
            } else if (paused) {
                step();
            }
            return true;
        };
        if (kept(PAUSED_KEY)) {
            pause();
        }
        select(
            [kept(SELECTION_KEY)].flat().flatMap((p) => {
                const at = typeof p === 'string' ? appNodesAt(p) : [];
                return at.length === 1 ? at : [];
            })
        );
        showPlay();
        report();

        // the gallery's thumbnail: a still of the app once it has had a moment to load, taken while it is in view
        setTimeout(async () => {
            if (document.visibilityState !== 'visible' || !canvas.clientWidth || !canvas.clientHeight) {
                return;
            }
            const image = await capture(canvas.getBoundingClientRect());
            if (image) {
                settle(
                    fetch('/_frame/api/thumb', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ image })
                    })
                );
            }
        }, THUMB_AFTER_MS);

        both = true;
        canvas.dataset.directorTools = '';
        console.info('Director tools ready', { editable, camera: pathOfE(cam) });
        return {
            app,
            select,
            gizmos,
            helpers,
            hud,
            say,
            pause,
            resume,
            step,
            paused: () => paused,
            drive: () => car,
            inspector: () => inspector,
            grid: () => grid.enabled,
            stats: () => stats,
            inspectable: () => canInspect,

            // an entity the agent's scene call adds for one image (the camera it looks through) is ours while there
            mine,

            // what of the engine's is ours beside our entities, for the agent's scene calls to leave out: our layers,
            // and the outline's and the picker's render targets with their textures
            made: () => [
                ...ourLayers,
                ...[outline.rt, outline.tempRt, picker.renderTarget, picker.renderTargetDepth].flatMap((t) =>
                    t ? [t, t.colorBuffer, t.depthBuffer] : []
                )
            ],

            // runs f while the canvas shows none of our overlays (outlines, grid, helpers, gizmos), for the agent's
            // screenshot; a gizmo let go of mid-drag would end the drag, so it waits for the person to finish one
            bare: async (f) => {
                while (dragging.size) {
                    await new Promise((r) => app.once('frameend', r));
                }
                capturing++;
                attach();
                paint();
                const [e, r] = await settle(f());
                capturing--;
                attach();
                paint();
                if (e) {
                    throw e;
                }
                return r;
            }
        };
    }
};
