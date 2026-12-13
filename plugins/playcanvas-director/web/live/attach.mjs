// finds the live app and its engine, fills in the engine bridge, and mounts the scene tools on the app
import './agent-tools.mjs';
import { findAnyEngine, findEngine, problem, problemCode } from './core.mjs';
import { set } from './engine.mjs';

// apps that never call the hook (below 2.23, or devtools: false) are looked for this long after load
const FALLBACK_MS = 1500;

const director = globalThis[Symbol.for('playcanvas.director')];
let started = false;

// the frame runtime tells the viewer, which words the problem itself from its code and the engine's version; the
// console line reaches the stage's diagnostics
const report = (text, code, version) => {
    if (text) {
        console.warn(`Director: ${text}`);
    }
    document.dispatchEvent(new CustomEvent('agent:live', { detail: { problem: text, code, version } }));
};

const env = () => {
    const map = document.querySelector('script[type="importmap"]');
    let importMap;
    try {
        const u = JSON.parse(map?.textContent ?? '{}').imports?.playcanvas;
        importMap = u && new URL(u, document.baseURI).href;
    } catch {}
    return {
        pc: globalThis.pc,
        importMap,
        resources: performance.getEntriesByType('resource').map((r) => r.name),
        load: (u) => import(u)
    };
};

const mount = async (entry) => {
    if (started) {
        return;
    }
    started = true;
    director.absent = false;
    const { pc } = await findEngine(entry, env());
    const why = problem(entry, pc);
    if (why) {
        return report(why, problemCode(entry, pc), pc?.version ?? entry?.version);
    }
    set(pc);
    const { mountTools } = await import('./scene-tools.mjs');
    director.tools = await mountTools(entry);
    report(null);
};

director?.onApp((e) =>
    mount(e).catch((err) => console.error(`Director: the scene tools did not mount: ${err?.stack ?? err}`))
);

const fallback = async () => {
    if (started) {
        return;
    }
    const found = await findAnyEngine(env());
    if (started) {
        return;
    }

    // a page with no PlayCanvas at all is just a web page: the viewer shows it as it is, and an agent's scene call is
    // told so at once
    if (!found) {
        director.absent = true;
        return console.info(`Director: ${problem(null, null)}`);
    }
    mount({ app: found.app, version: found.pc.version, pc: found.pc }).catch((err) =>
        console.error(`Director: the scene tools did not mount: ${err?.stack ?? err}`)
    );
};
const later = () => setTimeout(fallback, FALLBACK_MS);
if (document.readyState === 'complete') {
    later();
} else {
    addEventListener('load', later, { once: true });
}
