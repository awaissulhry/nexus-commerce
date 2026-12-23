import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

/**
 * The worker and the scheduler are a program of their own, and it loads the files in another order than the API and the tests do. A constant
 * that is built from a file which waits for the first one in a circle is not there yet: then no mail goes, no phone rings and no nightly job
 * runs, while every page still works. Asked for no part, the program loads everything, says how it is used, and ends.
 */
it('the background program loads', { timeout: 120_000 }, () => {
  const api = fileURLToPath(new URL('..', import.meta.url))
  const ended = spawnSync(process.execPath, ['--import', 'tsx', 'src/background.ts'], { cwd: api, encoding: 'utf8', timeout: 110_000, env: { PATH: process.env.PATH, FACTORY_ENV: 'local' } })
  expect(`${ended.stdout}${ended.stderr}`).toMatch(/^usage: background\.js <worker\|scheduler>/m)
})
