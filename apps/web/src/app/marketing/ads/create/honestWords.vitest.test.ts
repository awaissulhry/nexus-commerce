/**
 * The makers say what is true (node has no DOM, so the words are read from the source). The rules came from the builders of
 * before and hold for every file of the new ones:
 *   what nothing sends to the shop yet says "Planned"; no "Suggested" bid with an invented range around it; the choice of makers
 *   says what each one makes; an AI goal asks, it does not promise "no work"; and nobody can ask for more than "Down only".
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const f = join(dir, n); return statSync(f).isDirectory() ? files(f) : /\.tsx?$/.test(n) && !n.includes('.vitest.') ? [f] : [] })
const all = [...files(__dirname), ...files(join(__dirname, '..', 'ai-advertising', 'new-goal'))].map((f): [string, string] => [f.split('/ads/')[1]!, readFileSync(f, 'utf8')]), src = (end: string) => all.find(([f]) => f.endsWith(end))![1]

describe('the makers of campaigns', () => {
  it('there are makers to read', () => expect(all.length).toBeGreaterThan(40))
  it.each(all)('%s: no invented "Suggested" bid, no range made up around it, no promise of no work', (_f, s) => {
    for (const bad of [/Suggested: (<b>|€|\{currency\})/, /SUG_LOW|SUG_HIGH|\* 0\.73|\* 1\.27/, /no manual work|automatically manage/i]) expect(bad.test(s), String(bad)).toBe(false)
  })
  it('what no shop gets yet says so: video, the boosts, days and blocked words of a brand', () => {
    expect(src('brands/BrandMaker.tsx').match(/<Planned \/>/g)?.length ?? 0).toBeGreaterThan(1); expect(src('_makers/parts.tsx')).toContain("import { Planned } from '../../_parts/Planned'"); expect(readFileSync(join(__dirname, '..', '_parts', 'Planned.tsx'), 'utf8')).toContain('<Tag>Planned</Tag>')
  })
  it('the door of a single campaign says which kind it makes', () => expect(src('_start/NewCampaign.tsx')).toContain("title: 'Single campaign', says: 'Sponsored Products, every field in your hand'"))
  it('no maker offers another bidding type than "Down only"', () => { for (const [f, s] of all) expect(/value: '(AUTO_FOR_SALES|MANUAL|autoForSales|updown)'/.test(s), f).toBe(false) })
})
