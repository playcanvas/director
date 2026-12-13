// temp dirs of the test file's own, removed once its process has exited
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dirs: string[] = [];

// a moment after the exit, by a process of its own: a chrome on a profile in one may still be writing as it closes,
// and a failed removal must not fail the tests
process.on('exit', () => {
    if (dirs.length) {
        spawn('sh', ['-c', 'sleep 2; rm -rf "$@"', 'rm', ...dirs], { detached: true, stdio: 'ignore' }).unref();
    }
});

export const temp = (prefix: string) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
};
