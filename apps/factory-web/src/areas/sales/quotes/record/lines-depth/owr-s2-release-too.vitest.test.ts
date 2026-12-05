import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { COLOURWAY_IDS as CW } from '../../../../products/styles/demo/fixtures'
import { MERGED_TABS, tabOf } from '../../../../products/styles/model'
import { releaseAskOf, releaseMoreHref, widenedPick } from '../../../../products/styles/release/model'
import { demoGate } from '../../../../products/styles/versions/fixtures'
import type { QuoteWarning, QuoteWarnings } from './api'
import { DEPTH_NS, releaseTooHref } from './model'
import { WarningsSection, type WarningsModel } from './view/WarningsSection'

/**
 * owr-s2-release-too (no-stops § 3 row 7; BLOCKS A23 / B14; the lead's yes to the place, 2026-12-05) — "Release for these too…" on the
 * quote's row "not released for … yet": the style's Versions with "Release more" asked open, ticked with the line's colourway and sizes;
 * the person still presses "Release more of revision N". Also a real bug: the row's Open (`?tab=release`) landed on the style's
 * overview (no tab has that key) — it lands on Versions now. The order keeps "Do it anyway?" at Print and start (no change there).
 */

const STYLE = '00000000-0000-4000-8000-0000000051e1'
const params = (query: string) => new URLSearchParams(query)
const warning = (over: Partial<QuoteWarning> = {}): QuoteWarning => ({
  code: 'OUTSIDE_RELEASED_SCOPE',
  severity: 'WARNING',
  source: 'LINE_RULE',
  check: 'released-scope',
  message: 'Line 20: DEMO-JKT revision 2 is not released for colourway ROSSO yet.',
  lineIds: ['line-2'],
  seqs: [20],
  open: { recordType: 'Style', recordId: STYLE, tab: 'release' },
  details: { styleId: STYLE, revisionId: 'rev-2' },
  ...over,
})
const LINES = [
  { id: 'line-1', colourwayId: CW.BLK, sizes: [{ size: '50', quantity: 4, certificate: null }] },
  { id: 'line-2', colourwayId: CW.RED, sizes: [{ size: '52', quantity: 2, certificate: null }, { size: '58', quantity: 0, certificate: null }, { size: '54', quantity: 1, certificate: null }] },
] as never

describe('the style page: Open lands on Versions; the address asks "Release more", ticked', () => {
  it('?tab=release is Versions (it was the overview)', () => {
    expect(MERGED_TABS.release).toBe('versions')
    expect(tabOf('release')).toBe('versions')
  })

  it('the ask in the address, and the address of the ask', () => {
    expect(releaseAskOf(params(`tab=versions&release=more&colourways=${CW.RED}&sizes=52,54`))).toEqual({ colourwayIds: [CW.RED], sizes: ['52', '54'] })
    expect(releaseAskOf(params('tab=versions'))).toBeNull()
    expect(releaseAskOf(params('release=more'))).toBeNull()
    expect(releaseAskOf(null)).toBeNull()
    expect(releaseMoreHref('/w/DEMO/products/styles/s-1', { colourwayIds: [CW.RED], sizes: ['52'] })).toBe(`/w/DEMO/products/styles/s-1?tab=versions&release=more&colourways=${CW.RED}&sizes=52`)
  })

  it('the pick: what is released, widened by what was asked (only what the gate offers); never narrower; nothing new → null', () => {
    const gate = demoGate({ mode: 'widen' }) // released for NERO, ANTR in 46–56
    expect(widenedPick(gate, { colourwayIds: [CW.RED], sizes: ['52'] })).toEqual({ colourwayIds: [], sizes: ['46', '48', '50', '52', '54', '56'] })
    expect(widenedPick(gate, { colourwayIds: [CW.RED], sizes: ['58'] })).toEqual({ colourwayIds: [], sizes: [] })
    expect(widenedPick(gate, { colourwayIds: [CW.BLK], sizes: ['58'] })).toEqual({ colourwayIds: [CW.BLK, CW.ANT], sizes: [] })
    expect(widenedPick(gate, { colourwayIds: [CW.BLK], sizes: ['50'] })).toBeNull()
    expect(widenedPick(gate, { colourwayIds: ['not-a-colourway'], sizes: ['99'] })).toBeNull()
  })

  it('the page opens it once, for who may release a released revision, and only that window is ticked', () => {
    const page = readFileSync(new URL('../../../../products/styles/record/StyleRecord.tsx', import.meta.url), 'utf8')
    expect(page).toContain('if (releaseAsked.current || !releaseAsk || !releasedNow || !can.release || !can.bomView) return')
    expect(page).toContain('preset: askedOpen && releaseOpen?.mode === \'widen\' ? releaseAsk : null,')
    const hook = readFileSync(new URL('../../../../products/styles/release/use-release.ts', import.meta.url), 'utf8')
    expect(hook).toContain("const asked = first && open.mode === 'widen' && presetRef.current ? widenedPick(gate, presetRef.current) : null")
    expect(hook).toContain('if (asked) read(asked, false)')
  })
})

describe('the quote: "Release for these too…" on the row not released yet', () => {
  it('only for product.bom.release, only on that row, ticked with the named lines\' colourway and sizes with pieces', () => {
    const href = releaseTooHref(warning(), LINES, '/w/DEMO', true)
    expect(href).toBe(`/w/DEMO/products/styles/${STYLE}?tab=versions&release=more&colourways=${CW.RED}&sizes=52%2C54`)
    expect(releaseTooHref(warning(), LINES, '/w/DEMO', false)).toBeNull()
    expect(releaseTooHref(warning({ code: 'STYLE_PHASE_OUT' }), LINES, '/w/DEMO', true)).toBeNull()
    expect(releaseTooHref(warning({ open: null }), LINES, '/w/DEMO', true)).toBeNull()
    expect(releaseTooHref(warning({ lineIds: ['gone'] }), LINES, '/w/DEMO', true)).toBeNull()
  })

  const draw = (over: Partial<WarningsModel>) => {
    const value: QuoteWarnings = { quoteId: 'q-1', versionId: 'v-1', revision: 1, counts: { blocks: 0, warnings: 1, info: 0 }, warnings: [warning()] }
    const model: WarningsModel = { state: { status: 'ready', value }, prefix: '/w/DEMO', lineBase: '/w/DEMO/sales/quotes/q-1?tab=lines&line=', price: false, lines: LINES, ...over }
    return renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DEPTH_NS, 'sales']) }, createElement(WarningsSection, { model })))
  }

  it('drawn beside Open for who may release; not drawn without the right', () => {
    const html = draw({ mayRelease: true })
    expect(html).toContain('Release for these too…')
    expect(html).toContain('release=more')
    expect(html).toContain(`/w/DEMO/products/styles/${STYLE}?tab=release`) // Open keeps its address (the style page reads it as Versions)
    expect(draw({ mayRelease: false })).not.toContain('Release for these too…')
  })

  it('the words in en and it', () => {
    for (const locale of LOCALES) expect(CATALOGUE[locale][DEPTH_NS]?.['warn.releaseToo'], locale).toBeTruthy()
    expect(CATALOGUE.it[DEPTH_NS]?.['warn.releaseToo']).toBe('Rilascia anche per questi…')
  })
})
