import { z } from 'zod'
import { tableWithPage } from './lib/table/program'

/**
 * owr-b-49 (S5's look17, the lead's ask after owr-b-45's page CSP): zod 4 builds a fast parser with `new Function` unless told not to.
 * To know whether it may, the FIRST object schema it builds tries `Function("")` once (zod/v4/core util.allowsEval, read in
 * $ZodObjectJIT's constructor when `globalConfig.jitless` is not set). Our CSP allows no eval, so that try was refused and reported as
 * an enforced `script-src` violation on EVERY page (red in the console), although zod then took its other path and nothing broke.
 *
 * Fixed at the source, never by allowing 'unsafe-eval': zod is told once, before any schema exists, to build no eval parser. Next.js
 * runs this file before the app's own front-end code (src/instrumentation-client.ts), so the web's, the design system's and
 * factory-domain's schemas (all from the one `zod` package) are built after it and never try eval. The parsing result is the same;
 * zod's other path is the one the CSP already forced.
 */
z.config({ jitless: true })

// On a computer the program of the lists comes beside the page's own programs, not after them (lib/table/program.ts).
tableWithPage()
