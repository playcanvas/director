// runs the agent's scene calls in this page: read-only tools of the inspector, on an instance of its own that shows
// no panel, and a tree of our own. the daemon wakes every page of the stage; one takes the call and posts back what
// the tool returned
import { pathOf, round } from './core.mjs';
import pc from './engine.mjs';

const INSPECTOR = '/_frame/live/inspector';
const API = '/_frame/api/scene';
const SHOT = 'playcanvas_screenshot';

// how long a call waits for the scene tools to mount on the app, such as while its page still loads, and how long
// for either that or a frame of the app before it asks the daemon whether the page's uncaught errors are why
const MOUNT_MS = 25000;
const QUICK_MS = 2000;
const UNMOUNTED = "Director's scene tools have not mounted on the app";
const NO_FRAME = `No frame rendered in ${QUICK_MS / 1000} s, so nothing could be captured: the app is not running`;

// the daemon's SCENE_RESULT_CHARS: a tree stops at the last entity that fits in it under its first line
const RESULT_MAX_CHARS = 40000;
const TREE_HEAD_CHARS = 200;
const TREE_LIMIT = 500;
const DECIMALS = 3;

// the camera a screenshot's `camera` or `frame` is drawn by, how far past a tight fit it stands back, and the
// radius it gives an entity that draws nothing
const LOOK = 'DirectorLook';
const LOOK_FIT = 1.1;
const LOOK_EMPTY = 0.5;

// the daemon's SCENE_IMAGE_CHARS: a png over it is taken again smaller, down to this side
const IMAGE_MAX_CHARS = 1400000;
const IMAGE_MIN_SIDE = 64;

// the scene tools' editor camera, added to the app's root at the first pause
const EDITOR = 'DirectorCamera';

// the lists where what the scene tools made shows among the app's own, and the most entries the inspector returns at
// once
const MADE_LISTS = [
    'cameras',
    'layers',
    'materials',
    'meshes',
    'textures',
    'renderTargets',
    'shaders',
    'passes',
    'memory'
];
const LIST_MAX = 500;

// what a screenshot of the canvas says about itself, so it is not taken for more than it is
const CANVAS_NOTE = 'The image is the WebGL canvas only: HTML drawn over it, such as a DOM HUD, is not in it.';
const PAUSED_NOTE =
    "The app is paused in Director, so this is the view of the person's editor camera, not of the game's camera, which is back on Play. Director's grid, gizmos and outlines are left out.";
const LOOK_NOTE =
    "Drawn by a camera of Director's own, added for this image and removed after it: it has the pose and lens of the camera `view.camera` names (the app's, or the person's editor camera while they have the app paused), moved back along its view to fit `view.frame` when one is given, and none of that camera's post-processing. Nothing of the app's was changed.";
const OWN_NOTE =
    "These frame stats are of Director's own headless Chrome, which draws in software in a browser nobody sees: they say nothing of how fast the app runs for a person.";
const ID_NOTE = 'An id lasts one page load: if the app reloaded since you got this one, find the object again';
const NO_APP = 'no PlayCanvas application on this page';

const director = globalThis[Symbol.for('playcanvas.director')];

// set by the daemon in its own headless tab, which answers while no viewer shows the stage
const own = globalThis[Symbol.for('playcanvas.director.own')] === true;

const settle = (p) =>
    p.then(
        (v) => [null, v],
        (e) => [e]
    );

// what the scene tools add to the app's root while they mount: their gizmos and grid, and the engine's helpers
const ours = new WeakSet();

// the textures, buffers and shaders made on the app's device while code of ours runs, such as the gizmos' icons
const born = new WeakSet();
let problem = null;
let inspector = null;
let busy = false;
let again = false;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const vec = (v) => round([v.x, v.y, v.z], DECIMALS);

const post = (body) =>
    settle(
        new Promise((ok) =>
            ok(
                fetch(API, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ ...body, own, load: performance.timeOrigin })
                })
            )
        ).then((r) => r.json())
    );

