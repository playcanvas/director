// what the scene tools say, worded once for the two places that show it: the hud of a stage in a tab of its own and
// the viewer shell's strip. the shell is served this same file, and words what a frame reports from it, so a page that
// posts as the frame picks among these and writes none of them

const MAC = /mac|iphone|ipad/i.test(
    globalThis.navigator?.userAgentData?.platform ?? globalThis.navigator?.platform ?? ''
);

/** Unity's keys, which a Mac keyboard has: ⌘P plays and pauses, ⌥⌘P steps (Ctrl off a Mac) */
export const KEYS = MAC ? { play: '⌘P', step: '⌥⌘P' } : { play: 'Ctrl+P', step: 'Ctrl+Alt+P' };

// an entity's path is the app's text: this much of one is shown, this many to a status, and a count is at most this
export const PATH_MAX = 120;
export const PATHS_MAX = 3;
export const COUNT_MAX = 9999;

// characters that show as nothing or change the direction of text, and the double quotes that would close the pair
// such text is shown in
const UNSEEN_RE = /[\p{Cc}\p{Cf}]/gu;
const QUOTE_RE = /["“”„‟«»＂〝〞]/g;

/** text of the app's or the page's, to show as data: on one line, with nothing unseen in it, cut short */
export const tidy = (v, max = PATH_MAX) =>
    typeof v === 'string'
        ? v.replace(/\s+/g, ' ').replace(UNSEEN_RE, '').replace(QUOTE_RE, "'").trim().slice(0, max)
        : '';

const CAMERA_HELP =
    "Paused: drag to orbit, middle or Shift-drag to pan, wheel to zoom, right-drag and W A S D Q E to fly, F to focus, V to view from the selected camera, [ and ] to select the previous or next entity, P to select the parent of the selection, click a camera's or light's icon to select it";

// Discard after an Apply: the viewer withdraws the Apply's thread, which tells a watching agent to undo it; a stage in
// a tab of its own has no route to that thread
export const DISCARD_SENT = {
    viewer: 'If you already pressed Apply, the agent is told to undo it.',
    alone: 'An Apply already sent is not withdrawn from this tab: discard in the Director viewer to withdraw it too.'
};
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const CONSOLE = "the reason is in the app's console";

/**
 * each tool's name and tooltip by its id, from its state: whether it is `pressed`, how many `edits` there are,
 * whether some are `flagged` as not simply applied, and whether the stage is `alone` in a tab of its own
 */
export const TOOLS = {
    play: (s) =>
        s.pressed
            ? [
                  `Pause (${KEYS.play})`,
                  `Playing: ${KEYS.play} or a click pauses it, to look around, select and edit\n${CAMERA_HELP}`
              ]
            : [`Play (${KEYS.play})`, `Play (${KEYS.play}): run the app again; it hears your input`],
    step: () => [`Step one frame (${KEYS.step})`, `Step (${KEYS.step}): run the app for one frame`],
    focus: () => ['Focus (F)', 'Focus (F): frame the selection, or the whole scene, and orbit it'],
    view: () => [
        'View from camera (V)',
        'View from camera (V): put the editor camera where the selected camera is, looking the way it looks'
    ],
    translate: () => ['Move (1)', 'Move (1): drag an arrow or plane of the gizmo'],
    rotate: () => ['Rotate (2)', 'Rotate (2): drag a ring of the gizmo'],
    scale: () => ['Scale (3)', 'Scale (3): drag a handle of the gizmo'],
    space: (s) =>
        s.pressed
            ? ['Local axes (X)', "Local axes (X): the gizmo follows the entity's own axes"]
            : ['World axes (X)', 'World axes (X): the gizmo follows the world axes'],
    snap: () => [
        'Snap to 0.1 m and 15° (or hold Shift)',
        'Snap: move in 0.1 m, turn in 15° and scale in 0.1 steps (or hold Shift while dragging)'
    ],
    grid: () => ['Grid (G)', 'Grid (G): the ground plane in 10 m, 1 m and 0.1 m lines, red along X and blue along Z'],
    ui: () => ['UI (U)', "UI (U): the app's html over the scene, such as its hud, hidden while paused unless on"],
    undo: () => ['Undo (Ctrl/⌘ Z)', 'Undo (Ctrl/⌘ Z)'],
    redo: () => ['Redo (Shift Ctrl/⌘ Z)', 'Redo (Ctrl/⌘ Shift Z)'],
    discard: (s) => [
        'Discard the edits',
        `${
            s.edits
                ? `Discard: put the ${some(s.edits, 'edited entity', 'edited entities')} back where the app placed ${s.edits > 1 ? 'them' : 'it'} (Ctrl/⌘ Z brings ${s.edits > 1 ? 'them' : 'it'} back).`
                : 'Discard: put edited entities back where the app placed them.'
        } ${s.alone ? DISCARD_SENT.alone : DISCARD_SENT.viewer}`
    ],
    send: (s) =>
        s.edits
            ? [
                  `Apply: send ${some(s.edits, 'edit')} to the agent`,
                  `Apply: send the ${some(s.edits, 'edit')} to the agent, to write into the app's source${s.flagged ? '\nSome are not simply applied: the status says which, and why' : ''}`
              ]
            : ['Apply: no edits to send', 'Apply: send the edits to the agent, to write into the source']
};

/** why a tool is off, by code */
export const REASONS = {
    'pause-first': `Pause first (${KEYS.play})`,
    'no-db': "This stage has no database, so edits can't be kept",
    'nothing-undo': 'Nothing to undo',
    'nothing-redo': 'Nothing to redo',
    'select-camera': 'Select a camera first',
    'move-only': 'Only Move here: a parent of the selection is scaled unevenly',
    'no-edits': 'No edits yet: move something while paused',
    'viewer-only': 'Open this stage in the Director viewer to apply'
};

/**
 * the status line by code, from a count `n`, with `{}` where its entity paths go. the four at the end are an edit that
 * is not simply applied, listed beside the edit count with `n` more of them than it names; `by` is whether the viewer
 * heard that it was the agent
 */
export const STATUS = {
    saving: () => 'Saving…',
    saved: () => 'Saved',
    retrying: () => 'Not saved yet: retrying',
    'not-saved': () => `Not saved: ${CONSOLE}`,
    discarded: (n) => `Discarded ${some(n, 'edit')}`,
    'not-discarded': () => `Not discarded: ${CONSOLE}`,
    'select-first': () => 'Select an entity first',
    selected: () => 'Selected {}',
    'no-pick': () => `Can't pick {}: its shader doesn't compile for picking, and ${CONSOLE}`,
    'in-source': (n) => (n > 1 ? `Now in the source: ${n} edits` : 'Now in the source: {}'),
    cleared: (n, by) =>
        n > 1
            ? `${n} edits cleared ${by ? 'by the agent' : 'elsewhere'}`
            : `Edit cleared ${by ? 'by the agent' : 'elsewhere'}: {}`,
    'shared-path': (n) =>
        `Can't move {}: ${n} entities share that path, so an edit can't be kept for this one. Give it a unique name in the app's source to move it.`,
    'no-camera': () => 'Nothing to pause on: the app has no camera yet',
    'inspector-load': () => `The inspector did not load: ${CONSOLE}`,
    'inspector-open': () => `The inspector did not open: ${CONSOLE}`,
    'inspector-pop': () => 'The browser blocked the window: allow pop-ups for this page to pop the inspector out',
    'stats-open': () => `MiniStats did not open: ${CONSOLE}`,
    differs: (n) => `Not where the edit found it: {}${n ? ` +${n}` : ''}`,
    shared: (n) => `Path shared by several entities: {}${n ? ` +${n}` : ''}`,
    missing: (n) => `Not in the scene: {}${n ? ` +${n}` : ''}`,
    driven: (n) => `Moved by the app: {}${n ? ` +${n}` : ''}`
};

/**
 * a status ({ code, n, paths }) in its words: strings, with a { path } for each entity path among them, which is the
 * app's text and for whoever shows it to mark as such
 */
export const worded = ({ code, n = 0, paths = [], by }) => {
    const [a, b] = STATUS[code](n, by).split('{}');
    return b === undefined
        ? [a]
        : [a, ...paths.slice(0, PATHS_MAX).flatMap((path, i) => (i ? [', ', { path }] : [{ path }])), b];
};
