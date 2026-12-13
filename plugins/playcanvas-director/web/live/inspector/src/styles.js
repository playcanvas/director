/**
 * One muted tone per nesting level, cycling, for the indent guides of the property view, so a
 * nested row can be read back to its parent. Theme tokens, so they follow the theme.
 *
 * @type {string[]}
 */
const INDENT_COLORS = [0, 1, 2, 3].map(i => `var(--pci-indent-${i})`);

/**
 * The same tones brighter, for the brackets of the lists. A bracket is the only thing telling which
 * rows belong together there, so it has to read without indentation to back it up.
 *
 * @type {string[]}
 */
const BRACKET_COLORS = [0, 1, 2, 3].map(i => `var(--pci-bracket-${i})`);

/**
 * The line icons of the toolbar, as the contents of a 24x24 SVG drawn with a 2px round stroke, in
 * the style of the icons of the examples browser.
 *
 * @type {Record<string, string>}
 */
const ICONS = {
    pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
    play: '<path d="M7 4.5v15l12-7.5z"/>',
    step: '<path d="M5 4.5v15l10-7.5z"/><path d="M19 5v14"/>',
    pick: '<path d="M4.04 4.69a.5.5 0 0 1 .65-.65l16 6.5a.5.5 0 0 1-.06.95l-6.13 1.58a2 2 0 0 0-1.43 1.43l-1.58 6.13a.5.5 0 0 1-.95.06z"/>',
    orbit: '<circle cx="12" cy="12" r="3"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><path d="M10.4 21.9a10 10 0 0 0 9.94-15.42"/><path d="M13.5 2.1a10 10 0 0 0-9.84 15.42"/>',
    fly: '<path d="m16 13 5.22 3.48a.5.5 0 0 0 .78-.42V7.87a.5.5 0 0 0-.75-.43L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
    popout: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    dock: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    translate: '<path d="M12 3v18M3 12h18"/><path d="m9 6 3-3 3 3"/><path d="m9 18 3 3 3-3"/><path d="m6 9-3 3 3 3"/><path d="m18 9 3 3-3 3"/>',
    rotate: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 3v4h-4"/>',
    scale: '<rect x="3" y="11" width="10" height="10" rx="1"/><path d="m13 11 8-8"/><path d="M15 3h6v6"/>',
    // recording, as the browser's own profiler shows it: a ring around a dot to record, red while
    // recording, and the sign for none to clear
    record: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4" fill="black" stroke="none"/>',
    clear: '<circle cx="12" cy="12" r="8.5"/><path d="M18 6 6 18"/>'
};

/**
 * A rule per icon, setting the mask the icon buttons draw in their text color.
 *
 * @type {string}
 */
const ICON_RULES = Object.entries(ICONS).map(([name, body]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
    return `    .pci-i-${name} { --pci-icon: url("data:image/svg+xml,${encodeURIComponent(svg)}"); }`;
}).join('\n');

/**
 * The colors of the dark theme, the default: the palette of the examples browser.
 *
 * @type {string}
 */
const DARK = /* css */ `
        --pci-bg: #182022;
        --pci-bar: #13191b;
        --pci-raised: #1f282a;
        --pci-input: #121819;
        --pci-ink: 255, 255, 255;
        --pci-hover: rgba(255, 255, 255, 0.06);
        --pci-pressed: rgba(255, 255, 255, 0.1);
        --pci-border: rgba(255, 255, 255, 0.07);
        --pci-border-strong: rgba(255, 255, 255, 0.12);
        --pci-header-hover: #263133;
        --pci-text-strong: #ffffff;
        --pci-text: #eef2f3;
        --pci-text-body: #dbe2e4;
        --pci-text-secondary: #b9c4c7;
        --pci-text-label: #93a2a6;
        --pci-text-muted: #7f8f93;
        --pci-text-faint: #56656a;
        --pci-accent: #ff6600;
        --pci-accent-text: #ff8a3c;
        --pci-accent-soft: rgba(255, 102, 0, 0.14);
        --pci-accent-strong: rgba(255, 102, 0, 0.24);
        --pci-selected: rgba(255, 102, 0, 0.16);
        --pci-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
        --pci-gap: rgba(0, 0, 0, 0.35);
        --pci-danger: #f14c4c;
        --pci-danger-text: #ff8f8f;
        --pci-record: #ff5a52;
        --pci-note: #ffb4b4;
        --pci-tag: #5a2a2a;
        --pci-link: #9ad7ff;
        --pci-match: #ffd28a;
        --pci-code: #d4d4d4;
        --pci-swatch-border: #55595f;
        --pci-tm-same: #2e3a3c;
        --pci-v-num: #b5cea8;
        --pci-v-bool: #569cd6;
        --pci-v-str: #ce9178;
        --pci-v-obj: #dcdcaa;
        --pci-v-ref: #4fc1ff;
        --pci-indent-0: #3f4a5f;
        --pci-indent-1: #4a4459;
        --pci-indent-2: #3f5450;
        --pci-indent-3: #55503f;
        --pci-bracket-0: #6a7fa8;
        --pci-bracket-1: #8a76a8;
        --pci-bracket-2: #62968a;
        --pci-bracket-3: #a39564;
`;

