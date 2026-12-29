import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

/**
 * owr-b-49: zod 4's eval probe (`Function("")`, zod/v4/core util.allowsEval) ran on every page and the page CSP (owr-b-45) refused it —
 * one red "script-src eval" report a page. src/instrumentation-client.ts tells zod, before any schema, to build no eval parser.
 *
 * Proved in a FRESH process each time (zod keeps its eval answer for the process): `Function` is counted while an object schema is
 * built and parses — the same zod this web bundles. Without the setting the probe calls it; with it, never; the parse is the same.
 */

const zodEntry = pathToFileURL(createRequire(fileURLToPath(new URL('../../../package.json', import.meta.url))).resolve('zod')).href
const dir = mkdtempSync(join(tmpdir(), 'zod-jitless-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function countFunctionCalls(jitless: boolean): { calls: number; parsed: unknown } {
  const script = join(dir, `probe-${jitless}.mjs`)
  writeFileSync(
    script,
    `const Real = globalThis.Function
let calls = 0
globalThis.Function = new Proxy(Real, { apply(target, self, args) { calls += 1; return Reflect.apply(target, self, args) }, construct(target, args) { calls += 1; return Reflect.construct(target, args) } })
const { z } = await import(${JSON.stringify(zodEntry)})
${jitless ? 'z.config({ jitless: true })' : ''}
const schema = z.object({ name: z.string(), pieces: z.number().int(), lines: z.array(z.object({ code: z.string() })) })
const parsed = schema.parse({ name: 'Made-up suit', pieces: 4, lines: [{ code: 'L1' }] })
globalThis.Function = Real
console.log(JSON.stringify({ calls, parsed }))
`,
  )
  return JSON.parse(execFileSync(process.execPath, [script], { encoding: 'utf8' }).trim()) as { calls: number; parsed: unknown }
}

describe('owr-b-49: zod builds no eval parser in the web (the CSP allows no eval)', () => {
  it('without the setting zod tries Function (the probe the CSP refused); with jitless never — and the parse is the same', () => {
    const plain = countFunctionCalls(false)
    const jitless = countFunctionCalls(true)
    expect(plain.calls).toBeGreaterThan(0)
    expect(jitless.calls).toBe(0)
    expect(jitless.parsed).toEqual(plain.parsed)
  })

  it('the web sets it in src/instrumentation-client.ts — the file Next.js runs before the app\'s own front-end code — before anything else runs there', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url))
    const code = (path: string) => readFileSync(join(src, path), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
    const lines = code('instrumentation-client.ts').split('\n').filter((line) => line.trim() !== '')
    expect(lines.slice(0, 1)).toEqual(["import { z } from 'zod'"])
    expect(lines.find((line) => !line.startsWith('import '))).toBe('z.config({ jitless: true })')
    // What it imports runs before that line: none of it may know zod, or a schema could be made first.
    const reached = new Set(['instrumentation-client.ts'])
    for (const path of reached)
      for (const [, from] of code(path).matchAll(/^(?:import|export) (?!type )[^'"]*from '([^']+)'/gm)) {
        if (path === 'instrumentation-client.ts' && from === 'zod') continue
        expect(from, `${path} brings ${from}`).toMatch(/^(?:react|\.\.?\/.*)$/)
        if (from!.startsWith('.')) reached.add(`${join(path, '..', from!)}.ts`)
      }
    expect([...reached]).toContain('lib/table/program.ts')
  })
})
