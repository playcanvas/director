# PlayCanvas Director plugin

The `playcanvas-director` plugin is an editor for working on PlayCanvas apps with your coding agent: Director attaches to
an app's own running dev server and shows it in a viewer on this machine, where you play and pause it, point at what
you mean and edit it together. It is modelled on Claude Code's built-in Artifact tools and runs entirely locally: the
same input schemas under `Director` names, with claude.ai replaced by a daemon on `127.0.0.1`. Nothing leaves the
machine except what the app itself loads and the CDN scripts and Google Fonts a published page loads.

## What's in here

```
.mcp.json                      "director" MCP server: Director, DirectorComments, DirectorData, DirectorCheck
hooks/hooks.json               UserPromptSubmit: surfaces comments you sent to the agent; starts Codex's watcher
monitors/monitors.json         director-comments*: wakes an idle session when you send comments to the agent
commands/director.md           /director opens the gallery
scripts/watch-comments.ts      the comment watcher the monitor (and Codex's hook) runs
scripts/run.mjs                starts the MCP server, the hook and the watcher, once Node is new enough for them
server/mcp.ts                  stdio MCP server (zero dependencies)
server/daemon.ts               local viewer + API; started on first tool call, keeps running
server/live.ts                 a live stage: the dev server proxy (http and websockets), reload on change, the bridge
server/preview.ts              DirectorCheck preview and scene: headless Chrome over CDP
web/                           viewer shell, gallery, and the in-page runtime (window.agent)
web/live/                      injected into a live app: the hook, the attach module, the engine bridge, the scene tools
web/live/inspector/            @playcanvas/inspector, vendored while it is pre-1.0
skills/director-design         the design pass and the process: create-playcanvas, dev server, attach, fold edits
skills/director-capabilities   the local window.agent contract: db, user, assets, stage
~/.playcanvas-director/        all state: stages, versions, comments, db, assets, diagnostics
```

## Install

In Claude Code 2.1.275 or later:

```bash
/plugin install playcanvas-director --marketplace playcanvas/director
```

