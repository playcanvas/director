import { ListView } from './list-view.js';
import { formatBytes } from './model.js';
import { setTip } from './tooltip.js';

/** @import { SnapshotItem, TreemapData } from './treemap-view.js' */

/**
 * What a tab measures when a snapshot of it is captured.
 *
 * @typedef {object} SnapshotContent
 * @property {string} measure - What the sizes are, in a few words, such as 'GPU memory'.
 * @property {SnapshotItem[]} items - What was measured.
 * @property {string} [note] - What the items leave out, such as assets of unknown size.
 * @ignore
 */

/**
 * A snapshot of a tab: what it measured at one moment, kept to be drawn as a treemap later.
 *
 * @typedef {object} Snapshot
 * @property {number} number - Its number among the snapshots of its tab, from 1. Never reused.
 * @property {number} time - When it was captured, in milliseconds since the epoch.
 * @property {string} measure - What the sizes are.
 * @property {SnapshotItem[]} items - What was measured.
 * @property {string} note - What the items leave out, or an empty string.
 * @property {number} total - The sum of the sizes of the items.
 * @ignore
 */

/**
 * The snapshots of one tab. The inspector keeps them, so they survive the panel being built
 * again when it docks back from its own window.
 *
 * @typedef {object} SnapshotList
 * @property {Snapshot[]} snapshots - The snapshots, oldest first.
 * @property {Set<number>} ticked - The numbers of the snapshots ticked.
 * @property {number} next - The number the next snapshot takes.
 * @ignore
 */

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
 * @returns {SnapshotList} A list with no snapshots yet.
 * @ignore
 */
function createSnapshotList() {
    return { snapshots: [], ticked: new Set(), next: 1 };
}

/**
 * The snapshots section of a tab: a bar to capture, compare and delete snapshots, over the list of
 * them. Each opens as a treemap in a tab of its own; ticking two and comparing opens one treemap
 * marking what changed between them. A snapshot is taken only when asked, rather than on every
 * refresh, so it holds still to be read and compared.
 *
 * @ignore
 */
class SnapshotPanel {
    /**
     * The section, placed under the tab's own list.
     *
     * @type {HTMLElement}
     */
    el;

    /**
     * The snapshots, kept by the inspector.
     *
     * @type {SnapshotList}
     * @private
     */
    _state;

    /**
     * The name of the tab, such as 'Memory'.
     *
     * @type {string}
     * @private
     */
    _title;

    /**
     * Measures the tab now.
     *
     * @type {() => SnapshotContent}
     * @private
     */
    _measure;

    /**
     * Shows a treemap, in a tab of its own.
     *
     * @type {(data: TreemapData) => void}
     * @private
     */
    _show;

    /**
     * @type {ListView}
     * @private
     */
    _list;

    /**
     * @type {Record<'capture'|'compare'|'delete'|'deleteAll', HTMLButtonElement>}
     * @private
     */
    _buttons;

    /**
     * Says what the section is for, while it has no snapshots.
     *
     * @type {HTMLElement}
     * @private
     */
    _hint;

    /**
     * @param {SnapshotList} state - The tab's snapshots.
     * @param {string} title - The name of the tab.
     * @param {() => SnapshotContent} measure - Measures the tab now.
     * @param {(data: TreemapData) => void} show - Shows a treemap, in a tab of its own.
     */
    constructor(state, title, measure, show) {
        this._state = state;
        this._title = title;
        this._measure = measure;
        this._show = show;

        this.el = el('div', 'pci-snapshots');
        const bar = el('div', 'pci-subbar pci-snapbar');
        const heading = el('span', 'pci-snaptitle', 'Snapshots');
        setTip(heading, `Snapshots of what the ${title} tab measures, each opening as a treemap in a tab of its own.\n` +
            'Tick two to compare them');
        const button = (text, tip, run) => {
            const b = /** @type {HTMLButtonElement} */ (el('button', 'pci-btn', text));
            setTip(b, tip);
            b.addEventListener('click', run);
            bar.appendChild(b);
            return b;
        };
        bar.appendChild(heading);
        this._buttons = {
            capture: button('Capture', `Capture what the ${title} tab measures now, to explore as a treemap or compare with another snapshot`, () => this.capture()),
            compare: button('Compare', '', () => this.compare()),
            delete: button('Delete', 'Delete the ticked snapshots. Their treemap tabs stay open until closed', () => this.delete([...this._state.ticked])),
            deleteAll: button('Delete all', `Delete every snapshot of the ${title} tab`, () => this.delete(this._state.snapshots.map(s => s.number)))
        };

        // the list keeps one height, so the buttons above stay put as snapshots are added
        const body = el('div', 'pci-snapbody');
        this._hint = el('div', 'pci-snaphint', `Capture what the ${title} tab measures, to explore it as a treemap. Tick two snapshots to compare them.`);
        const listEl = el('div', 'pci-list pci-snaplist');
        this._list = new ListView(listEl, () => {}, target => this.open(/** @type {Snapshot} */ (target)));
        this._list.onToggle = (snapshot, checked) => {
            if (checked) this._state.ticked.add(snapshot.number);
            else this._state.ticked.delete(snapshot.number);
            this.refresh();
        };
        body.append(this._hint, listEl);
        this.el.append(bar, body);
        this.refresh();
    }

