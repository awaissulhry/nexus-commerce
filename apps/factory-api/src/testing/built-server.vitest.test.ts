// The server as it is built for a machine, started once with plain Node. Vitest and tsx find names in an old CommonJS package that Node itself
// does not; such an import passes every other test, and the built API, worker and scheduler would not start at all. With an empty environment
// each of them loads all its files and stops at the first thing it asks for: its configuration. It reaches nothing.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const node = (args: readonly string[]) => spawnSync(process.execPath, args, { cwd: root, env: {}, encoding: 'utf8', timeout: 120_000 })

describe('the built server', { timeout: 150_000 }, () => {
  beforeAll(() => {
    const built = node(['build.mjs'])
    expect(built.stderr + built.stdout, 'the build').not.toMatch(/error/i)
    expect(built.status).toBe(0)
  }, 150_000)

  it.each([[['dist/index.js']], [['dist/background.js', 'worker']], [['dist/background.js', 'scheduler']]])('%j loads every file and stops only because it has no configuration', (args) => {
    const run = node(args)
    expect(run.stderr + run.stdout).toContain('apps/factory-api configuration is not valid')
    expect(run.stderr).not.toMatch(/SyntaxError|ERR_MODULE_NOT_FOUND|Named export|does not provide an export/)
    expect(run.status).not.toBe(0)
  })

  // Each schema that is made before it holds some 10 KB more, for good: made last, it would save nothing, and nobody would see it.
  it.each(['src/index.ts', 'src/background.ts', 'src/core/app.ts', 'dist/index.js', 'dist/background.js'])('%s loads core/light-schemas before anything else', (file) => {
    expect(readFileSync(`${root}/${file}`, 'utf8')).toMatch(/^import '\.\/(core\/)?light-schemas(\.js)?'/)
  })
})
