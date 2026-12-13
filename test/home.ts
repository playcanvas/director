// a director folder of the test file's own, set before any server module reads it
import { temp } from './temp.ts';

process.env.DIRECTOR_DIR = temp('director-test-');
