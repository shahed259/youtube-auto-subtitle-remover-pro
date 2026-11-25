/**
 * Import Zod from here only. Zod's JIT probes `new Function`, which the extension CSP blocks and
 * Chrome then reports as an error; `jitless` avoids the probe. The namespace import lets the bundler drop unused parts of Zod.
 */
import * as z from 'zod';

z.config({ jitless: true });

export { z };