/**
 * The colors of the light theme, each text color at least 4.5:1 on the backgrounds it sits on.
 *
 * @type {string}
 */
const LIGHT = /* css */ `
        color-scheme: light;
        --pci-bg: #f5f7f8;
        --pci-bar: #e8edef;
        --pci-raised: #ffffff;
        --pci-input: #ffffff;
        --pci-ink: 0, 0, 0;
        --pci-hover: rgba(0, 0, 0, 0.05);
        --pci-pressed: rgba(0, 0, 0, 0.09);
        --pci-border: rgba(0, 0, 0, 0.09);
        --pci-border-strong: rgba(0, 0, 0, 0.15);
        --pci-header-hover: #e1e7e9;
        --pci-text-strong: #000000;
        --pci-text: #0d1416;
        --pci-text-body: #1b2528;
        --pci-text-secondary: #334043;
        --pci-text-label: #47555a;
        --pci-text-muted: #526166;
        --pci-text-faint: #627176;
        --pci-accent: #c24a00;
        --pci-accent-text: #b34400;
        --pci-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
        --pci-gap: rgba(0, 0, 0, 0.06);
        --pci-danger: #c0262d;
        --pci-danger-text: #c0262d;
        --pci-record: #c0262d;
        --pci-note: #a8232a;
        --pci-tag: #f9dcdc;
        --pci-link: #075e9e;
        --pci-match: #8f4f00;
        --pci-code: #1b2528;
        --pci-swatch-border: #9aa3a7;
        --pci-tm-same: #dce3e5;
        --pci-v-num: #0b7046;
        --pci-v-bool: #0b55c4;
        --pci-v-str: #a0321a;
        --pci-v-obj: #735400;
        --pci-v-ref: #075e9e;
        --pci-indent-0: #c3cbdc;
        --pci-indent-1: #d0c8dc;
        --pci-indent-2: #bfd6d0;
        --pci-indent-3: #dcd5bd;
        --pci-bracket-0: #5a6f98;
        --pci-bracket-1: #7a6698;
        --pci-bracket-2: #4a8174;
        --pci-bracket-3: #85773f;
`;

/**
 * Stylesheet for the entity inspector panel. Injected into the panel's shadow root, so nothing
 * here leaks into the page and nothing in the page leaks in. Dark unless the host's `data-theme`
 * says light, or says auto (or nothing) in a window that prefers light; the media query is that
 * of the window the panel is in, so it follows the panel into a popped-out window.
 *
 * @type {string}
 */