    /**
     * Captures a snapshot of the tab and adds it to the list.
     *
     * @returns {Snapshot} The snapshot.
     */
    capture() {
        const content = this._measure();
        /** @type {Snapshot} */
        const snapshot = {
            number: this._state.next++,
            time: Date.now(),
            measure: content.measure,
            items: content.items,
            note: content.note ?? '',
            total: content.items.reduce((sum, item) => sum + item.size, 0)
        };
        this._state.snapshots.push(snapshot);
        this.refresh();
        return snapshot;
    }

    /**
     * Opens the two ticked snapshots as one treemap, the earlier compared against the later.
     */
    compare() {
        const ticked = this._state.snapshots.filter(s => this._state.ticked.has(s.number));
        if (ticked.length === 2) this.open(ticked[1], ticked[0]);
    }

    /**
     * Opens a snapshot as a treemap in a tab of its own, or two compared.
     *
     * @param {Snapshot} snapshot - The snapshot, or the later of the two compared.
     * @param {Snapshot} [before] - The earlier snapshot to compare it against.
     */
    open(snapshot, before) {
        this._show({ tab: this._title, measure: snapshot.measure, to: snapshot, from: before ?? null });
    }

    /**
     * Deletes snapshots.
     *
     * @param {number[]} numbers - The numbers of the snapshots.
     */
    delete(numbers) {
        const gone = new Set(numbers);
        const state = this._state;
        state.snapshots = state.snapshots.filter(s => !gone.has(s.number));
        for (const number of gone) state.ticked.delete(number);
        this.refresh();
    }

    /**
     * Brings the list and the buttons up to date with the snapshots.
     */
    refresh() {
        const { snapshots, ticked } = this._state;
        this._list.setRows(snapshots.map((snapshot, i) => {
            const before = snapshots[i - 1];
            const change = before ? snapshot.total - before.total : 0;
            const time = new Date(snapshot.time).toLocaleTimeString();
            const count = `${snapshot.items.length} item${snapshot.items.length === 1 ? '' : 's'}`;
            return {
                key: `snapshot${snapshot.number}`,
                item: snapshot,
                name: `#${snapshot.number}`,
                inert: true,
                title: `Snapshot #${snapshot.number}, captured at ${time}\n${count}, ${formatBytes(snapshot.total)}${snapshot.note ? `\n${snapshot.note}` : ''}`,
                cells: [
                    { text: '', toggle: true, checked: ticked.has(snapshot.number) },
                    { text: `#${snapshot.number} · ${time}`, cls: 'pci-cell-name', target: snapshot, title: 'Open this snapshot as a treemap, in a tab of its own' },
                    { text: count, cls: 'pci-cell-info' },
                    {
                        text: before ? `${change > 0 ? '+' : change < 0 ? '−' : '±'}${formatBytes(Math.abs(change))}` : '',
                        cls: 'pci-cell-info pci-cell-right',
                        title: before ? `The change since #${before.number}` : ''
                    },
                    { text: formatBytes(snapshot.total), cls: 'pci-cell-size', field: 'size' }
                ]
            };
        }));
        this._list.container.style.display = snapshots.length ? '' : 'none';
        this._hint.style.display = snapshots.length ? 'none' : '';
        this._buttons.compare.disabled = ticked.size !== 2;
        this._buttons.delete.disabled = ticked.size === 0;
        this._buttons.deleteAll.disabled = snapshots.length === 0;
        setTip(this._buttons.compare, ticked.size === 2 ? 'Open the two ticked snapshots as one treemap, marking what was added and removed between them' :
            'Tick two snapshots to compare them in one treemap, marking what was added and removed between them');
    }
}

export { SnapshotPanel, createSnapshotList };
