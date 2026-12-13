import { formatBytes } from './model.js';
import { setTip } from './tooltip.js';

/**
 * One thing a snapshot measured, such as a buffer or an asset's file.
 *
 * @typedef {object} SnapshotItem
 * @property {string} key - Who the item is, unique within the snapshot and kept from one snapshot
 * of a tab to the next, such as the id of a buffer, so that a comparison pairs it with itself.
 * @property {string[]} group - The groups the item is drawn in, outermost first.
 * @property {string} name - Its name.
 * @property {number} size - Its size, in bytes.
 * @property {string} [info] - A line about it, shown while it is hovered.
 * @property {WeakRef<object>} [target] - What it measured, to show in the tab that lists it.
 * Held weakly, so a snapshot keeps nothing of the app alive.
 * @ignore
 */

/**
 * How a treemap's boxes link to the tabs listing what they measured.
 *
 * @typedef {object} TreemapLinks
 * @property {(target: object) => string|null} label - The name of the tab listing an object, or
 * null when none does.
 * @property {(target: object) => boolean} open - Shows an object in the tab listing it, and says
 * whether it was found there.
 * @ignore
 */

/**
 * A snapshot as the treemap draws it.
 *
 * @typedef {object} TreemapSnapshot
 * @property {number} number - Its number among the snapshots of its tab.
 * @property {number} time - When it was captured, in milliseconds since the epoch.
 * @property {number} total - The sum of the sizes of its items.
 * @property {SnapshotItem[]} items - What it measured.
 * @property {string} note - What it leaves out, or an empty string.
 * @ignore
 */

/**
 * What a treemap tab shows: one snapshot, or two compared.
 *
 * @typedef {object} TreemapData
 * @property {string} tab - The name of the tab the snapshots were captured on, such as 'Memory'.
 * @property {string} measure - What the sizes are, in a few words.
 * @property {TreemapSnapshot} to - The snapshot shown, or the later of the two compared.
 * @property {TreemapSnapshot|null} from - The earlier of the two compared, or null.
 * @ignore
 */

/**
 * A box of the treemap: a group, or an item.
 *
 * @typedef {object} TreemapNode
 * @property {boolean} leaf - Whether it is an item.
 * @property {string} name - Its name, as drawn.
 * @property {string} id - Who it is in the tree, for opening a group.
 * @property {SnapshotItem|null} item - The item, for an item.
 * @property {Map<string, TreemapNode>} folders - The groups inside a group, while it is built.
 * @property {TreemapNode[]} leaves - The items directly inside a group, while it is built.
 * @property {TreemapNode[]} kids - What a group holds, largest first.
 * @property {number} value - Its bytes in the snapshot shown.
 * @property {number} was - Its bytes in the snapshot compared against, or 0.
 * @property {number} size - The bytes its box stands for.
 * @property {TreemapNode|null} parent - The group it is drawn in.
 * @property {string} color - Its fill, the colour of the group at the top it is in.
 * @ignore
 */

/**
 * @typedef {object} TreemapRect
 * @property {TreemapNode} item - The box.
 * @property {number} x - Its left.
 * @property {number} y - Its top.
 * @property {number} w - Its width.
 * @property {number} h - Its height.
 * @ignore
 */

// joins the names of the groups into an id no name can contain
const SEP = '\u001f';

// the height of a group's name, and the gap inside a group's frame
const HEAD = 16;
const PAD = 2;

/** The magnifications the treemap steps through. */
const SCALES = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8];

/**
 * A fill per group at the top, largest first: the report colours of the metrics pages, which read
 * on the panel's dark background.
 *
 * @type {string[]}
 */
const PALETTE = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#2f9e2f', '#9085e9'];

// the fill of the groups past the palette
const OTHERS = '#5d6a6e';

/**
 * @param {string} tag - The tag name.
 * @param {string} className - The class names.
 * @param {string} [text] - The text content.
 * @returns {HTMLElement} The element.
 */