const styles = /* css */ `
    :host {
        all: initial;
        display: block;
        /* native controls (selects, checkboxes) in the theme's form */
        color-scheme: dark;

        --pci-font: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        --pci-mono: ui-monospace, Menlo, Consolas, "Liberation Mono", monospace;
${DARK}    }

    :host([data-theme="light"]) {
${LIGHT}    }

    @media (prefers-color-scheme: light) {
        :host(:not([data-theme="dark"])) {
${LIGHT}        }
    }

    ::-webkit-scrollbar {
        width: 10px;
        height: 10px;
    }

    ::-webkit-scrollbar-track,
    ::-webkit-scrollbar-corner {
        background: transparent;
    }

    ::-webkit-scrollbar-thumb {
        border: 3px solid transparent;
        border-radius: 999px;
        background: rgba(var(--pci-ink), 0.14) padding-box;
    }

    ::-webkit-scrollbar-thumb:hover {
        background-color: rgba(var(--pci-ink), 0.26);
    }

    @supports not selector(::-webkit-scrollbar) {
        * {
            scrollbar-width: thin;
            scrollbar-color: rgba(var(--pci-ink), 0.18) transparent;
        }
    }

    * {
        box-sizing: border-box;
    }

    .pci-panel {
        position: fixed;
        top: 0;
        bottom: 0;
        right: 0;
        width: 420px;
        z-index: 100000;
        display: flex;
        flex-direction: column;
        background: var(--pci-bg);
        color: var(--pci-text-body);
        font: 12px/1.45 var(--pci-font);
        border-left: 1px solid var(--pci-border-strong);
        box-shadow: -6px 0 18px rgba(0, 0, 0, 0.35);
        user-select: none;
        -webkit-user-select: none;
    }

    .pci-panel.pci-dock-left {
        right: auto;
        left: 0;
        border-left: none;
        border-right: 1px solid var(--pci-border-strong);
        box-shadow: 6px 0 18px rgba(0, 0, 0, 0.35);
    }

    .pci-panel.pci-popout {
        left: 0;
        right: 0;
        width: auto !important;
        border: none;
        box-shadow: none;
    }

    .pci-edge {
        position: absolute;
        top: 0;
        bottom: 0;
        left: -3px;
        width: 6px;
        cursor: ew-resize;
    }

    .pci-dock-left .pci-edge {
        left: auto;
        right: -3px;
    }

    .pci-popout .pci-edge {
        display: none;
    }

    .pci-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 2px;
        padding: 6px 6px 6px 12px;
        background: var(--pci-bar);
        border-bottom: 1px solid var(--pci-border);
        flex: 0 0 auto;
    }

    .pci-toolbar .pci-title {
        font-size: 13px;
        font-weight: 600;
        color: var(--pci-text);
        margin-right: 10px;
        white-space: nowrap;
    }

    .pci-toolbar .pci-spacer {
        flex: 1 1 auto;
    }

    .pci-toolbar .pci-sep {
        flex: 0 0 1px;
        align-self: stretch;
        margin: 6px 5px;
        background: var(--pci-border-strong);
    }

    .pci-btn {
        font: inherit;
        font-weight: 500;
        color: var(--pci-text-secondary);
        background: rgba(var(--pci-ink), 0.07);
        border: none;
        border-radius: 6px;
        padding: 3px 10px;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 100ms, color 100ms;
    }

    .pci-btn:not(:disabled):hover {
        background: var(--pci-pressed);
        color: var(--pci-text);
    }

    .pci-btn:focus-visible {
        outline: 2px solid var(--pci-accent);
        outline-offset: -2px;
    }

    .pci-btn:disabled {
        opacity: 0.35;
        cursor: default;
    }

    .pci-btn.pci-active,
    .pci-btn.pci-active:not(:disabled):hover {
        background: var(--pci-accent-soft);
        color: var(--pci-accent-text);
    }

    .pci-btn.pci-active:not(:disabled):hover {
        background: var(--pci-accent-strong);
    }

    .pci-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        padding: 0;
        border-radius: 8px;
        background: transparent;
    }

    .pci-icon-btn::before {
        content: "";
        width: 17px;
        height: 17px;
        background-color: currentColor;
        -webkit-mask: var(--pci-icon) center / contain no-repeat;
        mask: var(--pci-icon) center / contain no-repeat;
    }

    .pci-icon-btn.pci-warn,
    .pci-icon-btn.pci-warn:not(:disabled):hover {
        background: rgba(241, 76, 76, 0.16);
        color: var(--pci-danger-text);
    }

${ICON_RULES}

    .pci-body {
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        min-height: 0;
    }

    .pci-hierarchy {
        flex: 0 0 45%;
        display: flex;
        flex-direction: column;
        min-height: 60px;
    }

    .pci-filter {
        flex: 0 0 auto;
        display: flex;
        gap: 6px;
        padding: 8px;
        border-bottom: 1px solid var(--pci-border);
    }

    .pci-filter input {
        flex: 1 1 auto;
        min-width: 0;
        font: inherit;
        color: var(--pci-text);
        background: var(--pci-input);
        border: 1px solid var(--pci-border-strong);
        border-radius: 999px;
        padding: 4px 12px;
        outline: none;
        user-select: text;
        -webkit-user-select: text;
        transition: border-color 100ms, box-shadow 100ms;
    }

    .pci-filter input::placeholder {
        color: var(--pci-text-muted);
    }

    .pci-filter input:focus {
        border-color: var(--pci-accent);
        box-shadow: 0 0 0 3px var(--pci-accent-soft);
    }

    .pci-tabs {
        flex: 0 0 auto;
        display: flex;
        flex-wrap: wrap;
        gap: 2px;
        margin: 8px;
        padding: 3px;
        background: var(--pci-input);
        border: 1px solid var(--pci-border);
        border-radius: 9px;
    }

    .pci-tab {
        font: inherit;
        font-weight: 500;
        color: var(--pci-text-muted);
        background: transparent;
        border: none;
        border-radius: 6px;
        padding: 3px 9px;
        white-space: nowrap;
        cursor: pointer;
        transition: background-color 100ms, color 100ms;
    }

    .pci-tab:hover {
        color: var(--pci-text);
        background: var(--pci-hover);
    }

    .pci-tab.pci-active,
    .pci-tab.pci-active:hover {
        color: var(--pci-text);
        background: var(--pci-pressed);
    }

    .pci-listpanel {
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        min-height: 0;
    }

    .pci-subbar {
        flex: 0 0 auto;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 14px;
        padding: 4px 8px;
        border-bottom: 1px solid var(--pci-border);
        color: var(--pci-text-secondary);
        font-size: 11px;
    }

    .pci-subbar.pci-wrap {
        flex-wrap: wrap;
        row-gap: 4px;
    }

    .pci-tip {
        display: none;
        position: fixed;
        /* above the menu, whose entries have tooltips */
        z-index: 3;
        max-width: 320px;
        padding: 5px 8px;
        background: var(--pci-raised);
        color: var(--pci-text);
        border: 1px solid var(--pci-border-strong);
        border-radius: 6px;
        box-shadow: var(--pci-shadow);
        white-space: pre-line;
        overflow-wrap: anywhere;
        pointer-events: none;
    }

    .pci-menu {
        display: none;
        position: fixed;
        z-index: 2;
        min-width: 200px;
        max-width: 320px;
        padding: 4px 0;
        background: var(--pci-raised);
        color: var(--pci-text);
        border: 1px solid var(--pci-border-strong);
        border-radius: 6px;
        box-shadow: var(--pci-shadow);
    }

    .pci-menu-title {
        padding: 2px 10px 5px;
        margin-bottom: 4px;
        color: var(--pci-text-muted);
        border-bottom: 1px solid var(--pci-border);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .pci-menu-item {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 3px 10px;
        cursor: pointer;
    }

    .pci-menu-item:hover {
        background: var(--pci-selected);
    }

    .pci-menu-label {
        flex: 1 1 auto;
    }

    .pci-menu-buttons {
        display: flex;
        gap: 2px;
    }

    .pci-menu-button {
        font: inherit;
        line-height: 16px;
        min-width: 20px;
        padding: 0 4px;
        color: var(--pci-text-secondary);
        background: rgba(var(--pci-ink), 0.07);
        border: none;
        border-radius: 4px;
        cursor: pointer;
    }

    .pci-menu-button:not(:disabled):hover {
        color: var(--pci-text-strong);
        background: var(--pci-accent-strong);
    }

    .pci-menu-button:disabled {
        opacity: 0.35;
        cursor: default;
    }

    .pci-toast {
        display: none;
        position: absolute;
        z-index: 2;
        left: 50%;
        bottom: 36px;
        transform: translateX(-50%);
        max-width: calc(100% - 24px);
        padding: 5px 10px;
        background: var(--pci-raised);
        color: var(--pci-text);
        border: 1px solid var(--pci-border-strong);
        border-radius: 6px;
        box-shadow: var(--pci-shadow);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        pointer-events: none;
    }

    .pci-check {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        cursor: pointer;
        white-space: nowrap;
    }

    .pci-check input.pci-number {
        width: 54px;
        height: auto;
        font: inherit;
        color: var(--pci-text);
        background: var(--pci-input);
        border: 1px solid var(--pci-border-strong);
        border-radius: 5px;
        padding: 1px 4px;
        outline: none;
        user-select: text;
        -webkit-user-select: text;
    }

    .pci-number:focus {
        border-color: var(--pci-accent);
    }

    .pci-note {
        flex: 0 0 auto;
        padding: 6px 8px;
        border-bottom: 1px solid var(--pci-border);
        color: var(--pci-note);
        font-size: 11px;
    }

    .pci-note.pci-note-info {
        color: var(--pci-text-label);
    }

    .pci-select {
        font: inherit;
        color: var(--pci-text);
        background: var(--pci-input);
        border: 1px solid var(--pci-border-strong);
        border-radius: 5px;
        padding: 2px 6px;
        outline: none;
    }

    .pci-select:focus {
        border-color: var(--pci-accent);
    }

    .pci-check input {
        width: 12px;
        height: 12px;
        margin: 0;
        accent-color: var(--pci-accent);
    }

    .pci-check.pci-strong {
        color: var(--pci-text);
        font-weight: 600;
    }

    .pci-subbar.pci-master {
        gap: 10px;
    }

    .pci-subbar .pci-hint {
        color: var(--pci-text-muted);
    }

    .pci-subbar.pci-options {
        margin-left: 12px;
        border-left: 2px solid var(--pci-border-strong);
    }

    .pci-subbar.pci-inactive {
        opacity: 0.45;
    }

    /* the charts of the Performance tab want more room than a list, until the splitter is dragged */
    .pci-hierarchy.pci-tall {
        flex-basis: 68%;
    }

    .pci-group {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }

    /* an icon button the size of the text buttons beside it, with their backing */
    .pci-icon-btn.pci-small {
        width: 26px;
        height: 22px;
        border-radius: 6px;
        background: rgba(var(--pci-ink), 0.07);
    }

    .pci-icon-btn.pci-small::before {
        width: 14px;
        height: 14px;
    }

    .pci-btn.pci-record.pci-active,
    .pci-btn.pci-record.pci-active:not(:disabled):hover {
        background: rgba(241, 76, 76, 0.18);
        color: var(--pci-record);
    }

    /* shrinks with the part above the splitter, scrolling its charts */
    .pci-perf-charts {
        flex: 1 1 auto;
        position: relative;
        min-height: 60px;
        margin: 6px 8px 0;
        overflow-x: hidden;
        overflow-y: auto;
        cursor: crosshair;
        touch-action: none;
    }

    /* the Performance tab, which places the hover box of its charts */
    .pci-perf {
        position: relative;
    }

    /* the frames in view while zoomed in, under the plot */
    .pci-perf-hscroll {
        flex: 0 0 auto;
        position: relative;
        height: 8px;
        margin: 4px 8px 0;
        background: rgba(var(--pci-ink), 0.05);
        border-radius: 4px;
        cursor: pointer;
        touch-action: none;
    }

    .pci-perf-hscroll-thumb {
        position: absolute;
        top: 0;
        bottom: 0;
        min-width: 12px;
        background: rgba(var(--pci-ink), 0.3);
        border-radius: 4px;
        cursor: grab;
    }

    .pci-perf-hscroll-thumb:hover {
        background: rgba(var(--pci-ink), 0.45);
    }

    .pci-perf-hscroll.pci-inactive,
    .pci-perf-hscroll.pci-inactive .pci-perf-hscroll-thumb {
        cursor: default;
    }

    .pci-perf-hscroll.pci-inactive .pci-perf-hscroll-thumb {
        background: rgba(var(--pci-ink), 0.08);
    }

    .pci-perf-timeline {
        flex: 0 0 auto;
        position: relative;
        margin: 6px 8px;
        border-top: 1px solid var(--pci-border);
    }

    .pci-perf-charts canvas,
    .pci-perf-timeline canvas {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        display: block;
    }

    /* the marks over the charts, redrawn alone as the pointer moves; the charts below take the pointer */
    .pci-perf-charts canvas.pci-perf-overlay {
        pointer-events: none;
    }

    /* what the pointer is over in the charts, beside it */
    .pci-perf-hover {
        display: none;
        position: absolute;
        z-index: 2;
        max-width: 320px;
        padding: 5px 8px;
        background: var(--pci-raised);
        color: var(--pci-text);
        border: 1px solid var(--pci-border-strong);
        border-radius: 6px;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
        font-size: 11px;
        line-height: 1.45;
        pointer-events: none;
    }

    .pci-perf-hover-line {
        display: flex;
        align-items: center;
        white-space: nowrap;
    }

    .pci-perf-hover-line.pci-indent {
        padding-left: 10px;
    }

    .pci-perf-hover-line.pci-strong {
        margin: 0 -4px;
        padding-right: 4px;
        border-radius: 3px;
        background: rgba(var(--pci-ink), 0.1);
        color: var(--pci-text-strong);
        font-weight: 600;
    }

    .pci-perf-hover-line.pci-nested {
        padding-left: 25px;
    }

    .pci-perf-hover-line.pci-muted {
        color: var(--pci-text-label);
    }

    .pci-perf-hover-line.pci-indent.pci-strong {
        padding-left: 14px;
    }

    .pci-perf-hover-line.pci-wrap {
        white-space: normal;
        overflow-wrap: anywhere;
        width: 280px;
    }

    .pci-perf-hover-line.pci-wrap .pci-perf-swatch {
        align-self: flex-start;
        margin-top: 4px;
    }

    .pci-perf-swatch {
        flex: 0 0 auto;
        width: 9px;
        height: 9px;
        margin-right: 6px;
        border-radius: 2px;
    }

    .pci-cell-toggle {
        flex: 0 0 auto;
        width: 12px;
        height: 12px;
        margin: 0;
        accent-color: var(--pci-accent);
        cursor: pointer;
    }

    .pci-cell-toggle:disabled {
        cursor: default;
    }

    .pci-cell-spacer {
        flex: 0 0 12px;
    }

    .pci-list {
        flex: 1 1 auto;
        overflow: auto;
        padding: 4px 0;
    }

    .pci-lrow {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 20px;
        padding-right: 8px;
        white-space: nowrap;
        cursor: pointer;
    }

    .pci-lrow:hover {
        background-color: var(--pci-hover);
    }

    .pci-lrow.pci-selected {
        background-color: var(--pci-selected);
        color: var(--pci-text-strong);
    }

    .pci-lrow.pci-dim .pci-cell-name,
    .pci-lrow.pci-dim .pci-cell-info {
        opacity: 0.45;
    }

    /* the head of a group of rows, which opens and closes it */
    .pci-lrow.pci-lrow-header {
        background-color: var(--pci-raised);
        color: var(--pci-text);
        font-weight: 600;
    }

    .pci-lrow.pci-lrow-header ~ .pci-lrow.pci-lrow-header {
        border-top: 1px solid var(--pci-border);
    }

    .pci-lrow.pci-lrow-header::before {
        content: "▸";
        flex: 0 0 10px;
        color: var(--pci-text-label);
        font-size: 12px;
    }

    .pci-lrow.pci-lrow-header.pci-open::before {
        content: "▾";
    }

    .pci-lrow.pci-lrow-header.pci-leaf::before {
        content: "";
    }

    .pci-lrow.pci-lrow-header:hover {
        background-color: var(--pci-header-hover);
    }

    /* rows that only show figures, and headers with nothing to open */
    .pci-lrow.pci-inert,
    .pci-lrow.pci-lrow-header.pci-leaf {
        cursor: default;
    }

    .pci-lrow.pci-inert:hover {
        background-color: transparent;
    }

    .pci-lrow.pci-lrow-header.pci-leaf:hover {
        background-color: var(--pci-raised);
    }

    /* a count and a size in columns of their own, lining up from row to row */
    .pci-cell-count {
        flex-shrink: 0;
        margin-left: auto;
        min-width: 5ch;
        text-align: right;
        color: var(--pci-text-label);
        font-family: var(--pci-mono);
        font-size: 10.5px;
        font-weight: normal;
    }

    .pci-cell-size {
        flex-shrink: 0;
        min-width: 11ch;
        text-align: right;
        font-family: var(--pci-mono);
        font-size: 10.5px;
    }

    .pci-cell {
        flex: 0 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .pci-cell-index {
        flex: 0 0 22px;
        text-align: right;
        color: var(--pci-text-muted);
        font-family: var(--pci-mono);
        font-size: 10.5px;
    }

    .pci-cell-name {
        flex-shrink: 0;
        /* long generated names (shaders) truncate rather than push the other cells out of view */
        max-width: 60%;
    }

    .pci-cell-info {
        color: var(--pci-text-label);
        font-family: var(--pci-mono);
        font-size: 10.5px;
    }

    .pci-lrow.pci-selected .pci-cell-info {
        color: var(--pci-text-secondary);
    }

    .pci-cell-right {
        margin-left: auto;
        flex-shrink: 0;
    }

    .pci-cell-time {
        flex-shrink: 0;
        margin-left: auto;
        color: var(--pci-v-num);
        font-family: var(--pci-mono);
        font-size: 10.5px;
    }

    .pci-cell-tag {
        flex-shrink: 0;
        font-size: 9.5px;
        line-height: 13px;
        padding: 0 4px;
        border-radius: 4px;
        background: var(--pci-tag);
        color: var(--pci-note);
    }

    .pci-cell-tag-info {
        background: rgba(var(--pci-ink), 0.07);
        color: var(--pci-text-secondary);
    }

    .pci-cell.pci-link {
        text-decoration: underline dotted;
    }

    .pci-cell.pci-link:hover {
        color: var(--pci-link);
    }

    /* the snapshots of a tab, between its list and the properties */
    .pci-snapshots {
        flex: 0 0 auto;
        display: flex;
        flex-direction: column;
        border-top: 1px solid var(--pci-border-strong);
        background: var(--pci-bar);
    }

    .pci-snapshots .pci-subbar {
        gap: 4px 6px;
        border-bottom: none;
    }

    .pci-snaptitle {
        margin-right: auto;
        color: var(--pci-text-label);
        font-weight: 600;
    }

    .pci-snapshots .pci-btn {
        padding: 1px 8px;
    }

    /* four rows, then it scrolls */
    .pci-snapbody {
        flex: 0 0 84px;
        display: flex;
        flex-direction: column;
        min-height: 0;
    }

    .pci-list.pci-snaplist {
        padding: 0 0 4px;
    }

    .pci-snaphint {
        padding: 2px 8px;
        color: var(--pci-text-muted);
        font-size: 11px;
    }

    /* a treemap tab, closed from its cross */
    .pci-tab.pci-tab-closable {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding-right: 4px;
    }

    .pci-tab-close {
        width: 14px;
        height: 14px;
        border-radius: 4px;
        font-size: 12px;
        line-height: 13px;
        text-align: center;
        color: var(--pci-text-muted);
    }

    .pci-tab-close:hover {
        background: var(--pci-pressed);
        color: var(--pci-text);
    }

    /* a treemap has the whole height, the properties put away while it shows */
    .pci-body.pci-full .pci-hierarchy {
        flex: 1 1 auto !important;
    }

    .pci-body.pci-full .pci-splitter,
    .pci-body.pci-full .pci-properties {
        display: none;
    }

    .pci-treemap .pci-subbar {
        flex-wrap: nowrap;
        gap: 4px 10px;
    }

    .pci-treemap .pci-group .pci-btn {
        padding: 1px 7px;
    }

    .pci-tm-summary {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .pci-tm-scale {
        min-width: 36px;
        text-align: center;
        font-variant-numeric: tabular-nums;
    }

    .pci-tm-crumbs {
        flex: 0 0 auto;
        padding: 4px 8px;
        color: var(--pci-text-secondary);
        font-size: 11px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .pci-tm-crumb {
        font: inherit;
        color: var(--pci-text);
        background: none;
        border: none;
        padding: 0;
        text-decoration: underline;
        cursor: pointer;
    }

    .pci-tm-dim {
        color: var(--pci-text-muted);
    }

    .pci-tm-view {
        flex: 1 1 auto;
        min-height: 0;
        margin: 0 8px;
        border-radius: 6px;
        outline: none;
    }

    .pci-tm-view.pci-tm-pan {
        cursor: grab;
    }

    .pci-tm-view.pci-tm-panning,
    .pci-tm-view.pci-tm-panning .pci-tm-head {
        cursor: grabbing;
        user-select: none;
    }

    .pci-tm-box {
        position: relative;
        overflow: hidden;
    }

    .pci-tm-group {
        position: absolute;
        border: 1px solid var(--pci-border-strong);
        border-radius: 4px;
        overflow: hidden;
    }

    .pci-tm-head {
        position: absolute;
        left: 0;
        right: 0;
        top: 0;
        height: 16px;
        padding: 0 5px;
        background: var(--pci-raised);
        color: var(--pci-text-secondary);
        font-size: 10.5px;
        line-height: 16px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        cursor: zoom-in;
    }

    .pci-tm-head:hover {
        color: var(--pci-text);
        text-decoration: underline;
    }

    .pci-tm-leaf {
        position: absolute;
        overflow: hidden;
        border: 1px solid var(--pci-bg);
        border-radius: 3px;
        padding: 1px 4px;
        color: #ffffff;
        font-size: 10.5px;
        line-height: 1.25;
    }

    .pci-tm-leaf:hover {
        outline: 2px solid var(--pci-text);
        outline-offset: -2px;
    }

    /* a box that shows what it measured in the tab listing it */
    .pci-tm-leaf.pci-tm-link {
        cursor: pointer;
    }

    .pci-tm-leaf span {
        position: relative;
        display: block;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .pci-tm-size {
        opacity: 0.85;
        font-family: var(--pci-mono);
    }

    /* comparing: a neutral box, with the bytes added or removed marked */
    .pci-tm-leaf.pci-tm-cmp,
    .pci-tm-legend i.pci-tm-same {
        background: var(--pci-tm-same);
        color: var(--pci-text);
    }

    .pci-tm-part {
        position: absolute;
    }

    .pci-tm-added {
        background: #a83a3a;
    }

    /* stripes as well as colour, so removed does not rely on telling red from green */
    .pci-tm-removed {
        background: repeating-linear-gradient(45deg, #1f7a1f, #1f7a1f 4px, #145214 4px, #145214 8px);
    }

    .pci-tm-legend {
        flex: 0 0 auto;
        display: flex;
        flex-wrap: wrap;
        gap: 2px 12px;
        padding: 5px 8px 6px;
        color: var(--pci-text-label);
        font-size: 10.5px;
    }

    .pci-tm-legend i {
        display: inline-block;
        width: 10px;
        height: 10px;
        margin-right: 4px;
        border-radius: 2px;
        vertical-align: -1px;
    }

    .pci-tm-tip {
        position: fixed;
        z-index: 3;
        max-width: 360px;
        padding: 5px 8px;
        background: var(--pci-raised);
        color: var(--pci-text);
        border: 1px solid var(--pci-border-strong);
        border-radius: 6px;
        box-shadow: var(--pci-shadow);
        overflow-wrap: anywhere;
        pointer-events: none;
    }

    .pci-tree {
        flex: 1 1 auto;
        overflow: auto;
        padding: 4px 0;
    }

    .pci-row {
        display: flex;
        align-items: center;
        gap: 4px;
        height: 20px;
        padding-right: 8px;
        white-space: nowrap;
        cursor: pointer;
    }

    .pci-row:hover {
        background: var(--pci-hover);
    }

    .pci-row.pci-selected {
        background: var(--pci-selected);
        color: var(--pci-text-strong);
    }

    .pci-row.pci-disabled .pci-name {
        opacity: 0.45;
    }

    .pci-row.pci-graphnode .pci-name {
        font-style: italic;
        color: var(--pci-text-secondary);
    }

    .pci-row.pci-match .pci-name {
        color: var(--pci-match);
    }

    .pci-arrow {
        flex: 0 0 12px;
        width: 12px;
        text-align: center;
        color: var(--pci-text-muted);
        font-size: 11px;
    }

    .pci-toggle {
        flex: 0 0 auto;
        width: 12px;
        height: 12px;
        margin: 0 3px 0 0;
        accent-color: var(--pci-accent);
        cursor: pointer;
    }

    .pci-name {
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .pci-badges {
        display: inline-flex;
        gap: 3px;
        margin-left: 4px;
    }

    .pci-badge {
        font-size: 9.5px;
        line-height: 13px;
        padding: 0 4px;
        border-radius: 4px;
        background: rgba(var(--pci-ink), 0.07);
        color: var(--pci-text-secondary);
    }

    .pci-selected .pci-badge {
        background: var(--pci-accent-strong);
        color: var(--pci-text);
    }

    .pci-count {
        margin-left: auto;
        min-width: 4ch;
        text-align: right;
        color: var(--pci-text-muted);
        font-size: 10.5px;
        font-variant-numeric: tabular-nums;
    }

    /* the whole subtree, in its own column after the children, dimmer */
    .pci-count.pci-count-total {
        margin-left: 6px;
        min-width: 6ch;
        color: var(--pci-text-faint);
    }

    /* above anything of the part over it that overflows, so it can always be dragged back */
    .pci-splitter {
        position: relative;
        z-index: 2;
        flex: 0 0 5px;
        background: var(--pci-raised);
        border-top: 1px solid var(--pci-border-strong);
        border-bottom: 1px solid var(--pci-border-strong);
        cursor: ns-resize;
    }

    .pci-properties {
        flex: 1 1 auto;
        overflow: auto;
        padding-bottom: 8px;
        font-family: var(--pci-mono);
        font-size: 11px;
    }

    .pci-empty {
        padding: 12px 10px;
        color: var(--pci-text-muted);
        font-family: var(--pci-font);
        font-size: 12px;
    }

    .pci-section-title {
        position: sticky;
        top: 0;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
        margin-top: 4px;
        background: var(--pci-raised);
        color: var(--pci-text);
        font-family: var(--pci-font);
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        z-index: 1;
    }

    .pci-section-title::before {
        content: "▾";
        color: var(--pci-text-muted);
        font-size: 10px;
    }

    .pci-collapsed .pci-section-title::before {
        content: "▸";
    }

    .pci-collapsed .pci-rows {
        display: none;
    }

    .pci-prop {
        display: flex;
        gap: 8px;
        padding: 1px 8px;
        line-height: 17px;
    }

    .pci-prop:hover {
        background-color: var(--pci-hover);
    }

    /* an entry of an expanded collection, and everything it opens, reads as one block */
    .pci-prop.pci-group {
        border-top: 1px solid var(--pci-border-strong);
        margin-top: 2px;
        padding-top: 2px;
    }

    /* the last row a collection's final entry opened, closing the block */
    .pci-prop.pci-group-end {
        border-bottom: 1px solid var(--pci-border-strong);
        margin-bottom: 2px;
        padding-bottom: 2px;
    }


    .pci-label {
        flex: 0 0 38%;
        color: var(--pci-text-label);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .pci-indent .pci-label {
        flex-basis: calc(38% - 14px);
    }

    .pci-value {
        flex: 1 1 auto;
        min-width: 0;
        color: var(--pci-text-body);
        white-space: pre-wrap;
        word-break: break-word;
        user-select: text;
        -webkit-user-select: text;
    }

    .pci-v-num  { color: var(--pci-v-num); }
    .pci-v-bool { color: var(--pci-v-bool); }
    .pci-v-str  { color: var(--pci-v-str); }
    .pci-v-null { color: var(--pci-text-muted); }
    .pci-v-obj  { color: var(--pci-v-obj); }
    .pci-v-ref  { color: var(--pci-v-ref); }
    .pci-v-err  { color: var(--pci-danger); }

    /* an editable value reads as a text field, and its editor opens in the same place at the same size */
    .pci-prop.pci-editable .pci-value {
        box-sizing: border-box;
        margin: -1px 0;
        padding: 0 4px;
        cursor: text;
        background: var(--pci-input);
        border: 1px solid var(--pci-border-strong);
        border-radius: 3px;
    }

    .pci-prop.pci-editable .pci-value:hover {
        border-color: var(--pci-text-muted);
    }

    .pci-prop.pci-editing .pci-value {
        margin: 0;
        padding: 0;
        background: none;
        border: none;
    }

    .pci-edit {
        box-sizing: border-box;
        width: 100%;
        margin: -1px 0;
        padding: 0 4px;
        font: inherit;
        color: var(--pci-text);
        background: var(--pci-input);
        border: 1px solid var(--pci-accent);
        border-radius: 3px;
        outline: none;
    }

    .pci-edit.pci-invalid {
        border-color: var(--pci-danger);
    }

    .pci-link {
        cursor: pointer;
        text-decoration: underline dotted;
    }

    .pci-link:hover {
        color: var(--pci-link);
    }

    .pci-expandable .pci-value, .pci-prop.pci-selectable {
        cursor: pointer;
    }

    .pci-selectable .pci-caret:hover {
        color: var(--pci-text-strong);
    }

    .pci-prop.pci-active {
        background-color: var(--pci-selected);
    }

    .pci-prop.pci-active .pci-value {
        color: var(--pci-text-strong);
    }

    .pci-expandable .pci-value:hover {
        color: var(--pci-text-strong);
    }

    .pci-actions {
        display: inline-flex;
        gap: 4px;
        flex: 0 0 auto;
    }

    .pci-action:disabled {
        opacity: 0.35;
        cursor: default;
    }

    .pci-copy, .pci-action {
        flex: 0 0 auto;
        font: inherit;
        font-size: 10px;
        line-height: 14px;
        padding: 0 6px;
        color: var(--pci-text-secondary);
        background: rgba(var(--pci-ink), 0.07);
        border: none;
        border-radius: 4px;
        cursor: pointer;
    }

    .pci-copy:hover, .pci-action:not(:disabled):hover {
        color: var(--pci-text-strong);
        background: var(--pci-selected);
    }

    .pci-code {
        margin: 2px 8px 6px 8px;
        /* the left margin is set per row, to line the block up with the row that opened it */
        padding: 6px 0;
        max-height: 360px;
        overflow: auto;
        background: var(--pci-input);
        border: 1px solid var(--pci-border);
        border-radius: 6px;
        font-family: var(--pci-mono);
        font-size: 10.5px;
        line-height: 15px;
        color: var(--pci-code);
        tab-size: 4;
        counter-reset: line;
        user-select: text;
        -webkit-user-select: text;
    }

    .pci-code-line {
        display: block;
        white-space: pre;
        padding-right: 8px;
        counter-increment: line;
    }

    .pci-code-line::before {
        content: counter(line);
        display: inline-block;
        width: 3.5em;
        margin-right: 10px;
        padding-right: 6px;
        text-align: right;
        color: var(--pci-text-faint);
        border-right: 1px solid var(--pci-border);
        user-select: none;
        -webkit-user-select: none;
    }

    .pci-swatch {
        display: inline-block;
        width: 10px;
        height: 10px;
        margin-right: 5px;
        vertical-align: -1px;
        border: 1px solid var(--pci-swatch-border);
        border-radius: 2px;
    }

    .pci-status {
        flex: 0 0 auto;
        display: flex;
        gap: 10px;
        padding: 4px 8px;
        background: var(--pci-raised);
        border-top: 1px solid var(--pci-border-strong);
        color: var(--pci-text-muted);
        font-size: 11px;
        white-space: nowrap;
        overflow: hidden;
    }

    .pci-status .pci-paused {
        color: var(--pci-accent);
        font-weight: 600;
    }

    .pci-status .pci-path {
        flex: 1 1 auto;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: right;
    }

    .pci-status .pci-mcp {
        flex: 0 0 auto;
        padding: 0 6px;
        border: 1px solid var(--pci-border-strong);
        border-radius: 3px;
        background: none;
        color: var(--pci-text-muted);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
    }

    .pci-status .pci-mcp:hover {
        color: var(--pci-text);
    }

    .pci-status .pci-mcp.pci-active {
        border-color: var(--pci-accent);
        background: var(--pci-accent);
        color: var(--pci-bg);
    }
`;

export { BRACKET_COLORS, INDENT_COLORS, styles };