// whether the daemon answered a call this page is kept waiting on: it does once the page reported uncaught errors
const gaveUp = async (call, error) => (await post({ call, stuck: true, error }))[1]?.errors > 0;

const open = async (call) => {
    for (let asked = 0, end = Date.now() + MOUNT_MS; !director?.tools;) {
        // the page has loaded and no app was found on it, or one the tools can't mount on: waiting changes nothing
        if (director?.absent || problem) {
            throw new Error(
                problem
                    ? `Director's scene tools can't mount on the app: ${problem}`
                    : `${NO_APP}: none was found once it had loaded. If the app starts later, call again once it runs`
            );
        }
        const ask = performance.now() - asked > QUICK_MS;
        if (ask) {
            asked = performance.now();
        }
        if (Date.now() > end || (ask && (await gaveUp(call, UNMOUNTED)))) {
            throw new Error(UNMOUNTED);
        }
        await wait(100);
    }
    const { app } = director.tools;
    const { Inspector } = await import(`${INSPECTOR}/src/index.js`);
    const x = director.ours(
        () => new Inspector(app, { visible: false, storageKey: null, toggleKey: '', pauseKey: '', stepKey: '' })
    );

    // on for our calls alone: turned on as an option, a browser with WebMCP would be offered every tool, and those
    // that pause and step the app with them
    x._mcp = true;

    // ids count from a number of this load's own, so one from an earlier load finds nothing, never another object
    x._refs._next = 1e5 + Math.floor(Math.random() * 9e5);

    // the tools leave out what is ours, as they leave out the inspector's own
    const exclude = x._mcpHost.exclude;
    x._mcpHost.exclude = (n) => exclude(n) || ours.has(n) || (n.parent === app.root && n.name === EDITOR);
    return x;
};

/**
 * a test of whether an object of the engine's is the scene tools' own, for the agent to be shown the app alone: their
 * entities and components, their layers and render targets, what was made on the device while their code ran, and
 * the meshes with their buffers, the materials with their textures and shaders, and the scene colour grabs that
 * nothing of the app's draws with; and what a pass draws of their layers
 */
const madeBy = (x) => {
    const { app, made } = director.tools;
    const mine = new Set(made());
    const used = new Set();
    const drawn = (mi, to) => {
        const buffers = [mi.mesh?.vertexBuffer, ...(mi.mesh?.indexBuffer ?? []), mi.instancingData?.vertexBuffer];
        for (const o of [mi.mesh, mi.material, ...buffers]) {
            to.add(o);
        }
        for (const v of Object.values({ ...mi.material?.parameters, ...mi.parameters })) {
            to.add(v.data);
        }
        for (const s of mi._shaderCache?.values?.() ?? []) {
            to.add(s?.shader);
        }
    };
    const visit = (n, own) => {
        own ||= x._mcpHost.exclude(n);
        const to = own ? mine : used;
        const grab = n.camera?.camera.renderPassColorGrab;
        to.add(grab);
        for (const rt of [n.camera?.renderTarget, grab?.colorRenderTarget]) {
            for (const o of rt ? [rt, rt.colorBuffer, rt.depthBuffer] : []) {
                to.add(o);
            }
        }
        for (const mi of [...(n.render?.meshInstances ?? []), ...(n.model?.meshInstances ?? [])]) {
            drawn(mi, to);
        }
        for (const o of own ? [n, ...Object.values(n.c ?? {})] : []) {
            mine.add(o);
        }
        for (const c of n.children) {
            visit(c, own);
        }
    };
    visit(app.root, false);

    // what is on a layer of ours with no entity, as the lines of a gizmo are
    for (const mi of made().flatMap((l) => l?.meshInstances ?? [])) {
        drawn(mi, mine);
    }
    const own = (o) => !!o && (mine.has(o) || born.has(o)) && !used.has(o);

    // a step of a pass that draws a layer of ours, and a pass of such steps alone
    const step = (s) => own(s?.layer);
    return (o) => own(o) || step(o?.step) || (o?.layerRenderSteps?.length > 0 && o.layerRenderSteps.every(step));
};

