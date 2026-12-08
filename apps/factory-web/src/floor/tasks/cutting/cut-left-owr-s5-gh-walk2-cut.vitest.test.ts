import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../routes'
import { hideAnswer } from './api'
import { designScreen } from './fixtures'
import { leftAfterDraft } from './model'
import type { CutViewModel } from './view/CutView'

/**
 * owr-s5-gh-walk2-cut (glitch hunt S5 walk 2, E28): Hide done said "1 set logged · 55 ft² left" and "No remnant: the 55 ft² left
 * counts as used" right after a set was logged from a 55 ft² hide — the office then showed cut 48.16 and waste 6.84. Now the
 * tablet takes the sets off (the API's `perGarment`, the office's pattern area of a set): "about 6.84 ft² left after it", and No
 * remnant names both — all 55 ft² used, about 6.84 ft² of it waste. A cell whose need is not known keeps the hide's own figure,
 * said as what the hide had before the sets. Made-up data.
 */

const render = (model: CutViewModel, locale: 'en' | 'it' | 'ur' = 'en') => {
  const View = designScreen.view as ComponentType<{ model: CutViewModel }>
  // Urdu (the floor only): the English provider with the Urdu drafts over the English words, as the floor's shell gives them.
  return renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, createElement(View, { model })))
}
const doneCase = designScreen.cases.find((entry) => entry.id === 'hide-done')!.model as CutViewModel
const oneSet = (leftAfter: string | null): CutViewModel => ({ ...doneCase, draft: [{ label: '50', sets: 1 }], hide: { ...doneCase.hide!, left: '55.0000', leftAfter } })

describe('owr-s5-gh-walk2-cut E28 — Hide done says what is left after the sets', () => {
  it('reads each cell’s need per garment from the hide answer (an older API without it: null)', () => {
    const base = {
      hide: { id: 'h', code: 'HD-1', itemCode: 'LEA-1', itemName: 'Leather', colourCode: null, area: '55', areaUom: 'FT2', baseArea: '55', baseUom: 'FT2', grade: null, shade: null, thicknessMm: null, defects: null, state: 'FULL', lot: { id: 'l', code: 'L-1', dyeBatch: null, shade: null, qualityStatus: 'RELEASED', crViStatus: 'PASSED', usable: true, words: null } },
      onHand: [],
      lastCut: null,
    }
    const order = (cell: Record<string, unknown>) => ({ ...base, workOrders: [{ id: 'w', number: 'WO-1', status: 'RELEASED', holdsHide: true, left: '55', cuttable: true, refusal: null, cells: [{ id: 'c', colourwayCode: 'BLK', size: '50', quantity: 4, cut: 0, toCut: 4, ...cell }] }] })
    expect(hideAnswer.parse(order({ perGarment: '48.1600' })).workOrders[0]!.cells[0]!.perGarment).toBe('48.1600')
    expect(hideAnswer.parse(order({})).workOrders[0]!.cells[0]!.perGarment).toBeNull()
  })

  it('takes the draft’s sets off what is left, from 0; null when a drafted cell’s need is not known', () => {
    const cells = [
      { id: 'c50', perGarment: '48.1600' },
      { id: 'c52', perGarment: '12.5000' },
      { id: 'c54', perGarment: null },
      { id: 'c56', perGarment: '0.0000' },
    ]
    expect(leftAfterDraft('55.0000', ['c50'], cells)).toBe('6.8400')
    expect(leftAfterDraft('55.0000', ['c52', 'c52', 'c52'], cells)).toBe('17.5000')
    expect(leftAfterDraft('55.0000', ['c50', 'c52'], cells)).toBe('0.0000')
    expect(leftAfterDraft('55.0000', [], cells)).toBe('55.0000')
    expect(leftAfterDraft('55.0000', ['c50', 'c54'], cells)).toBeNull()
    expect(leftAfterDraft('55.0000', ['gone'], cells)).toBeNull()
    expect(leftAfterDraft('55.0000', ['c56'], cells)).toBeNull()
  })

  it('the done page says about 6.84 ft² left after one set, and No remnant names the 55 used and the waste', () => {
    const en = render(oneSet('6.8400'))
    expect(en).toContain('1 set logged · about 6.84 ft²')
    expect(en).not.toContain('1 set logged · 55 ft²')
    expect(en).toContain('No remnant: all 55 ft²')
    expect(en).toContain('about 6.84 ft²')
    const it = render(oneSet('6.8400'), 'it')
    expect(it).toContain('1 set registrato · dopo restano circa 6,84 ft²')
    expect(it).not.toContain('restano 55 ft²')
    const ur = render(oneSet('6.8400'), 'ur')
    expect(ur).toContain('اس کے بعد تقریباً 6.84 ft²')
  })

  it('without a known need the hide’s figure is what it had before the sets; with no set, what is left', () => {
    expect(render(oneSet(null))).toContain('1 set logged · the hide had 55 ft²')
    expect(render(oneSet(null), 'it')).toContain('prima la pelle aveva 55 ft²')
    const none = render({ ...oneSet('6.8400'), draft: [] })
    expect(none).toContain('0 sets logged · 55 ft²')
    expect(none).toContain('No remnant: the 55 ft²')
  })

  it('Cut.tsx gives the card the figure after the draft', () => {
    const source = readFileSync(new URL('./Cut.tsx', import.meta.url), 'utf8')
    expect(source).toContain('leftAfter: draft.length > 0 ? leftAfterDraft(entry.left, draft, cells) : null')
  })
})
