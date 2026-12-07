import { Mesh, VertexBuffer } from 'playcanvas';

import { containerParts } from './asset-view.js';
import { describeValue } from './describe.js';
import { collectMeshInstances } from './instance-survey.js';
import { nodeLabel } from './memory-view.js';
import { formatBytes, makeSection, makeUsageSection, push } from './model.js';
import { meshInstanceRows, meshRows } from './node-model.js';

/** @import { AppBase } from 'playcanvas' */
/** @import { Asset } from 'playcanvas' */
/** @import { AssetRegistry } from 'playcanvas' */
/** @import { GraphNode } from 'playcanvas' */
/** @import { MeshInstance } from 'playcanvas' */
/** @import { ListRow } from './list-view.js' */
/** @import { PropertySection } from './model.js' */
/** @import { SnapshotContent } from './snapshot-view.js' */
/** @import { SnapshotItem } from './treemap-view.js' */

/**
 * Something a mesh was found to be used by.
 *
 * @typedef {object} MeshUser
 * @property {string} role - How it uses the mesh, such as 'render component'.
 * @property {string} label - Its name.
 * @property {GraphNode|Asset|null} target - What to link to, or null when there is nothing to show.
 * @property {MeshInstance|null} instance - The mesh instance drawing the mesh, when there is one.
 * @ignore
 */

/**
 * The meshes found, with what uses each, and how complete the search was.
 *
 * @typedef {object} MeshSurvey
 * @property {Map<Mesh, MeshUser[]>} users - The users of each mesh found.
 * @property {number} instances - How many mesh instances were found drawing them.
 * @property {number} vertexBuffers - How many vertex buffers the device holds.
 * @property {number} unaccounted - How many of those belong to no mesh found and to no instancing
 * data or other known user: the buffers of meshes only the app's own code holds, or buffers made
 * without a mesh.
 * @ignore
 */

// most users a mesh lists in the property view; shared primitives are drawn by many
const MAX_USERS = 100;

/**
 * Finds the meshes of the app. Nothing keeps a list of them, so they are found through what uses
 * them: the mesh instances of the components and layers, see {@link collectMeshInstances}; the
 * immediate renderer's batches of debug lines; and the loaded render and model assets, which hold
 * meshes nothing may be drawing. A mesh only the app's own
 * code holds cannot be found, but it still owns a vertex buffer on the device, so the vertex
 * buffers no found mesh owns are counted to tell how complete the list is.
 *
 * @param {AppBase} app - The app.
 * @returns {MeshSurvey} The meshes and what uses them.
 */
function surveyMeshes(app) {
    /** @type {Map<Mesh, MeshUser[]>} */
    const users = new Map();
    /** @type {Set<object>} */
    const known = new Set();
    const addMesh = (mesh, user) => {
        if (!(mesh instanceof Mesh)) return;
        let list = users.get(mesh);
        if (!list) {
            list = [];
            users.set(mesh, list);
        }
        list.push(user);
    };

    const instances = collectMeshInstances(app);
    for (const { instance, role } of instances) {
        const node = instance.node ?? null;
        addMesh(instance.mesh, { role, label: nodeLabel(node), target: node, instance });
        known.add(/** @type {any} */ (instance).instancingData?.vertexBuffer);
    }

    // debug lines are pushed straight into the visible list each frame rather than added to a
    // layer, so their batches are found through the immediate renderer that owns them
    for (const [layer, batches] of app.scene?.immediate?.batchesMap ?? []) {
        for (const batch of batches.map?.values() ?? []) {
            addMesh(batch.mesh, { role: 'debug lines', label: `Lines on "${layer.name}"`, target: null, instance: null });
        }
    }

    for (const asset of app.assets?.list() ?? []) {
        if (!asset.loaded) continue;
        const label = `Asset "${asset.name}"`;
        if (asset.type === 'render') {
            for (const mesh of asset.resource?.meshes ?? []) addMesh(mesh, { role: 'render asset', label, target: asset, instance: null });
        } else if (asset.type === 'model') {
            for (const instance of asset.resource?.meshInstances ?? []) {
                addMesh(instance?.mesh, { role: 'model asset', label, target: asset, instance: null });
            }
        }
    }

    const device = /** @type {any} */ (app.graphicsDevice);
    for (const mesh of users.keys()) {
        known.add(mesh.vertexBuffer);
        known.add(/** @type {any} */ (mesh.morph)?.vertexBufferIds);
    }
    known.add(device?.quadVertexBuffer);

    let vertexBuffers = 0;
    let unaccounted = 0;
    for (const buffer of device?.buffers ?? []) {
        if (!(buffer instanceof VertexBuffer)) continue;
        vertexBuffers++;
        if (!known.has(buffer)) unaccounted++;
    }

    return { users, instances: instances.length, vertexBuffers, unaccounted };
}