// a list without what the scene tools made: read whole, then the part asked for of what is left
const listed = async (x, args) => {
    const made = madeBy(x);
    const all = [];
    for (let r = { truncated: true }; r.truncated;) {
        r = await x.executeTool('playcanvas_list', { ...args, offset: all.length, limit: LIST_MAX });
        all.push(...r.entries);
    }
    const kept = all.filter((e) => !made(x._refs.get(e.$id)));
    const offset = args.offset ?? 0;
    const entries = kept.slice(offset, offset + (args.limit ?? 100));
    return { kind: args.kind, total: kept.length, offset, entries, truncated: offset + entries.length < kept.length };
};

// the app's entity at a path, as the tree and the viewer give paths (the inspector's have no leading slash): the
// first, of several sharing it, and the root for '/'
const at = (x, path) => {
    let list = [director.tools.app.root];
    for (const name of typeof path === 'string' ? path.split('/').filter(Boolean) : [null]) {
        list = list.flatMap((n) => n.children.filter((c) => c.name === name && !x._mcpHost.exclude(c)));
    }
    if (!list.length) {
        throw new Error(`No entity at path ${JSON.stringify(path)}: director_tree lists the paths there are`);
    }
    return list[0];
};

/**
 * director_tree: the hierarchy under `root`, `depth` levels down, a line an entity: its path, local position, euler
 * angles and scale, whether it is enabled and its component types. the first line counts them, and how many the
 * `limit` or the size of a result left out, which are the last in hierarchy order
 */
const tree = (x, args) => {
    const { app } = director.tools;
    for (const [k, min, unset] of [
        ['depth', 0, 'every level'],
        ['limit', 1, TREE_LIMIT]
    ]) {
        if (args[k] !== undefined && !(Number.isInteger(args[k]) && args[k] >= min)) {
            throw new Error(
                `\`${k}\` is ${JSON.stringify(args[k])}: pass a whole number, ${min} or more, or leave it out for ${unset}`
            );
        }
    }
    const top = at(x, args.root ?? '/');
    const depth = args.depth ?? Infinity;
    const limit = args.limit ?? TREE_LIMIT;
    const rows = [];
    let total = 0;
    let room = RESULT_MAX_CHARS - TREE_HEAD_CHARS;
    const visit = (n, d) => {
        if (x._mcpHost.exclude(n)) {
            return;
        }
        if (total++ === rows.length && rows.length < limit) {
            const row = {
                path: pathOf(n, app.root),
                pos: vec(n.getLocalPosition()),
                rot: vec(n.getLocalEulerAngles()),
                scale: vec(n.getLocalScale()),
                enabled: n.enabled,
                components: Object.keys(n.c ?? {})
            };
            room -= JSON.stringify(row).length + 1;
            if (room >= 0) {
                rows.push(row);
            }
        }
        for (const c of d < depth ? n.children : []) {
            visit(c, d + 1);
        }
    };
    visit(top, 0);
    const head = { root: pathOf(top, app.root), entities: total, listed: rows.length };
    return [total > rows.length ? { ...head, left: total - rows.length } : head, ...rows];
};

// the world bounds of what an entity and those under it draw; a point where it stands when they draw nothing
const bounds = (x, e) => {
    let b = null;
    const visit = (n) => {
        if (x._mcpHost.exclude(n)) {
            return;
        }
        for (const mi of [...(n.render?.meshInstances ?? []), ...(n.model?.meshInstances ?? [])]) {
            b = b ? (b.add(mi.aabb), b) : mi.aabb.clone();
        }
        n.children.forEach(visit);
    };
    visit(e);
    return b ?? new pc.BoundingBox(e.getPosition().clone(), new pc.Vec3());
};

/**
 * runs f while a camera of ours draws the canvas over the app's own: placed as the app's camera at `camera` is (else
 * the one the app shows through), and with `frame` moved back along its view until that entity's bounds fill the
 * image. nothing of the app's is touched, and the camera is gone once f settles
 */
