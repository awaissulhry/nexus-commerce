import '../core/light-schemas'
import { fileURLToPath } from 'node:url'
import { getHeapStatistics } from 'node:v8'

/**
 * What a process of this workspace holds before it has any database client: prints `heap <MB>` after a full collection.
 * core/memory-budget.vitest.test.ts runs it in a process of its own: `node --expose-gc --import tsx start-memory.ts api|background`.
 *
 *   api         the app with every real routes file, ready to listen (what src/index.ts builds)
 *   background  every module of the worker and the scheduler (src/background.ts, which refuses to run without a mode: it has
 *               loaded everything by then and opened nothing)
 *
 * Measured beside the compiled program on 2026-12-22: api 1,666 MB here, 1,635 MB for `node dist/index.js`. On 2026-12-29: api 1,851 MB, and 885 MB since
 * core/light-schemas is loaded first (here as in the programs).
 */
const report = (): void => {
  globalThis.gc?.()
  globalThis.gc?.()
  console.log(`heap ${Math.round(getHeapStatistics().used_heap_size / 1048576)}`)
}

if (process.argv[2] === 'background') {
  process.argv.splice(2)
  process.once('exit', report)
  await import('../background')
} else {
  const { buildApp } = await import('../core/app')
  const app = await buildApp(
    { environment: 'test', webOrigin: 'http://localhost:3200', cookieSecret: 'only-measures-memory-never-signs-a-cookie' },
    { routesRoot: fileURLToPath(new URL('..', import.meta.url)), logger: { level: 'silent' } },
  )
  report()
  await app.close()
  process.exit(0)
}