/**
 * @param {Mesh} mesh - A mesh.
 * @returns {number} The bytes of its vertex buffer and index buffers.
 */
function meshBytes(mesh) {
    let bytes = mesh.vertexBuffer?.numBytes ?? 0;
    for (const indexBuffer of mesh.indexBuffer ?? []) bytes += indexBuffer?.numBytes ?? 0;
    return bytes;
}

/**
 * @param {Mesh} mesh - A mesh.
 * @param {MeshUser[]} users - What uses it.
 * @returns {string} A name for it, from its first user, since meshes carry none of their own.
 */
function meshName(mesh, users) {
    return users[0]?.label ?? `Mesh #${mesh.id}`;
}

/**
 * @param {Mesh} mesh - A mesh.
 * @returns {string} Its geometry, in a few words.
 */
function geometryText(mesh) {
    const primitive = mesh.primitive?.[0];
    const drawn = primitive ? `, ${primitive.count} ${primitive.indexed ? 'indices' : 'vertices drawn'}` : '';
    return `${mesh.vertexBuffer?.numVertices ?? 0} verts${drawn}`;
}

/**
 * @param {MeshUser[]} users - What uses a mesh.
 * @returns {number} How many mesh instances draw it.
 */
function instanceCount(users) {
    return users.reduce((count, user) => count + (user.instance ? 1 : 0), 0);
}

/**
 * One row per mesh found, largest first, dimmed when no mesh instance draws it.
 *
 * @param {MeshSurvey} survey - The meshes found.
 * @returns {ListRow[]} The rows.
 */
function meshListRows(survey) {
    const meshes = [...survey.users.keys()].sort((a, b) => meshBytes(b) - meshBytes(a) || a.id - b.id);
    return meshes.map((mesh) => {
        const users = survey.users.get(mesh);
        const name = meshName(mesh, users);
        const instances = instanceCount(users);
        const cells = [{ text: name, cls: 'pci-cell-name' }];
        if (mesh.skin) cells.push({ text: 'skinned', cls: 'pci-cell-tag pci-cell-tag-info' });
        if (mesh.morph) cells.push({ text: 'morph', cls: 'pci-cell-tag pci-cell-tag-info' });
        cells.push({ text: `${geometryText(mesh)} · ${instances} instance${instances === 1 ? '' : 's'}`, cls: 'pci-cell-info' });
        cells.push({ text: formatBytes(meshBytes(mesh)), cls: 'pci-cell-info pci-cell-right', field: 'size' });
        const title = `Mesh #${mesh.id}\n${geometryText(mesh)}, ${formatBytes(meshBytes(mesh))}\n` +
            `${instances ? `drawn by ${instances} mesh instance${instances === 1 ? '' : 's'}` : 'drawn by no mesh instance'}` +
            `${users.length > instances ? `, held by ${users[users.length - 1].label}` : ''}`;
        return {
            key: `mesh${mesh.id}`,
            item: mesh,
            name,
            // a shared primitive is named after its first user, so match on any of them
            matches: filter => users.some(user => user.label.toLowerCase().includes(filter)),
            dim: instances === 0,
            title,
            cells
        };
    });
}

/**
 * @param {string} role - How a mesh was found, such as 'render component' or 'drawn on "World"'.
 * @returns {string} The group a snapshot draws such meshes in.
 */
function roleGroup(role) {
    const layer = /^drawn on (.*)$/.exec(role);
    if (layer) return `Layer ${layer[1]}`;
    return `${role[0].toUpperCase()}${role.slice(1)}${role.endsWith('lines') ? '' : 's'}`;
}