const look = async (x, { camera, frame }, f) => {
    const { app, mine, made } = director.tools;
    const editor = (n) => n.parent === app.root && n.name === EDITOR;

    // what the canvas shows through: the app's last camera that is on, or the person's editor camera while they have
    // the app paused
    const from =
        camera === undefined
            ? app.systems.camera.cameras
                  .filter((c) => !c.renderTarget && (editor(c.entity) || !x._mcpHost.exclude(c.entity)))
                  .at(-1)
            : at(x, camera).camera;
    if (!from) {
        throw new Error(
            camera === undefined
                ? 'The app has no camera that is on to take the view from: name one with `camera`'
                : `The entity at ${JSON.stringify(camera)} has no camera component: \`camera\` takes the path of one that has (playcanvas_list with kind "cameras" lists them)`
        );
    }
    const src = from.entity;
    const pos = src.getPosition().clone();
    const view = { camera: editor(src) ? 'the editor camera' : pathOf(src, app.root) };

    // a named camera the app has off is looked through all the same, and the result says so
    const off = !from.enabled ? 'its camera component' : !src.enabled ? 'its entity' : null;
    let { nearClip, farClip, orthoHeight } = from;
    if (frame !== undefined) {
        const target = at(x, frame);
        const b = bounds(x, target);
        const r = Math.max(b.halfExtents.length(), LOOK_EMPTY) * LOOK_FIT;
        const aspect = app.graphicsDevice.width / app.graphicsDevice.height;
        const half = (from.fov * Math.PI) / 360;
        const narrow = Math.atan(Math.tan(half) * (from.horizontalFov ? Math.min(1, 1 / aspect) : Math.min(1, aspect)));
        const d = from.projection === pc.PROJECTION_ORTHOGRAPHIC ? r * 2 + nearClip : r / Math.sin(narrow);
        pos.copy(b.center).sub(src.forward.clone().mulScalar(d));
        nearClip = Math.min(nearClip, (d - r) / 2);
        farClip = Math.max(farClip, d + r * 2);
        orthoHeight = r / Math.min(1, aspect);
        Object.assign(view, { frame: pathOf(target, app.root), distance: round([d], DECIMALS)[0] });
    }
    view.position = vec(pos);

    // a camera whose look is the engine's camera-frame script draws linear colour for it: ours maps it as the script
    // would, without its effects
    const graded = src.script?.scripts?.find((s) => s.engineCameraFrame && s.rendering);
    const hidden = new Set(made());
    const e = new pc.Entity(LOOK);
    e.addComponent('camera', {
        projection: from.projection,
        fov: from.fov,
        horizontalFov: from.horizontalFov,
        orthoHeight,
        nearClip,
        farClip,
        clearColor: from.clearColor.clone(),
        toneMapping: graded ? graded.rendering.toneMapping : from.toneMapping,
        gammaCorrection: graded ? pc.GAMMA_SRGB : from.gammaCorrection,
        priority: Math.max(...app.systems.camera.cameras.map((c) => c.priority)) + 1,
        layers: from.layers.filter((id) => !hidden.has(app.scene.layers.getLayerById(id)))
    });
    e.setPosition(pos);
    e.setRotation(src.getRotation());
    mine.add(e);
    ours.add(e);
    app.root.addChild(e);
    const [err, r] = await settle(f());
    e.destroy();
    mine.delete(e);
    if (err) {
        throw err;
    }
    return { ...r, view, ...(off && { off }) };
};

