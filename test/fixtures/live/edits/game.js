// a small game for the edit tests: two levels that reuse a path, a pickup that respawns, bosses that share a path, a
// model with mesh nodes below it, a cube the app spins, a mover it places every frame, and a camera it can replace.
// ?menu starts with no level, as a game with a menu does, and ?drop tweens the crate into place as it spawns
const { pc } = window;
const CRATE = [-1, 0.5, 0];
const DROP_S = 2;
const Q = new URLSearchParams(location.search);

const app = new pc.Application(document.getElementById('c'), { graphicsDeviceOptions: { antialias: false } });
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
window.addEventListener('resize', () => app.resizeCanvas());

const add = (name, parent, pos, render) => {
    const e = new pc.Entity(name);
    if (render) {
        e.addComponent('render', { type: render });
    }
    e.setLocalPosition(...pos);
    parent.addChild(e);
    return e;
};
window.camera = () => {
    const cam = add('Camera', app.root, [0, 3, 9]);
    cam.addComponent('camera', { clearColor: new pc.Color(0.2, 0.22, 0.25) });
    cam.lookAt(0, 0.5, 0);
};
window.level = (n, at = n === 2 ? [3, 0.5, -1] : CRATE) => {
    app.root.findByName('Level')?.destroy();
    const crate = add('Crate', add('Level', app.root, [0, 0, 0]), at, 'box');
    if (!Q.has('drop')) {
        return;
    }
    let t = 0;
    const tick = (dt) => {
        t = Math.min(1, t + dt / DROP_S);
        if (crate.parent) {
            crate.setLocalPosition(at[0], at[1] + 4 * (1 - t) ** 2, at[2]);
        }
        if (t === 1 || !crate.parent) {
            app.off('update', tick);
        }
    };
    crate.setLocalPosition(at[0], at[1] + 4, at[2]);
    app.on('update', tick);
};
window.spawn = (x) => {
    app.root.findByName('Pickup')?.destroy();
    add('Pickup', app.root, [x, 0.5, 2], 'sphere');
};
window.boss = (x) => add('Boss', app.root, [x, 0.5, -2], 'box');

// the game's own timer, which runs on while director has the app paused
window.respawn = (x) => setTimeout(window.spawn, 0, x);

window.camera();
if (!Q.has('menu')) {
    window.level(1);
}
add('Sun', app.root, [0, 5, 0]).addComponent('light', { type: 'directional' });
add('Seat', add('RootNode', add('Chair', app.root, [-3, 0, 0]), [0, 0, 0]), [0, 0.5, 0], 'box');
const cube = add('Cube', app.root, [0, 2, 0], 'box');
const mover = add('Mover', app.root, [0, 3, 0], 'box');

let t = 0;
window.frames = 0;
app.on('update', (dt) => {
    t += dt;
    cube.rotateLocal(0, 90 * dt, 0);
    mover.setLocalPosition(Math.sin(t), 3, 0);
});
app.on('frameend', () => window.frames++);
window.app = app;
app.start();
