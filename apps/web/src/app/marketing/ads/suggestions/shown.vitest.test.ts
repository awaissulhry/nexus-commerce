/** A yes of this page says what stood there: read from the source, so that no new way to say yes can forget it (_shared/shown.ts, services/advertising/yes-shown.ts). */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const here = fileURLToPath(new URL('.', import.meta.url)), goals = join(here, '..', 'ai-advertising', 'goals')
const lines = [here, goals].flatMap((dir) => readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.')).flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').map((text, i) => ({ at: `${f}:${i + 1}`, text }))))
const yes = lines.filter((l) => /(?:kind|decision): '(?:apply|approve)'|\.\.\.a\.apply!/.test(l.text) && !/^\s*(?:\*|\/\/)/.test(l.text))
it('🔴 a rule, a goal, an idea and eBay: each yes carries what the page showed', () => {
  expect(yes.length).toBeGreaterThanOrEqual(4)
  expect(yes.filter((l) => !/shownWith\(a\)|ebayWith\(a\)/.test(l.text)).map((l) => l.at)).toEqual([])
})
