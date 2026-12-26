import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ADS = join(dirname(fileURLToPath(import.meta.url)), '..')
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) && !f.name.includes('.test.') ? [join(dir, f.name)] : []))

it('no page writes its own number for Earn, Balance or Grow: they stand in one place (ads-goal-part.ts)', () => {
  const own = files(ADS).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\{[^{}]*['"](?:Earn|Balance|Grow)['"][^{}]*\}/g)].filter((m) => /\b(?:part|keep|share|factor): *['"]?\d/.test(m[0])).map((m) => `${relative(ADS, f)}: ${m[0].slice(0, 60)}`))
  expect(own).toEqual([])
})
it('🔴 the server never reads them: they fill in a new goal on a page, and a goal that is saved does not move by itself', () => {
  const server = files(join(ADS, '../../../../../api/src'))
  expect(server.length).toBeGreaterThan(1000); expect(server.filter((f) => readFileSync(f, 'utf8').includes('ads-goal-part'))).toEqual([])
}, 30_000)
