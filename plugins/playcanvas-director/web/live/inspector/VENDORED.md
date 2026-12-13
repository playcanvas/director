# @playcanvas/inspector, vendored

`src/`, `LICENSE` and `package.json` are copied from
[playcanvas/inspector](https://github.com/playcanvas/inspector) at `3706ae0` (0.6.0), while it is pre-1.0.
Fixes go upstream as pull requests, then this copy is refreshed. A copy installed or linked in an app's
`node_modules/@playcanvas/inspector` is served instead of this one.

`src/` carries one local patch, `patches/light-theme.patch`: a light theme (the `theme` option and property, `'auto'`,
`'light'` or `'dark'`), which `../scene-tools.mjs` sets from the viewer's theme. After a refresh, reapply it with
`git apply --directory=plugins/playcanvas-director/web/live/inspector plugins/playcanvas-director/web/live/inspector/patches/light-theme.patch`,
and drop it once upstream has a theme of its own.

`../scene-tools.mjs` subclasses `CameraOrbit` and `CameraFly` from `src/viewport-tools.js`, hides the panel's
viewport buttons (`_pauseBtn`, `_stepBtn`, `_pickBtn`, `_flyBtn`, `_orbitBtn`, `_transformBtns`) and its MCP switch
(`_mcpBtn`), replaces a few `Inspector` members (`_drawHighlight`, `_hierarchy.onSelect`, `_dockBack`,
`_properties._renderSections`, which drops the transform fields' `edit` to keep the panel read-only), and moves the
panel into the viewer's inspector frame the way `_popOut` does (`_host`, `_popup`, `_onKeyDown`, `_applyLayout`,
`_width`), and from there into a window of its own, replacing `_popBtn` (its `pci-i-*` icon class and `data-tip`) to
pop out and dock: recheck those after a refresh.

`../agent-tools.mjs` runs the Inspector's agent tools for `DirectorCheck`'s `scene` action without the panel: it sets
`_mcp`, offsets `_refs._next`, reads `_refs.get` and wraps `_mcpHost.exclude` to hide Director's own entities and
objects; recheck those too.
