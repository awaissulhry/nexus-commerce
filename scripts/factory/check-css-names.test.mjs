// check-css-names.mjs, proven on a small made-up web: what is a fault, and what is not.
// Run: node --test scripts/factory/check-css-names.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const GUARD = fileURLToPath(new URL('./check-css-names.mjs', import.meta.url))
const made = []
afterEach(() => made.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))
function guard(files) {
  const root = mkdtempSync(join(tmpdir(), 'css-names-'))
  made.push(root)
  for (const [path, text] of Object.entries({ 'packages/ui/src/styles/tokens.css': ':root { --nds-text: black; --nds-space-8: 8px; }\n', ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const run = spawnSync(process.execPath, [GUARD, root], { encoding: 'utf8' })
  return { status: run.status, said: `${run.stdout}${run.stderr}` }
}
const css = (text) => guard({ 'apps/factory-web/src/areas/bills/bills.css': text })
const part = (text) => guard({ 'apps/factory-web/src/areas/bills/Bills.tsx': text })

describe('check-css-names', () => {
  it('a name that the design system defines is fine; one that nobody defines is told with its line', () => {
    assert.equal(css('.fw-bill { color: var(--nds-text); }\n').status, 0)
    const run = css('.fw-bill {\n  color: var(--nds-text);\n  outline: 2px solid var(--nds-focus);\n}\n')
    assert.equal(run.status, 1)
    assert.match(run.said, /1 line\(s\)/)
    assert.match(run.said, /areas\/bills\/bills\.css:3 {2}--nds-focus/)
  })
  it('a second value helps, but it is asked too', () => {
    assert.equal(css('.fw-bill { color: var(--fw-tone, black); margin: var(--fw-gap, var(--nds-space-8)); }\n').status, 0)
    assert.equal(css('.fw-bill { color: var(--nds-text, var(--nds-ink)); }\n').status, 1)
  })
  it('a name that a part gives, measures or prints with counts as defined', () => {
    for (const text of [
      "export const Bills = () => <i style={{ '--fw-ink': 'red', color: 'var(--fw-ink)' }} />\n",
      "export const draw = (e) => e.style.setProperty('--fw-ink', '4px')\nexport const Bills = () => <i style={{ width: 'var(--fw-ink)' }} />\n",
      'export const PAPER = `:root { --fw-ink: red; } h1 { color: var(--fw-ink); }`\n',
    ])
      assert.equal(part(text).status, 0, text)
  })
  it('a part that asks in its own text is asked too; a comment asks for nothing', () => {
    assert.equal(part("export const Bills = () => <i style={{ color: 'var(--nds-ink)' }} />\n").status, 1)
    assert.equal(part('export const Bills = (n) => `calc(${n} * var(--nds-ink))`\n').status, 1)
    assert.equal(part('// color: var(--nds-ink)\nexport const Bills = 1\n').status, 0)
    assert.equal(css('/* --nds-ink: red; color: var(--nds-ink) */\n.fw-bill { color: var(--nds-text); }\n').status, 0)
  })
  it('the grid library brings its own names', () => {
    assert.equal(css('.fw-bill { gap: var(--ag-grid-size); }\n').status, 0)
  })
})
