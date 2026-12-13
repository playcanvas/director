import { Script } from 'playcanvas';

import { Inspector } from './inspector.js';

/**
 * Hosts an {@link Inspector} on an entity, so the debug panel can be added to a project from the
 * Editor like any other script. Attach it to a dedicated entity at the root; the panel appears
 * when the script initializes and goes away with it.
 *
 * ```javascript
 * import { EntityInspector } from '@playcanvas/inspector';
 *
 * const entity = new Entity('inspector');
 * entity.addComponent('script');
 * entity.script.create(EntityInspector, {
 *     properties: { dock: 'left', visible: false }
 * });
 * app.root.addChild(entity);
 * ```
 *
 * The hosting entity and its ancestors get no enabled checkbox in the hierarchy, so the panel
 * cannot switch itself off. Everything else is the {@link Inspector} API, reachable through
 * {@link EntityInspector#inspector}.
 */
class EntityInspector extends Script {
    static scriptName = 'entityInspector';

    /**
     * Whether the panel is shown. Toggled by {@link toggleKey}.
     *
     * @attribute
     * @type {boolean}
     */
    visible = true;

    /**
     * The side of the viewport the panel docks to.
     *
     * @attribute
     * @type {'left'|'right'}
     */
    dock = 'right';

    /**
     * The width of the docked panel in CSS pixels.
     *
     * @attribute
     * @type {number}
     * @range [240, 1600]
     */
    width = 420;

    /**
     * A gap left above the panel in CSS pixels, to keep it clear of other overlays.
     *
     * @attribute
     * @type {number}
     * @range [0, 400]
     */
    top = 0;

    /**
     * The color theme of the panel: 'auto' follows the `prefers-color-scheme` of the window the
     * panel is in.
     *
     * @attribute
     * @type {'auto'|'light'|'dark'}
     */
    theme = 'auto';

    /**
     * The `KeyboardEvent.code` or `key` that shows and hides the panel. Empty disables the key.
     *
     * @attribute
     * @type {string}
     */
    toggleKey = 'Backquote';

    /**
     * The key that pauses and resumes the app. Empty disables the key.
     *
     * @attribute
     * @type {string}
     */
    pauseKey = 'F9';

    /**
     * The key that advances one frame while paused. Empty disables the key.
     *
     * @attribute
     * @type {string}
     */
    stepKey = 'F10';

    /**
     * Whether to start recording frames for the Performance tab as soon as the panel is created,
     * capturing the first frames of the scene.
     *
     * @attribute
     * @type {boolean}
     */
    record = false;

    /**
     * @type {Inspector|null}
     * @private
     */
    _inspector = null;

    /**
     * The inspector this script hosts, or null before the script initializes.
     *
     * @type {Inspector|null}
     */
    get inspector() {
        return this._inspector;
    }

    initialize() {
        this._inspector = new Inspector(this.app, {
            visible: this.visible,
            dock: this.dock,
            width: this.width,
            top: this.top,
            theme: this.theme,
            toggleKey: this.toggleKey,
            pauseKey: this.pauseKey,
            stepKey: this.stepKey,
            record: this.record,
            lockedNode: this.entity
        });

        // disabling the script hides the panel; enabling it restores whatever the user left
        this.on('disable', () => {
            if (this._inspector) {
                this.visible = this._inspector.visible;
                this._inspector.visible = false;
            }
        });
        this.on('enable', () => {
            if (this._inspector) this._inspector.visible = this.visible;
        });
        this.on('destroy', () => {
            this._inspector?.destroy();
            this._inspector = null;
        });
    }
}

export { EntityInspector };