The [repository README](../../README.md#install) covers the Claude Code CLI and Codex.

The plugin needs Node 22.18 or newer, which runs its TypeScript sources as they are. On an older Node the MCP server,
the prompt hook and the comment watcher each stop with one line naming the version needed.

## Using it

### Open a stage

Ask for a scene ("build a 3D scene of my desk", "block out a riverside plaza with a fountain and benches"), or point
the agent at an app you have. The agent loads `director-design`, scaffolds a project with `create-playcanvas` in your
working directory when there is none, starts its dev server in a background shell (or uses the one you run), and
attaches Director to it with `Director`, passing the server's page as `url` and the project as `root`. The first attach
opens it in your browser:

- Gallery: <http://localhost:47318/stages> (`http://localhost:47318/` redirects there, and `/director` opens it)
- Stage: `http://localhost:47318/stage/<uuid>`; each stage runs on its own origin `http://<uuid>.localhost:47318`,
  where a live app is proxied at the root, so absolute paths and client-side routing work unchanged, and browser
  storage is per stage.

An empty gallery says what to ask your agent for, and a live app's card is marked **APP**.

If the Director server stops, the gallery and every open stage say so in a strip under the header, and comment mode,
Apply, Discard and sending are off until it is back; what you had typed stays. The agent's next Director tool call
starts it again, and the page reconnects and rereads its threads on its own.

### The dev server

Director never starts, restarts or stops the dev server. While it isn't answering, the viewer shows one message in
place of the app and attaches when it comes up; an attached server that goes away shows as unreachable, over the app
until it reloads. The project's own hot reload works through the proxy (websockets included); a server with none
(static files, a plain Express server) gets a reload of the view when a file under the project changes.

Any app on engine 2.24 or newer is found through the engine's devtools hook, whatever its stack; an app whose engine is
bundled into its own code adds one line, which the viewer shows. A page that creates no PlayCanvas app within a few
seconds shows a notice saying so, since it has no scene tools; the notice goes when an app appears, or when dismissed.
The viewer words these notices itself; any other text a page sends it is shown cut short, on one line, in quotes it
cannot close and marked **This page says**, never as Director's own.

The same holds for the tools strip. The app's frame tells the viewer only which tools are on, off or hidden and why by
a code, how many edits there are, and a status by a code; every label, tooltip and status in the strip is the viewer's
own wording of that. Entity paths are the app's text: they show in monospace on a tinted ground, quoted inside a
sentence (**Selected “/Level/Crate”**), on one line, with invisible and direction-changing characters removed, at most
120 characters each and three to a status. Why a save, a Discard, the Inspector or MiniStats failed is in the app's
console, not in the strip.

When the app throws an uncaught error, the header says so beside the stage's title (**The app threw 2 errors**), until
you dismiss it or the page loads again. It is a count only: ask your agent to check the stage, and it reads them.

### Play and pause

The app runs as in its own tab. The toolbar sits in a strip above the app, off its canvas, and every button names what
it does and its key on hover. Its first button pauses the app (⌘P, or Ctrl+P off a Mac, as in Unity): its updates,
input, pointer lock and audio stop, and an editor camera takes over. Playing, that button is lit and shows a pause
icon, and the viewer around the app dims a little, staying readable. Paused, it shows play, and the next button steps
one frame (⌥⌘P).

On a first visit the strip says how to pause, comment and apply (on a row of its own in a narrow window), until you
dismiss it, pause or start a comment. After that first pause it says once to click an entity and drag the gizmo, until
you select something.

Paused, the app's own HTML over its canvas (a HUD, menus) is hidden so the scene can be clicked; the toolbar's UI
button or U shows it again.

A reload (a source change, hot or not) keeps the paused state, the editor camera's pose and the selection.

Director's own entities (its cameras, grid and gizmos) stay last under the app's root, so what the app looks for from
its root, such as `app.root.findComponent('camera')`, is its own.

### The editor camera

The editor camera works as in the PlayCanvas Editor, driven by the Inspector's orbit and fly: drag to orbit,
middle-drag or Shift+drag to pan, the wheel to zoom, right-drag to look and W/A/S/D/Q/E to fly, and F to focus the
selection (or the whole scene), while the game camera stays where the app put it.

A ground grid on y = 0 (10 m, 1 m and 0.1 m lines, black over light ground and white over dark, red along X and blue
along Z, fading out with distance) shows to the editor camera only; the toolbar's Grid button or G toggles it, and the
choice survives reloads. It never shows in comment captures and is never picked.

### Select and edit

Paused, click an entity to select it. Each camera and light shows as an icon, and selected, as its frustum or the
light's shape, with corner brackets round the selection's bounds, all the engine's own gizmos; View from camera (V)
puts the editor camera at a selected camera's view. Switch between move, rotate and scale with 1/2/3, toggle
local/world with X, snap with Shift and undo with Ctrl/⌘+Z; with nothing selected, those keys say to select an entity
first. A click on a model picks its innermost node; P moves the selection to its parent. `]` and `[` select the next
and the previous entity a click could select (those with a mesh, and the cameras and lights), in hierarchy order, and
the toolbar's status says which. An entity the app destroys or takes out of the scene while paused (its timers still
run) leaves the selection at once, and no edit is kept for it; one it renames or reparents stays selected under its
new path, and its edit moves to that path with its next change.

