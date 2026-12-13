// starts one of the plugin's .ts entries, named relative to this file, once this Node is known to run it: the sources
// are TypeScript, which Node strips itself from 22.18 on. an older one fails here with one line, not a stack trace.
// plain JS that old Nodes parse, so no top-level await
import { fileURLToPath } from 'node:url';

const NODE_MIN = '22.18';

if (!process.features.typescript) {
    console.error(
        `PlayCanvas Director needs Node ${NODE_MIN} or newer (this is Node ${process.versions.node}, ${process.execPath}): update Node, then restart this session.`
    );
    process.exit(1);
}
const entry = new URL(process.argv[2], import.meta.url);

// the entry sees the arguments it has when run directly
process.argv.splice(1, 2, fileURLToPath(entry));
import(entry.href);
