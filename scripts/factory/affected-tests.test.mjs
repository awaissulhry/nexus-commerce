// affected-tests.mjs, proven on a small made-up project: what a change reaches, and what it does not.
// Run: node --test scripts/factory/affected-tests.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const TOOL = fileURLToPath(new URL('./affected-tests.mjs', import.meta.url))
const WEB = 'apps/factory-web'
const DOMAIN = 'packages/factory-domain'
const PLANT = {
  'package.json': '{}',
  [`${DOMAIN}/package.json`]: JSON.stringify({ name: '@nexus/factory-domain', exports: { './*': './src/*.ts' } }),
  [`${DOMAIN}/src/core/ids.ts`]: 'export const id = 1\n',
  [`${DOMAIN}/src/core/ids.vitest.test.ts`]: "import { id } from './ids'\n",
  'packages/shared/package.json': JSON.stringify({ name: '@nexus/shared', exports: { './stamp': { types: './dist/stamp.d.ts', default: './dist/stamp.js' }, './bars': './dist/src/bars/index.js' } }),
  'packages/shared/stamp.ts': 'export const stamp = 1\n',
  'packages/shared/src/bars/index.ts': 'export const bars = 1\n',
  'packages/ui/package.json': JSON.stringify({ name: '@nexus/ui', exports: { './grid': './src/grid/index.ts', './styles/*': './src/styles/*' } }),
  'packages/ui/src/grid/index.ts': "export * from './Grid'\n",
  'packages/ui/src/grid/Grid.tsx': "import { stamp } from '@nexus/shared/stamp'\nimport { bars } from '@nexus/shared/bars'\nexport const Grid = () => [stamp, bars]\n",
  [`${WEB}/package.json`]: JSON.stringify({ name: '@nexus/factory-web', imports: { '#words': { browser: './src/words/browser.ts', default: './src/words/all.ts' } } }),
  [`${WEB}/messages/en/sales.json`]: '{}',
  [`${WEB}/src/words/all.ts`]: "export const WORDS = import.meta.glob('./*/*.json', { base: '../../messages', eager: true })\n",
  [`${WEB}/src/words/browser.ts`]: 'export const WORDS = {}\n',
  [`${WEB}/src/words/words.vitest.test.ts`]: "import { WORDS } from '#words'\n",
  [`${WEB}/src/index.ts`]: 'export const app = 1\n',
  [`${WEB}/src/lib/deep.ts`]: "import { id } from '@nexus/factory-domain/core/ids'\nexport const deep = id\n",
  [`${WEB}/src/lib/types.ts`]: 'export type Row = string\nexport const other = 1\n',
  [`${WEB}/src/sales/view/Row.tsx`]: "import type { Row } from '../../lib/types'\nimport { deep } from '../../lib/deep'\nexport type Shown =\n  | Row\nexport const RowView = () => deep\n",
  [`${WEB}/src/sales/row.vitest.test.ts`]: "import { RowView } from './view/Row'\n",
  [`${WEB}/src/sales/source.vitest.test.ts`]: "const text = readFileSync(new URL('./view/Row.tsx', import.meta.url), 'utf8')\n",
  [`${WEB}/src/sales/late.vitest.test.ts`]: "it('x', async () => {\n  const { deep } = await import('../lib/deep')\n})\n",
  [`${WEB}/src/sales/faked.vitest.test.ts`]: "vi.mock('../lib/deep', () => ({ deep: 2 }))\n",
  [`${WEB}/src/sales/grid.vitest.test.ts`]: "import { Grid } from '@nexus/ui/grid'\n",
  [`${WEB}/src/plant/folder.vitest.test.ts`]: "const HERE = new URL('..', import.meta.url)\nconst files = readdirSync(HERE)\n",
  [`${WEB}/src/plant/langs.vitest.test.ts`]: 'const read = (lang) => new URL(`../../messages/${lang}/sales.json`, import.meta.url)\n',
  [`${WEB}/src/plant/guard.vitest.test.ts`]: "const ROOT = new URL('../../../..', import.meta.url)\nconst GUARD = join(ROOT, 'scripts/factory/check-x.mjs')\n",
  'scripts/factory/check-x.mjs': "import { rows } from './rows.mjs'\n",
  'scripts/factory/rows.mjs': 'export const rows = []\n',
  [`${WEB}/src/plant/alone.vitest.test.ts`]: "it('stands alone', () => {})\n",
  [`${WEB}/src/plant/alone.pg.vitest.test.ts`]: "import { deep } from '../lib/deep'\n",
}

let root = ''
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim()
const write = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
before(() => {
  root = mkdtempSync(join(tmpdir(), 'affected-tests-'))
  git('init', '-q')
  for (const [path, text] of Object.entries(PLANT)) write(path, text)
  git('add', '.')
  git('commit', '-qm', 'plant')
})
after(() => rmSync(root, { recursive: true, force: true }))

