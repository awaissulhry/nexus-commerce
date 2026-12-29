// check-paper-pictures.mjs, proven on small made-up files: what is a fault, and what is not.
// Run: node --test scripts/factory/check-paper-pictures.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { it } from 'node:test'
import { fileURLToPath } from 'node:url'

const GUARD = fileURLToPath(new URL('./check-paper-pictures.mjs', import.meta.url))
function guard(file, text) {
  const root = mkdtempSync(join(tmpdir(), 'paper-pictures-'))
  try {
    const path = join(root, 'apps/factory-api/src', file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    const run = spawnSync(process.execPath, [GUARD, root], { encoding: 'utf8' })
    return { status: run.status, said: `${run.stdout}${run.stderr}` }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
const DOOR = "import { pictureForPdf } from '../../platform/branding/pictures'\n"

it('a picture painted as it came is a fault, by its line', () => {
  const run = guard('modules/seed/pdf.ts', 'export const paint = (pdf, body) => {\n  pdf.image(body, 0, 0)\n}\n')
  assert.equal(run.status, 1)
  assert.match(run.said, /modules\/seed\/pdf\.ts:2/)
  assert.equal(guard('modules/seed/pdf.ts', 'export const look = (pdf, body) => pdf.openImage(body)\n').status, 1)
  assert.equal(guard('modules/seed/pdf.ts', 'export const look = (pdf, body) => (pdf as { openImage(source: Buffer): unknown }).openImage(body)\n').status, 1)
})

it('one that comes by the door is none, nor is a word about it, a test, or a file that paints nothing', () => {
  assert.equal(guard('modules/seed/pdf.ts', `${DOOR}export const paint = async (pdf, body) => pdf.image(await pictureForPdf(body), 0, 0)\n`).status, 0)
  assert.equal(guard('modules/seed/pdf.ts', '// pdf.image(body) is what the PDF maker takes\nexport const a = 1\n').status, 0)
  assert.equal(guard('modules/seed/pdf.vitest.test.ts', 'pdf.image(body, 0, 0)\n').status, 0)
  assert.equal(guard('platform/print/layouts/shipping-marks.ts', 'pdf.image(made, 0, 0)\n').status, 0)
})
