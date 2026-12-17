import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SITES } from './transfers/demo/fixtures'
import { emptyNewDraft, newDraftHeld, transfersCan } from './transfers/model'

/**
 * gh-s4 (glitch hunt SK-5 … SK-8): the warehouse said untrue things at the edges.
 * - SK-5: the Stock page's 5,000-row cap said "pick a site or a view to see them all" — the view, tiles and search only filter the
 *   rows already cut.
 * - SK-6: Locations and a place's record read the site's (capped) stock and said nothing when it was cut.
 * - SK-7: with one site, New transfer's "To" was empty and only said "Pick the site it goes to."
 * - SK-8: Reports: an answer for the old period or site could land after the new one and stay under the new label.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it', ns: string) => readFileSync(new URL(`../../../messages/${locale}/${ns}.json`, import.meta.url), 'utf8')

describe('gh-s4 — the warehouse says true things', () => {
  it('SK-5: the cap words promise no way that does not exist (en + it)', () => {
    // N33: a way exists now: the API reads only the sites and materials of the filter bar.
    expect(words('en', 'warehouse-stock')).toContain('"truncated": "Too many rows for one answer: only the first 5,000 are shown, and the views, tiles and search look inside those only. Pick a site or a material in the filters to see all of its rows."')
    expect(words('it', 'warehouse-stock')).not.toContain('scegli una sede o una vista per vederle tutte')
  })

  it('SK-6: Locations and the place record say when the site\'s stock read was cut', () => {
    for (const path of ['./locations/list/view/LocationsView.tsx', './locations/record/view/LocationRecordView.tsx']) expect(read(path), path).toContain("model.stock.value?.truncated && <Banner tone=\"warning\" title={t('lc.stock.truncated')} />")
  })

  it('SK-7: a company with one site is told a transfer needs another site, and where to add one', () => {
    const owner = transfersCan(['inventory.transfers.manage', 'inventory.stock.view'])
    const one = SITES.filter((site) => site.id === SITES[0]!.id)
    expect(newDraftHeld(emptyNewDraft(one[0]!.id), one, owner, false)).toEqual({ key: 'new.noDestinations' })
    expect(newDraftHeld(emptyNewDraft(SITES[0]!.id), SITES, owner, false)).toEqual({ key: 'held.pickTo' })
    expect(words('en', 'warehouse-transfers')).toContain('add one in Admin › Companies & sites')
  })

  it('SK-8: each Reports panel drops an answer older than its latest read', () => {
    const source = read('./reports/ReportsPage.tsx')
    expect(source).toMatch(/const id = \+\+ageingRead\.current[\s\S]*if \(id !== ageingRead\.current\) return/)
    expect(source).toMatch(/const id = \+\+leatherRead\.current[\s\S]*if \(id !== leatherRead\.current\) return/)
  })
})
