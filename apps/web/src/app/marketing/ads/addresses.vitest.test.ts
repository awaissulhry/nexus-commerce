/**
 * Every address of the ads that Nexus writes down (in a message, an alert, a mail, a link of a page) opens a page that is there. Read
 * from the source of the API and of the web; a part that is only known later (`${…}`) may be any folder.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const SRC = join(__dirname, '../../../../../'), ROOTS = [join(SRC, 'api/src'), join(SRC, 'web/src')], APP = join(SRC, 'web/src/app')
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) && !/test\./.test(f.name) ? [join(dir, f.name)] : []))
const dirs = (at: string) => (existsSync(at) ? readdirSync(at, { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name) : [])
/** The first half of an address: the code puts the page behind it. */
const STARTS = new Set(['/marketing/ads/rules-automation', '/marketing/ads/ebay/automation/rules'])
const LATER = '*'
/** A part of an address is a folder of its name; without a page there, one for any name (`[id]`). A part that is only known later: any folder. */
function pageAt(parts: readonly string[], at = APP): boolean {
  const [one, ...rest] = parts, here = dirs(at), goes = (d: string) => pageAt(rest, join(at, d))
  if (one === undefined) return existsSync(join(at, 'page.tsx'))
  return one === LATER ? here.some(goes) : (here.includes(one) && goes(one)) || here.filter((d) => d.startsWith('[')).some(goes)
}

it('each address of the ads that Nexus writes opens a page', () => {
  const seen = new Map<string, string>()
  for (const file of ROOTS.flatMap(files)) {
    const text = readFileSync(file, 'utf8')
    if (!text.includes('/marketing/ads')) continue
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    for (const m of code.matchAll(/['"`](\/marketing\/ads[^'"`\s]*)['"`]/g)) {
      const path = m[1]!.split(/[?#]/)[0]!
      if (!STARTS.has(path) && !seen.has(path)) seen.set(path, file.slice(SRC.length))
    }
  }
  const gone = [...seen].filter(([path]) => !pageAt(path.slice(1).split('/').filter(Boolean).map((p) => (p.includes('${') ? LATER : p))))
  expect(seen.size).toBeGreaterThan(60)
  expect(gone).toEqual([])
}, 120_000)