const run = async (id, tool, args) => {
    inspector ??= open(id);
    const [oe, x] = await settle(inspector);
    if (oe) {
        inspector = null;
        throw oe;
    }
    if (tool === 'director_tree') {
        return { result: tree(x, args) };
    }
    const { app } = director.tools;
    const { camera, frame, ...rest } = tool === SHOT ? args : {};
    const viewed = camera !== undefined || frame !== undefined;
    if (viewed && args.id) {
        throw new Error('`camera` and `frame` are for an image of the canvas: leave out `id`');
    }
    const exec = async (a) => {
        const [e, r] = await settle(new Promise((ok) => ok(x.executeTool(tool, a))));
        if (e) {
            throw /^No object with id/.test(e?.message) ? new Error(`${e.message}. ${ID_NOTE}`) : e;
        }
        return r;
    };

    // the canvas is captured as the app draws it, with none of the scene tools' overlays
    const canvas = tool === SHOT && !args.id;
    const call = (a) => (canvas ? director.tools.bare(() => exec(a)) : exec(a));
    const take = async (a) => {
        // a capture waits for the app's next frame: an app that stopped, as one that threw while it set up, has none
        const n = app.frame;
        const first = call(a);
        const quick = () =>
            Promise.race([
                first.then(
                    () => true,
                    () => true
                ),
                wait(QUICK_MS)
            ]);
        if (canvas && !(await quick()) && app.frame === n && (await gaveUp(id, NO_FRAME))) {
            throw new Error(NO_FRAME);
        }
        let r = await first;
        for (
            let side = Math.max(r?.width, r?.height) >> 1;
            r?.$image?.data.length > IMAGE_MAX_CHARS && side >= IMAGE_MIN_SIDE;
            side >>= 1
        ) {
            r = await call({ ...a, maxSize: side });
        }
        return r;
    };
    let r = await (viewed ? look(x, { camera, frame }, () => take(rest)) : take(args));
    if (tool === 'playcanvas_list' && MADE_LISTS.includes(args.kind)) {
        r = await listed(x, args);
    } else if (tool === 'playcanvas_get' && madeBy(x)(x._refs.get(args.id))) {
        throw new Error(`No object with id "${args.id}": it is Director's own, not the app's`);
    } else if (tool === 'playcanvas_get' && typeof r?.Entity?.children === 'number') {
        // the count is of the app's own, as the children listed are
        r.Entity.children = x._refs.get(args.id).children.filter((c) => !x._mcpHost.exclude(c)).length;
    } else if (tool === 'playcanvas_app_summary' && own) {
        r = { ...r, note: OWN_NOTE };
    }
    if (!r?.$image) {
        return { result: r };
    }
    const { $image, off, ...result } = r;
    const paused = canvas && !viewed && director.tools.paused();
    if (canvas) {
        result.note = [
            viewed && LOOK_NOTE,
            off &&
                `The camera \`view.camera\` names is disabled in the app (${off} is off), so the app draws nothing through it: the image is what it would show.`,
            paused && PAUSED_NOTE,
            CANVAS_NOTE
        ]
            .filter(Boolean)
            .join(' ');
    }
    return { result, image: $image.data, ...(paused && { paused: true }) };
};

// takes calls one at a time until none waits. a page nobody sees renders no frames, so it leaves them to one that does
const pump = async () => {
    if (busy) {
        return void (again = true);
    }
    if (document.hidden && !own) {
        return;
    }
    busy = true;
    for (let [, next] = await post({}); next?.call;) {
        const { call } = next;
        const [e, r] = await settle(run(call, next.tool, next.args ?? {}));
        let [pe, n] = await post({ call, ...(e ? { error: String(e?.message ?? e) } : r) });
        if (pe) {
            [, n] = await post({ call, error: `the result could not be sent: ${pe.message}` });
        }
        next = n;
    }
    busy = false;
    if (again) {
        again = false;
        pump();
    }
};

director?.onApp(({ app }) => {
    app.root.on('childinsert', (n) => !director.tools && director.inOurs() && ours.add(n));
    for (const [list, add] of [
        [app.graphicsDevice.textures, 'add'],
        [app.graphicsDevice.buffers, 'add'],
        [app.graphicsDevice.shaders, 'push']
    ]) {
        const was = list?.[add];
        if (typeof was === 'function') {
            Object.defineProperty(list, add, {
                configurable: true,
                writable: true,
                value(...a) {
                    if (director.inOurs() && a[0] && typeof a[0] === 'object') {
                        born.add(a[0]);
                    }
                    return was.apply(this, a);
                }
            });
        }
    }
});
document.addEventListener('agent:live', (e) => (problem = e.detail?.problem ?? null));
document.addEventListener('agent:scene', pump);
pump();
