/** The cells of the list of the Ad Manager are copied from drawn tags and buttons (`stamps.tsx`). A page that shows the list without them has bare words. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

const ADS = join(__dirname, '../..')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : f.endsWith('.tsx') ? [p] : [] })
/** Parts of a page that brings them itself. */
const INSIDE = new Set(['campaigns/_manager/LevelList.tsx', 'campaigns/_manager/EbayListings.tsx', 'campaigns/_manager/ManagerList.tsx', 'campaigns/_one/Blocked.tsx'])
it('every page with this list also brings what its cells are copied from', () => {
  const pages = files(ADS).map((p) => [relative(ADS, p), readFileSync(p, 'utf8')] as const).filter(([f, s]) => !INSIDE.has(f) && /\buseLevelList\(|<EbayListings\b|<ManagerList\b/.test(s))
  expect(pages.length).toBeGreaterThan(3); expect(pages.filter(([, s]) => !s.includes('<Stamps')).map(([f]) => f)).toEqual([])
})
