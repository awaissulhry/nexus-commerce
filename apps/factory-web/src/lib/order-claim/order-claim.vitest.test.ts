import { existsSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../i18n/messages'
import { ReaderProvider } from '../i18n/provider'
import type { Reader } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { ClaimWindowBody, CLAIM_TEXT_MAX, type ClaimWindowModel } from './view/ClaimWindow'
import { CLAIM_NS, claimWordsFor } from './words'

/**
 * owr-s2-33 (W-14f; prototype ship.js:188-193 `claimModal`) — the ONE "complaint or return" window of both doors: the portal's
 * window moved here and the office's order page opens the same part. Its words follow the reader (the office: "Log …", "The customer
 * says …", Save; the portal, a reader outside: "Report …", "Something is wrong …", "Tell the factory", voi). The office's complaint asks
 * how it came in — Quality's own words, nothing picked first. Made-up data only.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

const model = (over: Partial<ClaimWindowModel> = {}): ClaimWindowModel => ({
  open: true,
  title: 'SEED-SO-0101 · Spring kit 2026',
  kind: 'COMPLAINT',
  pieces: { state: 'ready', rows: [] },
  pieceKey: '',
  reasons: [],
  reasonCode: '',
  channel: null,
  text: '',
  held: null,
  busy: false,
  failed: null,
  ...over,
})
const draw = (over: Partial<ClaimWindowModel> = {}, reader: Reader = 'office', locale: 'en' | 'it' = 'en') =>
  render(createElement(ReaderProvider, { reader, children: createElement(ClaimWindowBody, { model: model(over), actions: { onClose: () => undefined } }) }), locale)

describe('ONE part, both doors (never a copy)', () => {
  it('the portal\'s copy is gone; the portal and the office import the part from lib', () => {
    expect(existsSync(new URL('../../portal/customer/orders/view/ClaimWindow.tsx', import.meta.url))).toBe(false)
    expect(read('../../portal/customer/orders/view/OrderRecordView.tsx')).toContain("from '../../../../lib/order-claim/view/ClaimWindow'")
    expect(read('./view/ClaimWindow.tsx')).toContain('width={520}')
    expect(CLAIM_TEXT_MAX).toBe(300)
  })

  it('the choice cards\' rules live with the window; the portal\'s "Ask for a change" and "I paid" import them too', () => {
    const css = read('./claim-window.css')
    expect(css).toContain('.fw-pord-choice.on .fw-pord-choice-i { background: var(--nds-primary); color: var(--nds-text-inverse); }') // ds-controls PR-C: the RadioCard's `on`
    expect(read('../../portal/customer/orders/view/order-tabs.css')).not.toContain('.fw-pord-choice.on')
    expect(read('../../portal/customer/orders/view/AskChangeWindow.tsx')).toContain("import '../../../../lib/order-claim/claim-window.css'")
    expect(read('../../portal/customer/orders/view/MoneyTab.tsx')).toContain("import '../../../../lib/order-claim/claim-window.css'") // "I paid"
  })
})

describe('the words the design changes, by reader (P/ship.js:189-193)', () => {
  it('the office: "Log a complaint or a return", the customer says / sends, Save', () => {
    const t = claimWordsFor('en', 'office')
    expect([t('title'), t('send')]).toEqual(['Log a complaint or a return', 'Save'])
    const text = textOf(draw())
    for (const words of ['A complaint', 'The customer says something is wrong.', 'A return', 'The customer sends a piece back.', 'What is wrong? Say which piece.']) expect(text, words).toContain(words)
  })

  it('the portal (a reader outside): "Report a complaint or a return", its own small lines, "Tell the factory"; Italian in voi', () => {
    const t = claimWordsFor('en', 'outside')
    expect([t('title'), t('send')]).toEqual(['Report a complaint or a return', 'Tell the factory'])
    const text = textOf(draw({}, 'outside'))
    for (const words of ['Something is wrong with a piece or a parcel.', 'You send a piece back to the factory.']) expect(text, words).toContain(words)
    expect(text).not.toContain('The customer says something is wrong.')
    const it = claimWordsFor('it', 'outside')
    expect([it('title'), it('send'), it('text')]).toEqual(['Segnalate un reclamo o un reso', 'Ditelo alla fabbrica', 'Cosa non va? Dite quale capo.'])
    expect(claimWordsFor('it', 'office')('title')).toBe('Registra un reclamo o un reso')
  })

  it('every word in en AND it (the shared catalogue)', () => {
    const en = Object.keys(CATALOGUE.en[CLAIM_NS] ?? {}).sort()
    expect(en.length).toBeGreaterThan(10)
    expect(Object.keys(CATALOGUE.it[CLAIM_NS] ?? {}).sort()).toEqual(en)
  })
})

describe('kept beside the design: the office\'s complaint asks how it came in (the command\'s required channel), never a default', () => {
  const channel = { codes: ['PHONE', 'EMAIL', 'RETURN', 'VISIT'], value: '' }

  it('"How it came in" with Quality\'s own words, the empty pick first and chosen', () => {
    const html = draw({ channel })
    const text = textOf(html)
    expect(text).toContain('How it came in')
    const order = ['Choose how it came in…', 'Phone', 'E-mail', 'With a return', 'In person']
    let at = -1
    for (const words of order) {
      const next = text.indexOf(words)
      expect(next, words).toBeGreaterThan(at)
      at = next
    }
    expect(html).toMatch(/<option value="" selected="">Choose how it came in…<\/option>/)
    expect(textOf(draw({ channel }, 'office', 'it'))).toContain('Come è arrivato')
  })

  it('no channel field without one (the portal; a return)', () => {
    expect(textOf(draw())).not.toContain('How it came in')
    expect(textOf(draw({ kind: 'RETURN', channel: null }))).not.toContain('How it came in')
  })
})

describe('a return asks its piece (more than one) and its reason; the pieces\' read says when it fails', () => {
  it('several pieces → "Which piece?"; a return → "Why does it go back?" from the factory\'s list', () => {
    const rows = [
      { key: 'k-1', words: 'Race suit · size 52' },
      { key: 'k-2', words: 'Gloves · size M' },
    ]
    const text = textOf(draw({ kind: 'RETURN', pieces: { state: 'ready', rows }, reasons: [{ code: 'FIT', words: 'Does not fit' }] }))
    for (const words of ['Which piece?', 'Choose the piece…', 'Gloves · size M', 'Why does it go back?', 'Does not fit']) expect(text, words).toContain(words)
    expect(textOf(draw({ kind: 'RETURN', pieces: { state: 'ready', rows: rows.slice(0, 1) } }))).not.toContain('Which piece?')
  })

  it('reading: a skeleton that says so; failed: the words and Try again', () => {
    expect(draw({ kind: 'RETURN', pieces: { state: 'loading', rows: [] } })).toContain('aria-label="Reading the pieces of this order…"')
    const failed = render(createElement(ClaimWindowBody, { model: model({ kind: 'RETURN', pieces: { state: 'error', rows: [] } }), actions: { onClose: () => undefined, onRetry: () => undefined } }))
    expect(textOf(failed)).toContain('The pieces of this order could not be read.')
    expect(textOf(failed)).toContain('Try again')
  })
})

// glitch hunt gh-b-26 (VS14): in dark the radio's strong border on the card was 1.87:1 — an unpicked radio was hard to find.
// ds-controls PR-C (2026-12-19; pin moved): the hand-drawn radio is gone; the DS radio's own unpicked edge (`--nds-check-edge`, 5.2–6.2:1
// light and dark, packages/ui primitives.css) and picked look apply, so the card draws no radio colour of its own.
describe('the choice radio in dark', () => {
  it('is the DS radio: no hand-drawn radio rule left, in light or dark', () => {
    const css = read('./claim-window.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toContain('fw-pord-choice-r')
    expect(css).not.toContain('radial-gradient')
    expect(css).not.toMatch(/\.fw-pord-choice > input \{[^}]*(border|background|width|height)/)
    expect(read('./view/ChoiceCard.tsx')).toContain("import { RadioCard } from '@nexus/ui/primitives'")
  })
})