function el(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

/**
 * @param {number} bytes - A change in bytes.
 * @returns {string} The change, signed.
 */
function formatChange(bytes) {
    return `${bytes > 0 ? '+' : bytes < 0 ? '−' : '±'}${formatBytes(Math.abs(bytes))}`;
}

/**
 * @param {number} time - Milliseconds since the epoch.
 * @returns {string} The time of day.
 */
function clock(time) {
    return new Date(time).toLocaleTimeString();
}

/**
 * @param {number} n - A count.
 * @returns {string} The count of items.
 */
function items(n) {
    return `${n} item${n === 1 ? '' : 's'}`;
}

/**
 * Builds the groups and items of a snapshot, or of two compared, into a tree sized for drawing.
 * Compared, a box holds the item as it is in either snapshot, so it takes the larger size, or
 * sized by change, the size of the change; an item that did not change then has no box. A group
 * holding a single group is drawn as one, and a group holding a single item as the item.
 *
 * @param {TreemapData} data - The snapshots.
 * @param {boolean} byChange - Whether boxes are sized by how much they changed.
 * @returns {TreemapNode} The root of the tree.
 * @ignore
 */
function buildTree(data, byChange) {
    const { from, to } = data;
    /** @type {(name: string, id: string, item?: SnapshotItem|null) => TreemapNode} */
    const node = (name, id, item = null) => ({
        leaf: !!item, name, id, item, folders: new Map(), leaves: [], kids: [], value: 0, was: 0, size: 0, parent: null, color: OTHERS
    });
    const root = node('', '');
    const add = (item, value, was) => {
        const size = !from ? value : byChange ? Math.abs(value - was) : Math.max(value, was);
        if (!(size > 0)) return;
        let group = root;
        const grow = (n) => {
            n.value += value;
            n.was += was;
            n.size += size;
        };
        grow(group);
        for (const name of item.group) {
            let next = group.folders.get(name);
            if (!next) {
                next = node(name, `${group.id}${SEP}${name}`);
                group.folders.set(name, next);
            }
            group = next;
            grow(group);
        }
        const leaf = node(item.name, `${group.id}${SEP}${SEP}${item.key}`, item);
        grow(leaf);
        group.leaves.push(leaf);
    };
    const before = from ? new Map(from.items.map(item => [item.key, item])) : null;
    const after = new Set(to.items.map(item => item.key));
    for (const item of to.items) add(item, item.size, before?.get(item.key)?.size ?? 0);
    for (const item of from?.items ?? []) {
        if (!after.has(item.key)) add(item, 0, item.size);
    }

    /** @type {(group: TreemapNode) => TreemapNode} */
    const tidy = (group) => {
        let kids = [...[...group.folders.values()].map(tidy), ...group.leaves];
        if (group !== root) {
            while (kids.length === 1 && !kids[0].leaf) {
                group.name = `${group.name} / ${kids[0].name}`;
                group.id = kids[0].id;
                kids = kids[0].kids;
            }
            if (kids.length === 1) {
                // the group's name, unless the item's own already starts with it
                if (!kids[0].name.startsWith(group.name)) kids[0].name = `${group.name} › ${kids[0].name}`;
                return kids[0];
            }
        }
        for (const kid of kids) kid.parent = group;
        group.kids = kids.sort((a, b) => b.size - a.size);
        return group;
    };
    tidy(root);

    /** @type {(n: TreemapNode, color: string) => void} */
    const paint = (n, color) => {
        n.color = color;
        n.kids.forEach(kid => paint(kid, color));
    };
    root.kids.forEach((kid, i) => paint(kid, PALETTE[i] ?? OTHERS));
    return root;
}

/**
 * @param {TreemapNode} node - A group to search from.
 * @param {string} id - The id of a group.
 * @returns {TreemapNode|null} The group, or null when the tree has none by that id.
 */
function findNode(node, id) {
    if (node.id === id) return node;
    for (const kid of node.kids) {
        const found = kid.leaf ? null : findNode(kid, id);
        if (found) return found;
    }
    return null;
}

/**
 * Squarified layout: packs boxes, largest first, into rows that stay as square as possible.
 *
 * @param {TreemapNode[]} nodes - The boxes, largest first.
 * @param {number} x - The left of the area.
 * @param {number} y - The top of the area.
 * @param {number} w - The width of the area.
 * @param {number} h - The height of the area.
 * @returns {TreemapRect[]} Where each box goes.
 */
function squarify(nodes, x, y, w, h) {
    /** @type {TreemapRect[]} */
    const out = [];
    let rest = nodes.filter(n => n.size > 0);
    let remaining = rest.reduce((sum, n) => sum + n.size, 0);
    const worst = (row, sum, short, area) => {
        const thick = sum * area / short;
        let bad = 0;
        for (const n of row) {
            const len = n.size * area / thick;
            bad = Math.max(bad, thick / len, len / thick);
        }
        return bad;
    };
    while (rest.length && w > 0 && h > 0) {
        const short = Math.min(w, h);
        const area = w * h / remaining;
        const row = [rest[0]];
        let sum = rest[0].size;
        let best = worst(row, sum, short, area);
        while (row.length < rest.length) {
            const next = rest[row.length];
            const bad = worst([...row, next], sum + next.size, short, area);
            if (bad > best) break;
            row.push(next);
            sum += next.size;
            best = bad;
        }
        const thick = sum * area / short;
        let offset = 0;
        for (const n of row) {
            const len = n.size * area / thick;
            out.push(w >= h ? { item: n, x, y: y + offset, w: thick, h: len } : { item: n, x: x + offset, y, w: len, h: thick });
            offset += len;
        }
        if (w >= h) {
            x += thick;
            w -= thick;
        } else {
            y += thick;
            h -= thick;
        }
        remaining -= sum;
        rest = rest.slice(row.length);
    }
    return out;
}

/**
 * @param {TreemapNode} node - A box.
 * @returns {string} Its groups and name, as the trail reads.
 */
function pathOf(node) {
    const names = [];
    for (let n = node; n?.parent; n = n.parent) names.unshift(n.name);
    return names.join(' › ');
}

/**
 * The contents of a treemap tab: a snapshot of a tab, or two compared, drawn as a box per item
 * sized by its bytes, nested in boxes for its groups. Clicking a group's name opens it.
 *
 * Compared, every box takes the larger of the item's two sizes, and the share of it that changed
 * is marked, red for bytes added and striped green for bytes removed. An item in only one of the
 * snapshots is marked whole. Sized by change instead, a box is as large as its change, and items
 * that did not change are left out.
 *
 * Ctrl + wheel or a pinch magnifies at the pointer, drawing the treemap larger than the tab to
 * give more boxes room for their names, and dragging moves around it.
 *
 * @ignore
 */
class TreemapView {
    /**
     * The tab's panel.
     *
     * @type {HTMLElement}
     */
    el;

    /**
     * @type {TreemapData}
     * @private
     */
    _data;

    /**
     * How boxes link to the tabs listing what they measured, or null for no links.
     *
     * @type {TreemapLinks|null}
     * @private
     */
    _links;

    /**
     * Whether boxes are sized by how much they changed, when comparing.
     *
     * @type {boolean}
     * @private
     */
    _byChange = false;

    /**
     * The id of the group open, or an empty string for everything.
     *
     * @type {string}
     * @private
     */
    _zoom = '';

    /**
     * The magnification, one of {@link SCALES}.
     *
     * @type {number}
     * @private
     */
    _scale = 1;

    /**
     * The tree last drawn.
     *
     * @type {TreemapNode|null}
     * @private
     */
    _root = null;

    /**
     * The size of the view last drawn at, so a refresh redraws only when it changed.
     *
     * @type {string}
     * @private
     */
    _drawnSize = '';

    /**
     * A drag moving around the magnified treemap.
     *
     * @type {{ x: number, y: number, left: number, top: number, moved: boolean }|null}
     * @private
     */
    _drag = null;

    /**
     * The wheel's movement not yet turned into a step of magnification.
     *
     * @type {number}
     * @private
     */
    _wheel = 0;

    /** @type {HTMLElement} @private */
    _crumbs;

    /** @type {HTMLElement} @private */
    _view;

    /** @type {HTMLElement} @private */
    _box;

    /** @type {HTMLElement} @private */
    _legend;

    /** @type {HTMLElement} @private */
    _tip;

    /** @type {HTMLElement} @private */
    _scaleText;

    /** @type {HTMLButtonElement} @private */
    _scaleDown;

    /** @type {HTMLButtonElement} @private */
    _scaleUp;

    /**
     * @param {TreemapData} data - What to draw.
     * @param {TreemapLinks|null} [links] - How boxes link to the tabs listing what they measured.
     */
    constructor(data, links = null) {
        this._data = data;
        this._links = links;
        const { from, to } = data;

        this.el = el('div', 'pci-listpanel pci-treemap');
        const bar = el('div', 'pci-subbar');
        const summary = el('span', 'pci-tm-summary', this.summary);
        setTip(summary, [`${data.measure}.`, ...new Set([from?.note, to.note].filter(Boolean))].join('\n'));
        bar.appendChild(summary);
        if (from) {
            const label = el('label', 'pci-check', 'Size by change');
            const toggle = /** @type {HTMLInputElement} */ (document.createElement('input'));
            toggle.type = 'checkbox';
            label.prepend(toggle);
            setTip(label, 'Size each box by how much it changed, rather than by the larger of its two sizes, and leave out what did not change');
            toggle.addEventListener('change', () => {
                this._byChange = toggle.checked;
                this.render();
            });
            bar.appendChild(label);
        }
        const scale = el('span', 'pci-group');
        setTip(scale, 'Magnify the treemap, to give more boxes room for their names. Ctrl + wheel or a pinch magnifies at the pointer,\n' +
            'dragging moves around, and + and − magnify and 0 fits while the treemap has focus');
        const button = (text, run) => {
            const b = /** @type {HTMLButtonElement} */ (el('button', 'pci-btn', text));
            b.addEventListener('click', run);
            scale.appendChild(b);
            return b;
        };
        this._scaleDown = button('−', () => this._magnify(-1));
        this._scaleText = el('span', 'pci-tm-scale', '100%');
        scale.appendChild(this._scaleText);
        this._scaleUp = button('+', () => this._magnify(1));
        button('Fit', () => this._magnify(-SCALES.length));
        bar.appendChild(scale);

        this._crumbs = el('div', 'pci-tm-crumbs');
        this._view = el('div', 'pci-tm-view');
        // focusable, for the keys
        this._view.tabIndex = 0;
        this._box = el('div', 'pci-tm-box');
        this._view.appendChild(this._box);
        this._legend = el('div', 'pci-tm-legend');
        this._tip = el('div', 'pci-tm-tip');
        this._tip.style.display = 'none';
        this.el.append(bar, this._crumbs, this._view, this._legend, this._tip);

        this._view.addEventListener('wheel', this._onWheel, { passive: false });
        this._view.addEventListener('pointerdown', this._onPointerDown);
        this._view.addEventListener('pointermove', this._onPointerMove);
        this._view.addEventListener('pointerup', this._onPointerUp);
        this._view.addEventListener('pointercancel', this._onPointerUp);
        this._view.addEventListener('keydown', this._onKeyDown);
        this._view.addEventListener('pointerleave', () => {
            this._tip.style.display = 'none';
        });
    }

    /**
     * The name of the tab, such as 'Memory #2' or 'Memory #1→#2'.
     *
     * @type {string}
     */
    get title() {
        const { tab, from, to } = this._data;
        return from ? `${tab} #${from.number}→#${to.number}` : `${tab} #${to.number}`;
    }

    /**
     * When the snapshots were captured and what they add up to.
     *
     * @type {string}
     */
    get summary() {
        const { from, to } = this._data;
        if (!from) return `Captured at ${clock(to.time)} · ${formatBytes(to.total)} in ${items(to.items.length)}`;
        const before = new Map(from.items.map(item => [item.key, item.size]));
        const after = new Set(to.items.map(item => item.key));
        const added = to.items.filter(item => !before.has(item.key)).length;
        const removed = from.items.filter(item => !after.has(item.key)).length;
        const changed = to.items.filter(item => before.has(item.key) && before.get(item.key) !== item.size).length;
        return `#${from.number} at ${clock(from.time)} → #${to.number} at ${clock(to.time)} · ` +
            `${formatBytes(from.total)} → ${formatBytes(to.total)}, ${formatChange(to.total - from.total)} · ` +
            `${items(added)} added, ${removed} removed, ${changed} changed`;
    }

    /**
     * The tree last drawn, for tests.
     *
     * @type {TreemapNode|null}
     */
    get tree() {
        return this._root;
    }

    /**
     * Opens a group.
     *
     * @param {string} id - The group's id, or an empty string for everything.
     */
    zoomTo(id) {
        this._zoom = id;
        this.render();
    }

    /**
     * Draws again when the tab changed size since it was drawn, as when the panel was resized.
     * Called on the panel's refreshes, rather than on every frame.
     */
    fit() {
        if (`${this._view.clientWidth}×${this._view.clientHeight}` !== this._drawnSize) this.render();
    }

    /**
     * Draws the treemap from the top of the group open, with its trail and legend.
     */
    render() {
        const { from } = this._data;
        const root = buildTree(this._data, this._byChange);
        this._root = root;
        const top = (this._zoom && findNode(root, this._zoom)) || root;

        // the trail of open groups
        const crumbs = this._crumbs;
        crumbs.textContent = '';
        const trail = [];
        for (let n = top; n; n = n.parent) trail.unshift(n);
        trail.forEach((n, i) => {
            if (i) crumbs.append(' / ');
            const label = n === root ? 'everything' : n.name;
            if (n === top) {
                crumbs.appendChild(el('strong', '', label));
            } else {
                const b = el('button', 'pci-tm-crumb', label);
                b.addEventListener('click', () => this.zoomTo(n.id));
                crumbs.appendChild(b);
            }
        });
        // sized by change, the boxes hold only what changed, so their sums are no totals
        const figures = !from ? formatBytes(top.value) : this._byChange ? `${formatChange(top.value - top.was)} in what changed` :
            `${formatBytes(top.was)} → ${formatBytes(top.value)}, ${formatChange(top.value - top.was)}`;
        crumbs.appendChild(el('span', 'pci-tm-dim', ` · ${figures}`));

        const legend = this._legend;
        legend.textContent = '';
        const key = (cls, color, text) => {
            const entry = el('span', '');
            const swatch = el('i', cls);
            if (color) swatch.style.background = color;
            entry.append(swatch, text);
            legend.appendChild(entry);
        };
        if (from) {
            key('pci-tm-added', '', `added since #${from.number}`);
            key('pci-tm-removed', '', `removed since #${from.number}`);
            if (!this._byChange) key('pci-tm-same', '', 'in both');
        } else {
            root.kids.slice(0, PALETTE.length).forEach(kid => key('', kid.color, kid.name));
            if (root.kids.length > PALETTE.length) key('', OTHERS, 'others');
        }

        // laid out last, once the trail and the legend have taken their room
        this._fitBox();
        this._drawnSize = `${this._view.clientWidth}×${this._view.clientHeight}`;
        const box = this._box;
        box.textContent = '';
        this._tip.style.display = 'none';
        if (!top.kids.length) {
            box.appendChild(el('div', 'pci-empty', from && this._byChange ? 'Nothing changed in size.' : 'Nothing was measured.'));
        }
        // the top level has no frame of its own
        for (const rect of squarify(top.kids, 0, 0, box.clientWidth, box.clientHeight)) {
            this._place(rect.item, box, rect, top);
        }
    }

    /**
     * Draws a box, and inside a group, the boxes it holds.
     *
     * @param {TreemapNode} node - The box.
     * @param {HTMLElement} parent - The element it goes in.
     * @param {{ x: number, y: number, w: number, h: number }} rect - Where it goes in it.
     * @param {TreemapNode} top - The group open, for the share of it a box is.
     * @private
     */
    _place(node, parent, rect, top) {
        const { x, y, w, h } = rect;
        if (w < 3 || h < 3) return;
        const from = this._data.from;
        const box = el('div', '');
        box.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
        parent.appendChild(box);

        if (node.leaf) {
            const diff = node.value - node.was;
            if (from && this._byChange) {
                // the whole box is the change
                box.className = `pci-tm-leaf ${diff > 0 ? 'pci-tm-added' : 'pci-tm-removed'}`;
            } else if (from) {
                // the changed share of the box, as a band across its longer side
                box.className = 'pci-tm-leaf pci-tm-cmp';
                const share = Math.abs(diff) / node.size;
                if (share > 0) {
                    const part = el('div', `pci-tm-part ${diff > 0 ? 'pci-tm-added' : 'pci-tm-removed'}`);
                    part.style.cssText = w >= h ?
                        `top:0;bottom:0;right:0;width:${Math.max(2, share * w)}px` :
                        `left:0;right:0;bottom:0;height:${Math.max(2, share * h)}px`;
                    box.appendChild(part);
                }
            } else {
                box.className = 'pci-tm-leaf';
                box.style.background = node.color;
            }
            if (w > 50 && h > 15) {
                box.appendChild(el('span', '', node.name));
                if (h > 28) box.appendChild(el('span', 'pci-tm-size', !from ? formatBytes(node.value) : diff === 0 ? 'no change' : formatChange(diff)));
            }
            const where = this._linkOf(node);
            if (where) {
                // a click shows what the box measured in the tab listing it
                box.classList.add('pci-tm-link');
                box.addEventListener('click', (e) => {
                    const target = node.item?.target?.deref();
                    if (!target || !this._links?.open(target)) this._showTip(e, node, top, `${where} no longer lists it: it went after the snapshot`);
                });
            }
            box.addEventListener('mousemove', e => this._showTip(e, node, top));
            return;
        }

        box.className = 'pci-tm-group';
        box.style.borderColor = `${node.color}99`;
        // a group shows its name when there is room for it
        const head = w > 60 && h > HEAD * 2 ? HEAD : 0;
        if (head) {
            const title = el('div', 'pci-tm-head', `${node.name} · ${!from ? formatBytes(node.value) : formatChange(node.value - node.was)}`);
            setTip(title, `Open ${pathOf(node)}`);
            title.addEventListener('click', () => this.zoomTo(node.id));
            box.appendChild(title);
        }
        for (const inner of squarify(node.kids, PAD, head + PAD, w - 2 - PAD * 2, h - 2 - head - PAD * 2)) {
            this._place(inner.item, box, inner, top);
        }
    }

    /**
     * @param {TreemapNode} node - An item's box.
     * @returns {string|null} The name of the tab listing what it measured, as it was when the
     * snapshot was taken, or null when no tab lists it.
     * @private
     */
    _linkOf(node) {
        const target = node.item?.target?.deref();
        return target && this._links ? this._links.label(target) : null;
    }

    /**
     * Shows what the box under the pointer holds, by the pointer.
     *
     * @param {MouseEvent} e - The pointer's move.
     * @param {TreemapNode} node - The box.
     * @param {TreemapNode} top - The group open.
     * @param {string} [note] - A line to end on instead of where a click goes.
     * @private
     */
    _showTip(e, node, top, note) {
        if (this._drag?.moved) return;
        const diff = node.value - node.was;
        let line = `${formatBytes(node.value)} · ${(100 * node.value / (top.value || 1)).toFixed(1)}% of what is shown`;
        if (this._data.from) {
            line = node.was === 0 ? `added: ${formatBytes(node.value)}` :
                node.value === 0 ? `removed, was ${formatBytes(node.was)}` :
                    `${formatBytes(node.was)} → ${formatBytes(node.value)} · ${diff === 0 ? 'no change' : formatChange(diff)}`;
        }
        const tip = this._tip;
        tip.textContent = '';
        tip.append(el('strong', '', pathOf(node)), el('div', '', line));
        if (node.item?.info) tip.appendChild(el('div', 'pci-tm-dim', node.item.info));
        const where = note ? null : this._linkOf(node);
        if (note || where) tip.appendChild(el('div', 'pci-tm-dim', note ?? `Click to show it in ${where}`));
        tip.style.display = 'block';
        const view = this.el.ownerDocument.defaultView ?? window;
        tip.style.left = `${Math.max(4, Math.min(e.clientX + 14, view.innerWidth - tip.offsetWidth - 4))}px`;
        tip.style.top = `${e.clientY + 16 + tip.offsetHeight > view.innerHeight - 4 ? Math.max(4, e.clientY - tip.offsetHeight - 8) : e.clientY + 16}px`;
    }

    /**
     * Sizes the treemap for the magnification, to the room the tab has.
     *
     * @private
     */
    _fitBox() {
        // unmagnified, the treemap fits, and rounding must not bring up scroll bars
        this._view.style.overflow = this._scale > 1 ? 'auto' : 'hidden';
        this._box.style.width = `${Math.floor(this._view.clientWidth * this._scale)}px`;
        this._box.style.height = `${Math.floor(this._view.clientHeight * this._scale)}px`;
        this._view.classList.toggle('pci-tm-pan', this._scale > 1);
        this._scaleText.textContent = `${Math.round(this._scale * 100)}%`;
        this._scaleDown.disabled = this._scale === SCALES[0];
        this._scaleUp.disabled = this._scale === SCALES[SCALES.length - 1];
    }

    /**
     * Steps the magnification, keeping one point of the treemap where it is: the pointer when
     * magnifying with the wheel, otherwise the middle.
     *
     * @param {number} step - Steps to take, up or down.
     * @param {number} [anchorX] - The point to keep, from the left of the tab.
     * @param {number} [anchorY] - The point to keep, from the top of the tab.
     * @private
     */
    _magnify(step, anchorX, anchorY) {
        const index = Math.max(0, Math.min(SCALES.length - 1, SCALES.indexOf(this._scale) + step));
        if (SCALES[index] === this._scale) return;
        const view = this._view;
        const box = this._box;
        const ax = anchorX ?? view.clientWidth / 2;
        const ay = anchorY ?? view.clientHeight / 2;
        const fx = box.offsetWidth ? (view.scrollLeft + ax) / box.offsetWidth : 0;
        const fy = box.offsetHeight ? (view.scrollTop + ay) / box.offsetHeight : 0;
        this._scale = SCALES[index];
        this.render();
        view.scrollLeft = fx * box.offsetWidth - ax;
        view.scrollTop = fy * box.offsetHeight - ay;
    }

    /**
     * Ctrl + wheel magnifies towards the pointer, as in maps and design tools; a trackpad pinch
     * arrives the same way. A plain wheel scrolls, and Shift + wheel scrolls sideways, as usual.
     *
     * @param {WheelEvent} e - The event.
     * @private
     */
    _onWheel = (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        // a pinch sends many small movements; a wheel notch sends one large one
        this._wheel += e.deltaY;
        if (Math.abs(this._wheel) >= 40) {
            const rect = this._view.getBoundingClientRect();
            this._magnify(this._wheel < 0 ? 1 : -1, e.clientX - rect.left, e.clientY - rect.top);
            this._wheel = 0;
        }
    };

    /**
     * @param {PointerEvent} e - The event.
     * @private
     */
    _onPointerDown = (e) => {
        if (e.button !== 0 || this._scale === 1) return;
        this._drag = { x: e.clientX, y: e.clientY, left: this._view.scrollLeft, top: this._view.scrollTop, moved: false };
    };

    /**
     * Dragging moves around a magnified treemap.
     *
     * @param {PointerEvent} e - The event.
     * @private
     */
    _onPointerMove = (e) => {
        const drag = this._drag;
        if (!drag) return;
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) > 4) {
            drag.moved = true;
            this._view.setPointerCapture?.(e.pointerId);
            this._view.classList.add('pci-tm-panning');
            this._tip.style.display = 'none';
        }
        if (drag.moved) {
            this._view.scrollLeft = drag.left - dx;
            this._view.scrollTop = drag.top - dy;
        }
    };

    /**
     * @param {PointerEvent} e - The event.
     * @private
     */
    _onPointerUp = (e) => {
        if (this._drag?.moved) {
            this._view.releasePointerCapture?.(e.pointerId);
            // the click that ends a drag must not open the group under the pointer
            this._view.addEventListener('click', event => event.stopPropagation(), { capture: true, once: true });
            setTimeout(() => this._view.classList.remove('pci-tm-panning'));
        }
        this._drag = null;
    };

    /**
     * + and - magnify, 0 fits and Backspace goes back up a group, while the treemap has focus.
     *
     * @param {KeyboardEvent} e - The event.
     * @private
     */
    _onKeyDown = (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === '+' || e.key === '=') {
            this._magnify(1);
        } else if (e.key === '-') {
            this._magnify(-1);
        } else if (e.key === '0') {
            this._magnify(-SCALES.length);
        } else if (e.key === 'Backspace' && this._zoom && this._root) {
            const open = findNode(this._root, this._zoom);
            this.zoomTo(open?.parent?.parent ? open.parent.id : '');
        } else {
            return;
        }
        e.preventDefault();
    };
}

export { TreemapView };