/**
 * What the Meshes tab measures in a snapshot: the vertex and index buffers of every mesh found, a
 * group per asset holding the meshes, and for meshes of no asset, a group per way they were found.
 * A model file loads as a container with a render asset per mesh, so meshes are grouped by the
 * container's file rather than by those.
 *
 * @param {MeshSurvey} survey - The meshes found.
 * @param {AssetRegistry|null} registry - The registry, to find the containers.
 * @returns {SnapshotContent} The meshes measured.
 */
function meshSnapshot(survey, registry) {
    const { parentOf } = containerParts(registry);
    /** @type {SnapshotItem[]} */
    const items = [];
    for (const [mesh, users] of survey.users) {
        const holder = users.find(user => user.role === 'render asset' || user.role === 'model asset');
        const asset = /** @type {Asset|undefined} */ (holder?.target);
        const file = asset ? (parentOf.get(asset) ?? asset) : null;
        const size = meshBytes(mesh);
        const vertices = mesh.vertexBuffer?.numBytes ?? 0;
        const instances = instanceCount(users);
        items.push({
            key: `mesh${mesh.id}`,
            target: new WeakRef(mesh),
            group: [file ? `Asset "${file.name}"` : users[0] ? roleGroup(users[0].role) : 'Other'],
            name: meshName(mesh, users),
            size,
            info: `Mesh #${mesh.id} · ${geometryText(mesh)} · vertices ${formatBytes(vertices)}, indices ${formatBytes(size - vertices)} · ` +
                `${instances} instance${instances === 1 ? '' : 's'}`
        });
    }
    const note = survey.unaccounted ? `${survey.unaccounted} vertex buffer${survey.unaccounted === 1 ? '' : 's'} of no mesh found ${survey.unaccounted === 1 ? 'is' : 'are'} left out; the Memory tab counts them.` : '';
    return { measure: 'Bytes of the vertex and index buffers of each mesh', items, note };
}

/**
 * The line above the list: how many meshes were found, and whether any vertex buffer on the device
 * belongs to none of them.
 *
 * @param {MeshSurvey} survey - The meshes found.
 * @returns {string} The note, or an empty string when every vertex buffer is accounted for.
 */
function meshNote(survey) {
    if (!survey.unaccounted) return '';
    const count = survey.unaccounted;
    return `${count} of the ${survey.vertexBuffers} vertex buffers on the device belong to no mesh found here: ` +
        'meshes only the app\'s own code holds, or buffers made without a mesh. The Memory tab lists them.';
}

/**
 * Everything the property view shows for a mesh: its geometry, down to the elements of its vertex
 * format, and what uses it, with each mesh instance opening in place.
 *
 * @param {Mesh} mesh - The mesh.
 * @param {{ app: AppBase, backlinks?: boolean }} ctx - The app, to find the mesh's users, and
 * whether to find them at all, which a copy has no use for.
 * @returns {PropertySection[]} The sections.
 */
function buildMeshModel(mesh, ctx) {
    const general = makeSection('mesh', `Mesh #${mesh.id}`);
    push(general, 'size', { text: formatBytes(meshBytes(mesh)), cls: 'num' });
    general.rows.push(...meshRows(mesh));
    if (ctx.backlinks === false) return [general];

    const users = surveyMeshes(ctx.app).users.get(mesh) ?? [];
    const usage = makeUsageSection('users', 'Used by');
    const instances = instanceCount(users);
    push(usage, 'users', {
        text: users.length ?
            `${instances} mesh instance${instances === 1 ? '' : 's'}${users.length > instances ? `, ${users.length - instances} other` : ''}` :
            'none found',
        cls: users.length ? 'obj' : 'null',
        items: users.slice(0, MAX_USERS).map((user) => {
            if (user.instance) {
                const instance = user.instance;
                return { label: user.role, ...describeValue(instance), text: user.label, expand: () => meshInstanceRows(instance) };
            }
            return { label: user.role, ...(user.target ? describeValue(user.target) : { text: user.label, cls: 'obj' }) };
        })
    });
    if (users.length > MAX_USERS) {
        usage.rows.push({ key: 'more', label: '', value: { text: `… ${users.length - MAX_USERS} more`, cls: 'null' }, depth: 1 });
    }

    return [general, usage];
}

export { buildMeshModel, meshBytes, meshListRows, meshNote, meshSnapshot, surveyMeshes };
