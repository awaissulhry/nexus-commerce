/**
 * Editing correctness (group 3) — every re-read after a save on the ads screens takes a read ticket (latestRead): a read
 * that started before the save (or a date / scope change) and answers after the newer one is dropped, so it never paints
 * the old values over the saved ones. The keywords of the page Bids. The Ad Manager and the pages of one campaign, ad group
 * and portfolio read through `useRead`, which stops the older read instead.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { latestRead } from './latestRead'

const ads = join(__dirname, '..')
const src = (file: string) => readFileSync(join(ads, file), 'utf8')

describe('the read ticket', () => {
  it('an older read that answers after a newer one is dropped (the re-read after a save wins)', async () => {
    const begin = latestRead()
    const shown: string[] = []
    const read = async (value: string, answered: Promise<void>) => {
      const current = begin()
      await answered
      if (current()) shown.push(value)
    }
    let answerOld!: () => void
    const before = read('the list from before the save', new Promise<void>((r) => { answerOld = r }))
    await read('the list after the save', Promise.resolve())
    answerOld()
    await before
    expect(shown).toEqual(['the list after the save'])
  })

  it.each([
    'rules-automation/bid/bids/KeywordsList.tsx',
  ])('%s: its load takes a ticket and shows only the newest answer', (file) => {
    const s = src(file)
    expect(s).toContain('const [beginRead] = useState(latestRead)')
    expect(s).toContain('const current = beginRead()')
    expect(s).toMatch(/if \(!current\(\)\) return/)
  })

  it('the Ad Manager stops the older read when the next one starts, so its answer never comes', () => {
    const s = src('campaigns/_manager/read.ts')
    expect(s).toContain('getJson<T>(now && /\\/(manager\\/lines|one\\/\\w+\\/)/.test(path) ? `${path}&fresh=1` : path, stop.signal)')
    expect(s).toContain('return () => stop.abort()')
  })

  it('the pages of one campaign, ad group and portfolio read the same way, and again past the API cache after a save', () => {
    for (const f of ['campaigns/_one/OneCampaign.tsx', 'campaigns/_one/OnePortfolio.tsx']) {
      const s = src(f)
      expect(s).toMatch(/const read = useRead<AdsOne/)
      expect(s).toMatch(/onChanged: changedHere/)
      expect(s).not.toMatch(/\bfetch\(/)
    }
  })
})