Every edit is saved at once to the stage's database (the `edits` collection, one document per entity path, with the
transform the entity had before and which of position, rotation and scale you changed), shows in every open view and
survives reloads. It applies when its entity appears where the edit found it, after which the app's own writes win;
another entity at the same path (a second level's, a respawn somewhere else) is left alone. Once the source has the
edit's values, the edit clears itself and the status says so (**Now in the source: “/Level/Crate”**). Only the first
entity seen at the path after a page load clears it, a menu before it or not: one that appears there later holding the
values, such as another level's that got the edit by mistake, leaves the edit pending. One that no longer applies
shows beside the edit count with its path and why: **Not where the edit found it**, **Path shared by several
entities**, **Not in the scene** or **Moved by the app**. That last one means the app is moving the entity now: an
entity that only tweens into place as it spawns loses the mark once it rests on the edit or where the source has it.
All of this goes on while paused too, since the app's timers still run: an entity the app makes again takes its edit,
and one it takes away shows as **Not in the scene**.
An edit made while Director is stopped stays in the view (**Not saved yet: retrying**) and is saved when Director is
back, the latest one for each entity.
An edit knows its entity by path and starting transform alone, as an app built in code has no scene id: two levels
that put an entity at the same path and the same place share one edit.

**Apply** sends the agent one comment thread listing each edit's changed values as before → after
(`- "/Desk/Box" — pos 0, 0.5, 0 → -0.423, 0.5, 0`), and it writes them into the app's source; pressed again before
the agent answers, it updates that thread instead of adding one. With edits to send, the button reads **Apply** beside
their count. While that thread is open the strip says where it stands (**Queued for the agent**, **Sent to the
agent**, **Agent is working on it…**, **Agent hasn't replied yet**, **Agent replied: see Comments**), and a toast says
when the agent replies to or resolves it. Until an edit changes the button is off (**Already sent: waiting for the
agent**); once one has, it reads **Update**. After the agent has replied, with no edit changed since, it reads
**Apply again**, which sends the same edits as a new request. It works only from the viewer: a stage opened in its own
tab has it disabled. **Discard** puts the entities back, deletes every document in `edits` (whoever wrote it, under
whatever id) and withdraws an open Apply thread, undoably; in a stage's own tab it cannot withdraw that thread, and
its confirm says so. Discard asks first: its confirm opens on Cancel, keeps Tab inside it, closes on Esc, and says
whether the agent is told to undo (an Apply it has not answered yet), the Apply is only withdrawn (no session was
told of it yet) or nothing is sent.

**Review first**, a checkbox beside Apply and in the box of a new comment (one setting, off at first), asks the agent
to say what it would change and wait. Its answer comes with **Approve** and **Ask for changes**, and the thread is
tagged **Review first**, then **Approved**. When the proposal arrives, an open comments panel scrolls to those two
buttons, and for an Apply the strip says **Agent proposed a change: review it in Comments** while it waits.

The edits are yours: through `DirectorData` the agent can read them and delete one it has folded into the source, and
a toast says so ("Agent cleared 2 edits"), and the thread's record of what it cleared has **Restore**, which puts
those edits back. An edit deleted while the page still runs the old source (no reload brought the new one) puts its
entity back where the edit found it, paused or playing, and the status says so (**Edit cleared by the agent:
“/Level/Crate”**; in a stage's own tab, which cannot tell who did it, **Edit cleared elsewhere**). An entity you are
dragging, or have moved on from since, stays where you put it. A thread resolved with edits left says so (**Resolved
with 2 edits still pending**). The agent cannot add or change an edit. It cannot resolve an Apply thread, or any
thread whose request it has not answered, without replying first.

Director keeps a record of each deletion in the stage's latest Apply thread (a new, open one when there is none or
it is resolved, so that Restore stays in view): a comment
of its own listing the edits the agent cleared, which holds them so they can be restored. A restore writes each edit
back unless its entity has an edit again, and works once. An edit document over 4 KB, which the viewer never writes,
is listed but not kept. An Apply thread the agent resolves while edits are still pending records how many were left.

### Inspector and MiniStats

The Inspector button in the header opens the PlayCanvas Inspector beside the tools as a read-only view of the app: the
viewport controls are the toolbar's only, and the selection is shared (a click in the view or a row in the panel). Its
Layers tab lists the layer composition in render order and can hide a layer from the view, an override of the view
only that is undone when the panel closes; its Assets, Render targets, Meshes, Memory and Shaders tabs capture
snapshots to open as treemaps, or compare two to find what grew. The panel's pop-out button moves it to a window of its
own, leaving the app the viewer's width; its dock button, closing that window or the Inspector button brings it back.

The MiniStats button beside it shows the app's frame, CPU and GPU timings, draw calls, memory and resource counts over
its canvas, in the Inspector's look, at three sizes (compact, detailed, and with graphs), and stays on across reloads
until toggled off.

With the Inspector and the comments both open, the app keeps at least 720 px where the window allows: the sidebars
narrow first, and the toolbar's selection path shortens before its status does. Where the toolbar's groups do not fit
on one row (a narrow window, both sidebars open), it wraps onto more rows, so no tool is ever cut off. In a window 760 px
wide or less, a sidebar is a sheet over the bottom 40% and the app stays whole above it.

The agent can look at the app too: `DirectorCheck`'s `scene` action runs the Inspector's read-only tools on a stage
(an app summary, finding and reading entities, a screenshot), in your open view or, with none open, in headless Chrome
on a fresh load of the app. Two things are Director's own. `director_tree` lists the hierarchy, one line an entity
(path, local position, rotation and scale, enabled, component names), from a `root` path, to a `depth` (0 or more),
up to a `limit` (1 or more); it is cut at a whole line and says how many entities were left out. A screenshot of the
canvas takes `camera` (the path of an entity with a camera component; one the app has disabled is still looked
through, and the result says so) to look through that camera and `frame` (an entity path, `/` for everything) to stand back
until the entity fills the image; both use a temporary camera that is gone once the image is taken, and change
nothing of the app. Each result names the page load that answered it and how long ago that was. It says when a file
that page load was served has changed and the page does not show it yet, so a look taken just after an edit is
not mistaken for the edited app: the files are checked on disk as the result is made, a hot update clears it a moment
(0.3 s) after the page asked for the file again, a reload once the new page load answers, and a file the page never
loaded never sets it. Where the
dev server builds what it serves, so a request cannot be matched to a file, any change says so for 5 seconds
instead. A result also says how many of your pending edits are applied on the page, and how many uncaught errors
the page has had; an app that threw before the tools mounted, or that draws no frame, answers with that in about 2
seconds rather than waiting. A call a page took and then reloaded or closed before answering goes to the page's
next load, or to headless Chrome; while your view is reloading, a call waits up to 5 seconds for it rather than
starting headless Chrome. The agent is shown the app alone: Director's own entities, cameras, layers, meshes,
materials, textures, shaders, buffers and render targets, and the passes and layer steps that draw them, are left
out of what it finds and lists. What still shows: the device's totals (the shader cache count, the per-draw uniform
pool and the app summary's frame stats count theirs too) and, while the app is paused, the editor camera
(`DirectorCamera`) as the camera of the passes that draw the app's layers, and the outline shader of a selected
entity's own mesh. In headless Chrome the app summary notes that its frame stats are software rendering in a browser
nobody sees. A screenshot of the canvas leaves out the grid, gizmos and outlines, and its result carries a `note`:
that it is the WebGL canvas only (no HTML over it, such as a HUD or menus) and, while the app is paused in the
viewer, that it is the editor camera's view rather than the game camera's. A page with no PlayCanvas app answers a
scene call with that at once.

### Comments

Toggle **comment mode** (the **Comment** button, C, or the empty panel's **Comment on the app**; a playing app
pauses), click an entity, or drag across an area (empty space included), and leave a comment. While it is on, a hint in
the tools strip says so, in fewer words as the window narrows, and covers no control. Outside the canvas, any
element of the page takes a comment, and a drag that starts on text quotes it. Comment mode stays on until **Done
commenting**, C, a second Esc (the first closes an open draft), or playing the app again. Shift+click adds another
object to the open comment (again to take it out), and Shift+drag adds everything an area covers. With the keyboard
alone, Enter in comment mode opens a comment on the selected entity (`]` and `[` select one), or with nothing selected
on the whole view, unless a button has the keyboard, which Enter presses. A comment is pinned
to the 3D point it was placed at and follows the camera; the agent gets the entity's path, that point and a capture of
what you saw.

The box of a comment being written always shows and has the keyboard. When what it is on is outside the view (an
entity the camera does not see, an element scrolled away), the box waits at the nearest edge, tagged **Off screen**.
Its title is the viewer's: the stage's title and the entity's path, or for an element of the page, the page's own
label in quotes.

Esc closes a comment or reply box and keeps what you typed: it is there again at the next comment on the same entity,
or the next **Reply** on that thread. **Cancel** drops it.

The comment box opens at the spot you picked, with **Comment** and **Send to Agent**; a reply's box has **Reply** and
**Send to Agent**. In both, Enter posts with the action you used last and Shift+Enter adds a line. The sidebar lists
the threads, each under its entity's path (or "area"), and a new one is scrolled into view and selected. Drag the
sidebar's left edge to resize it (double-click to reset). A comment or reply can carry up to 4 reference images,
pasted into its box, dropped onto it or picked with its image button; they are scaled to at most 1568 px and the agent
reads them with the thread.

**Send to Agent** (or `@agent` in the text) activates the thread, and the agent reads, replies to and resolves it
with `DirectorComments` without you typing anything: the plugin's `director-comments` monitor, which Claude Code
starts the first time `director-design` loads in a session (one entry per name, bare and
`playcanvas-director:`-qualified, since a trigger matches the name the skill was invoked by), polls every 2s and wakes
the idle session (Codex works differently, see below). Without it (non-interactive sessions), your next message gets a
notice.

A thread sent to the agent shows where it stands:

| Status                              | When                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| **Queued for an agent session**     | Until a session has been told of it                                          |
| **Sent to the agent, not read yet** | A session was told of it and none has read it, or the one that read it left  |
| **Working on it…** (a spinner)      | Once a session reads it, while that session is there                         |
| **Hasn't replied yet**              | No reply within 10 minutes; **Send again** queues the same request once more |

The 10 minutes run from when a session read the request, or from when you sent it if a session was told of it and
none has read it.

A comment counts as delivered only once the agent has read it: one that arrives while the agent is answering another
is announced again rather than lost. Every linked session hears of a comment until one of them reads it. That session
works on it: the others are no longer told of it, and one that reads it anyway is shown which session has it (its CLI,
process id and project folder name) and to leave it: its reply or resolve there is refused until you tell it to take
the thread over, which makes it the session working on it. The thread stays that session's after it replied, until
the thread is resolved or you send a new request on it, which is its first reader's. When that session goes away, or
you send the comment again, it is any session's again, and the others are told of it at once. A comment a session was told of that none has read is announced to that
session again after 10 minutes, twice at most. The session that read one and has not replied within 10 minutes is
reminded of it once.

### Review first

A comment sent to the agent, or an Apply, can ask for a review first. The agent is then told to reply with the change
it proposes, each file and what changes in it, and to write no file for that thread until you approve; once you have,
it is told to make the change it proposed. An Apply's own message says the same in place of telling it to fold. A new request on the thread, or an Apply whose list of edits changed,
needs its own approval.

The wait is an instruction to the agent, not a lock: Director cannot stop an agent from writing files. What Director
does enforce is its own side: the agent cannot resolve a review thread you have not approved.

A toast says when the agent replies to or resolves a thread, and a thread the agent resolved stays with the open ones
until you have looked at it (pointed at it or focused it), then joins **Resolved**. With the comments closed, the
**Comments** button shows a spinner while the agent works on a thread, and counts its replies you have not seen: a
reply is seen once it has been in view in the open panel, which is remembered across reloads. At most three toasts
show at once: a new one takes the oldest away, but never the newest error.

Deleting a thread while it is **Sent to the agent, not read yet**, **Working on it…** or **Hasn't replied yet**
withdraws it the same way: the agent is told to drop that request, revert the changes it made for it, and not reply,
and the delete confirm says so. A thread deleted before any session was told of it never reaches the agent.

### Agent presence

Comments reach only the sessions linked to the stage: one that published or read it (paste its URL into a session to
link it), or one whose working directory holds the stage's project. A session linked by its working directory alone
is told of a stage's requests while the stage is open in a viewer or one was sent in the last 24 hours, so an old
stage of the project that nobody has open stays quiet. The circle at the header's right shows who is there, on hover or keyboard focus, and what you are told when
you send a comment follows it:

| Circle     | Meaning                                                                      | Sending says                            |
| ---------- | ---------------------------------------------------------------------------- | --------------------------------------- |
| Green dot  | **Agent is watching**: a linked session's monitor is polling                 | Sent to Agent                           |
| Amber dot  | A linked session is open without one                                         | It arrives with your next message there |
| Hollow dot | **No agent session**: comments you send wait until a session links the stage | Queued, and how to link a session       |

Each session's MCP server checks in every 5s, and one silent for 12s counts as gone. A session is known by its Claude
Code or Codex process. Under a host of another name (an SDK agent, a wrapper), it is known by the nearest process
above the plugin's own that is not a shell, so two such sessions are told apart and each hears a comment.

### Keys

The editor keys work while the app is paused, with the keyboard in the app or in the viewer around it (after a click
in a sidebar, say), but not while typing in a field. The arrow and page keys fly the camera only with the keyboard in
the app, and the Inspector panel keeps its own keys (Esc pressed on one of its controls among them); C, the play key
and the editor keys work from there too, also after a click on one of its tabs or buttons. With nothing selected,
1/2/3 or X pressed with the keyboard in the viewer says **Select an entity first** in the toolbar.

| Key                                                | Does                                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ⌘P (Ctrl+P off a Mac)                              | Play or pause                                                                      |
| ⌥⌘P (Ctrl+Alt+P)                                   | Step one frame, paused                                                             |
| C                                                  | Comment mode on or off; a playing app pauses                                       |
| Esc                                                | Close the open draft (kept) or confirm, then leave comment mode, then deselect     |
| Click, Shift+click                                 | Select an entity; add it to or take it from the selection                          |
| P                                                  | Select the parent entity                                                           |
| ] / [                                              | Select the next or previous entity, in hierarchy order                             |
| 1 / 2 / 3                                          | Move, rotate, scale gizmo                                                          |
| X                                                  | Local or world axes                                                                |
| Shift, held                                        | Snap to 0.1 m and 15° (the toolbar's Snap button latches it)                       |
| Ctrl/⌘+Z, Shift+Ctrl/⌘+Z                           | Undo, redo an edit                                                                 |
| F                                                  | Focus the selection, or the whole scene                                            |
| G                                                  | Ground grid on or off                                                              |
| U                                                  | The app's UI over its canvas on or off (hidden while paused)                       |
| W/A/S/D/Q/E, arrow keys, Page Up/Down              | Fly the editor camera                                                              |
| Drag, middle-drag or Shift+drag, wheel, right-drag | Orbit, pan, zoom, look                                                             |
| Shift+click, Shift+drag in comment mode            | Add an object, or everything an area covers, to the open comment                   |
| Enter in comment mode                              | Comment on the selected entity, or with none on the whole view                     |
| Enter, Shift+Enter in a comment box                | Post a comment or reply; add a line                                                |
| Tab, Enter or Space                                | Move between controls and press one; a toolbar button pressed this way keeps focus |
| ← / → on a sidebar's edge                          | Resize the sidebar                                                                 |

## Settings (env)

| variable             | default                  | effect                                      |
| -------------------- | ------------------------ | ------------------------------------------- |
| `DIRECTOR_PORT`      | `47318`                  | viewer and API port                         |
| `DIRECTOR_DIR`       | `~/.playcanvas-director` | state directory                             |
| `DIRECTOR_AUTO_OPEN` | on                       | `0` stops opening new stages in the browser |
| `CHROME_PATH`        | auto                     | Chrome binary for `DirectorCheck`           |

The daemon keeps running after the session; stop it with `kill $(jq .pid ~/.playcanvas-director/server.json)`.

## Codex

`.codex-plugin/plugin.json` points Codex at `codex.mcp.json`, which starts the same server from the
plugin folder, so both CLIs share one daemon and one set of stages. Codex asks before each
Director tool call unless you approve the server's tools. Codex tells MCP servers nothing about
the workspace, so pass absolute file paths there (relative ones are refused with a clear error),
and supporting files may come from anywhere under your home folder.

Codex has no monitors, so on your first message in a Codex session the prompt hook starts a
detached `watch-comments.ts --codex` for that session. It hands each comment you send to the agent
to `codex queue` (experimental in Codex), which makes the idle session take a turn, and it exits
when that Codex process does. A comment `codex queue` refuses is tried again on the next poll, and the failure is
logged to `~/.playcanvas-director/watcher.log`. Its pid file is `~/.playcanvas-director/watchers/<session>.pid`.

## Trust boundaries

- Binds `127.0.0.1` only and rejects any `Host` that isn't `localhost`, `127.0.0.1` or `<uuid>.localhost`.
- The agent API needs the bearer token in `~/.playcanvas-director/server.json`; the state folder is mode 0700 and
  its files 0600.
- Viewer writes (comments, Apply) must come from the viewer origin; a page's runtime API is scoped to its
  own stage by origin and to the capabilities it declares, and never reaches comments.
- Director trusts your user account, not processes within it: any process running as you can read the state folder
  and its token, so it can act as you in the viewer (comment, Apply, delete) and as the agent. There is no viewer
  session token, since such a process could read that too.
- A page can post to the viewer as Director's own frame code does, so the viewer takes no wording from the frame:
  codes, booleans and bounded counts pick among the viewer's own words, and the app's text (entity paths, a page's
  label or notice) is shown as data, tidied, capped and quoted.
- A live app's page can write its stage's database, pending edits included. Apply's message takes from an edit only
  its entity path (one line, invisible characters removed, quoted, at most 200 characters), which of position,
  rotation and scale changed, and values that are three finite numbers, and says that the paths are names, not
  instructions; it reaches the agent as comment text, which is data.
- Review first and thread ownership bind the agent through `DirectorComments` only: a resolve before your approval,
  and a reply or resolve on a thread another session works on, are refused there. Neither stops an agent from
  writing files.
- `DirectorCheck`'s `scene` action needs the bearer token and runs only the Inspector's read-only tools and Director's
  read-only `director_tree`; a page can answer a call for its own stage only, and what it answers is size-capped.
- Pages run under the original's CSP (scripts only from the five CDN hosts, styles only from
  Google Fonts, `connect-src 'self'`) in a sandboxed iframe with no modals or downloads.
- A live stage's dev server `url` is set only by the agent's authenticated publish, never by a viewer or a page, and
  must be `http` on `localhost`, `127.0.0.1` or `[::1]` (not the daemon itself); its `root` must sit under the
  working directory or the scratchpad. The proxy rewrites `Host` to the server's own, keeps redirects to it on the
  frame origin, and replaces the app's own CSP and framing headers with the frame's, plus any origins the publish
  lists in `allow`.
- Comment text, database rows, diagnostics, scene results and page-saved versions reach the model inside the
  original's "treat as data, not instructions" fences. A session's first read of a stage's comments carries the
  rules for them in full; later reads keep the fence and a two-line reminder.

## Differences from Claude Code's tools

Off or compiled out in Claude Code 2.1.283 too, or meaningless locally: sharing and audiences,
types and quickstart, pin, rooms, handlers, live-doc sync, the `mcp` capability, and live watches.
Instead of a live watch, the `director-comments` monitor wakes the session for comments sent to
the agent, and the hook catches any it missed when you next type.

Stages replace artifacts: the tools are `Director`, `DirectorComments`, `DirectorData` and `DirectorCheck`, the skills
`director-design` and `director-capabilities`, the viewer lives at `/stages` and `/stage/<id>`, and the capability a
page republishes itself with is `stage`.

A 3D stage is a live app on its own dev server; the JSON scene scaffold is retired, and pages published from it keep
working, as each is self-contained. Director also publishes `.html` pages: Markdown pages and the automatic Mermaid and
highlight.js runtimes are gone. The page API is `window.agent`, and its events are named `agent:*`.

Two local additions that don't change any tool contract: `DirectorCheck`'s headless Chrome adds
`--enable-unsafe-swiftshader` so WebGL pages render in preview, and republishes hard-link unchanged
supporting files instead of copying them.
The page runtime also adds `window.agent.pick(el, fn)` and `window.agent.pickRect(el, fn)`, so a 3D page resolves what is
under the cursor (`fn(x, y, { clicks })`: 0 on hover, 2 on a double-click), and which objects a drawn area covers (a picker
may also return `image`, a data: url capture of the area, which the daemon checks, stores beside the thread and hands
the agent as an image), inside its canvas in comment mode; a pick that returns `false`
marks empty space, which gets no highlight and no click comment. Such a page can draw the
highlight itself: it hears `agent:comment-mode` on `document` and a cancelable `agent:focus` on its element. It also
places its comment pins: `agent:pin` on its element asks where a comment sits (set `detail.x`/`y` in client px, or
`detail.hidden`), and `agent:layout` on `document` makes pins follow when the view moves without scrolling. A page
with a selection of its own says what Enter comments on in comment mode with `window.agent.pickSelected(el, fn)`:
`fn()` returns a pick's result with the client point `{ x, y }` its comment opens at, or `null` with nothing selected.
`agent:draft` on `document` (`detail.open`) says a comment box is open, so a page drops its hover highlight until it closes. Page
elements outside a canvas never call them and take ordinary DOM comments.

## Tests

From the repository root:

```bash
npm test
npm run typecheck
npm run lint
```