function run(from, dir = WEB, without = 'pg,redis') {
  const out = join(root, '.git', 'out')
  const done = spawnSync(process.execPath, [TOOL, ...from, '--dir', dir, '--without', without, '--out', out, '--root', root], { encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  return { scope: readFileSync(join(out, 'scope'), 'utf8').trim(), names: readFileSync(join(out, 'files'), 'utf8').split('\n').filter(Boolean).map((name) => name.replace(/^src\/|\.vitest\.test\.ts$/g, '')) }
}
/** What a change of these files reaches in the web. (plant/folder looks at all of src/, so it is reached by every change there.) */
function reached(...files) {
  const list = join(root, '.git', 'changed')
  writeFileSync(list, files.join('\n'))
  return run(['--changed', list]).names
}

describe('affected-tests', () => {
  it('follows imports through files and packages, late imports and mocks too', () => {
    assert.deepEqual(reached(`${DOMAIN}/src/core/ids.ts`), ['sales/faked', 'sales/late', 'sales/row'])
  })
  it('a built package hangs on its sources, wherever they stand', () => {
    assert.deepEqual(reached('packages/shared/stamp.ts'), ['sales/grid'])
    assert.deepEqual(reached('packages/shared/src/bars/index.ts'), ['sales/grid'])
  })
  it('a source that a test reads as text counts for that file alone', () => {
    assert.deepEqual(reached(`${WEB}/src/sales/view/Row.tsx`), ['plant/folder', 'sales/row', 'sales/source'])
    assert.ok(!reached(`${WEB}/src/lib/deep.ts`).includes('sales/source'))
  })
  it('a folder that a test looks at, and a path with a part that changes', () => {
    assert.deepEqual(reached(`${WEB}/messages/en/sales.json`), ['plant/langs', 'words/words'])
    assert.deepEqual(reached(`${WEB}/src/lib/new.ts`), ['plant/folder'])
  })
  it('a folder is not its index: the test that looks at src/ does not hang on what src/index.ts imports', () => {
    write(`${WEB}/src/index.ts`, "import '@nexus/ui/grid'\nexport const app = 1\n")
    assert.deepEqual(reached('packages/shared/stamp.ts'), ['sales/grid'])
    write(`${WEB}/src/index.ts`, PLANT[`${WEB}/src/index.ts`])
  })
  it('an import of types alone is no link, and `export type X =` before an import hides nothing', () => {
    assert.deepEqual(reached(`${WEB}/src/lib/types.ts`), ['plant/folder'])
    assert.ok(reached(`${WEB}/src/lib/deep.ts`).includes('sales/row'))
  })
  it('a changed test runs itself; one that needs a database is left out when asked', () => {
    assert.deepEqual(reached(`${WEB}/src/plant/alone.vitest.test.ts`), ['plant/alone', 'plant/folder'])
    assert.ok(!reached(`${WEB}/src/lib/deep.ts`).includes('plant/alone.pg'))
  })
  it('a test that starts at the root of the repository hangs on what it names from there, and not on every change', () => {
    assert.deepEqual(reached('scripts/factory/check-x.mjs'), ['plant/guard'])
    assert.deepEqual(reached('scripts/factory/rows.mjs'), ['plant/guard'])
  })
  it('a change elsewhere reaches nothing', () => {
    assert.deepEqual(reached('apps/web/src/app/page.tsx', 'README.md'), [])
  })
  it('a central change makes the run full: more than 60 % of the test files, and then no names', () => {
    writeFileSync(join(root, '.git', 'changed'), [`${WEB}/src/lib/deep.ts`, `${WEB}/messages/en/sales.json`, `${WEB}/src/sales/view/Row.tsx`].join('\n'))
    assert.deepEqual(run(['--changed', join(root, '.git', 'changed')]), { scope: 'full', names: [] })
  })
  it('reads the change from the history: a deleted and a moved file reach those who still name the old one', () => {
    const base = git('rev-parse', 'HEAD')
    git('mv', `${WEB}/src/lib/deep.ts`, `${WEB}/src/lib/deeper.ts`)
    git('commit', '-qm', 'moved')
    assert.deepEqual(run(['--base', base]), { scope: 'affected', names: ['plant/folder', 'sales/faked', 'sales/late', 'sales/row'] })
  })
  it('refuses to guess: no base, or one that is not there', () => {
    assert.equal(spawnSync(process.execPath, [TOOL, '--dir', WEB, '--out', join(root, '.git', 'x')]).status, 2)
    assert.notEqual(spawnSync(process.execPath, [TOOL, '--base', 'f'.repeat(40), '--dir', WEB, '--out', join(root, '.git', 'x'), '--root', root]).status, 0)
  })
})
