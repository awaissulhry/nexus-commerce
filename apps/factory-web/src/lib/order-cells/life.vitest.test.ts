import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ORDER_LIFE, LIFE_NOTE_KINDS, type LifeNote } from '@nexus/factory-domain/sales/order-life'
import { SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { REQUEST_STATUSES } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { CUSTOMER_ORDER_STATUSES } from '@nexus/factory-domain/sales/portal-orders/status'
import { LOCALES, type Locale } from '../i18n/locales'
import { CATALOGUE, catalogueFor, createTranslator } from '../i18n/messages'
import { I18nProvider, ReaderProvider } from '../i18n/provider'
import { LIFE_EMERALD, LIFE_ICON, LIFE_LINE, LIFE_SOLID, LIFE_TONE, lifeChipClassOf, lifeChipOf, lifeNotePhrase, lifeOfStatus, NOTE_FORM, type OrderStatusCode } from './model'
import { GRID_CHIP_TONES, isGridChipTone, stateChipLookOf } from './model' // owr-s3-20 (S2's yes): the added names, on a line of their own
import { StateChip } from './view/StateChip'
import { cellWordsFor, ORDER_LIFE_NS } from './words'

/**
 * owb-b4 w4.1 (design word table "The states of an order, in every door"; R-base A; owb-b23 "Shapes" OrderLife / LifeNote) — the nine
 * life words: every life → its word key, icon and tone; every note → the word or the tail; every status code of today (the office's,
 * the customer's, a portal request's) → the right life through the domain's `orderLifeOf`; the chip drawn from `life`, from
 * `status`, and today's `chip` model unchanged; the customer reads "At the factory’s warehouse". Made-up data only.
 */

const draw = (element: ReactElement, reader: 'office' | 'outside' = 'office', locale: Locale = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: {} }, createElement(ReaderProvider, { reader }, element)))
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const life = (locale: Locale, reader: 'office' | 'outside' = 'office') => createTranslator(locale, catalogueFor(locale, ORDER_LIFE_NS, reader))

describe('the chip model: every life → its word, icon and tone', () => {
  it('nine lives, each with a word key, one icon, one of the five semantic tones; outlined before the work and when gone', () => {
    expect(ORDER_LIFE.map((each) => lifeChipOf({ life: each }).word.key)).toEqual(ORDER_LIFE.map((each) => `life.${each}`))
    expect(LIFE_TONE).toEqual({ DRAFT: 'neutral', SENT: 'info', CONFIRMED: 'success', IN_PRODUCTION: 'info', READY_TO_SHIP: 'success', SHIPPED: 'success', AT_OUR_WAREHOUSE: 'neutral', DELIVERED: 'success', WITHDRAWN: 'danger' })
    expect(new Set(ORDER_LIFE.map((each) => LIFE_ICON[each])).size).toBe(9) // one icon each: never colour alone
    expect([...LIFE_LINE].sort()).toEqual(['CONFIRMED', 'DRAFT', 'SENT', 'WITHDRAWN'])
    for (const each of ORDER_LIFE) expect(lifeChipOf({ life: each, note: null }), each).toMatchObject({ life: each, tone: LIFE_TONE[each], mark: LIFE_ICON[each], line: LIFE_LINE.has(each), emerald: LIFE_EMERALD.has(each) })
  })

  it('a note is the word (Cancelled, Refused, Confirmed: waits for the print, Printed) or a tail after a dot (40 of 114, A quote, Waits for approval)', () => {
    expect(Object.keys(NOTE_FORM).sort()).toEqual([...LIFE_NOTE_KINDS].sort())
    expect(lifeChipOf({ life: 'WITHDRAWN', note: { kind: 'CANCELLED' } })).toMatchObject({ life: 'WITHDRAWN', word: { key: 'note.CANCELLED' }, tone: 'danger' })
    expect(lifeChipOf({ life: 'WITHDRAWN', note: { kind: 'REFUSED' } }).word).toEqual({ key: 'note.REFUSED' })
    // Our no is ours: "We said no" in the office, "The factory said no" to the customer; the customer's own is "Withdrawn".
    for (const [locale, ours, theirs] of [['en', 'We said no', 'The factory said no'], ['it', 'Abbiamo detto no', 'La fabbrica ha detto no']] as const) {
      expect(cellWordsFor(locale, 'office').life('note.REFUSED'), locale).toBe(ours)
      expect(cellWordsFor(locale, 'outside').life('note.REFUSED'), locale).toBe(theirs)
    }
    expect(lifeChipOf({ life: 'CONFIRMED', note: { kind: 'WAITS_FOR_PRINT' } }).word).toEqual({ key: 'note.WAITS_FOR_PRINT' })
    expect(lifeChipOf({ life: 'CONFIRMED', note: { kind: 'PRINTED' } }).word).toEqual({ key: 'note.PRINTED' })
    const partly = lifeChipOf({ life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 40, total: 114 } })
    expect(partly).toMatchObject({ word: { key: 'life.SHIPPED' }, tail: { key: 'tail.PARTLY_SHIPPED', params: { shipped: 40, total: 114 } } })
    expect(lifeChipOf({ life: 'SENT', note: { kind: 'QUOTE' } }).tail).toEqual({ key: 'note.QUOTE' })
    expect(lifeChipOf({ life: 'SENT', note: { kind: 'WAITS_FOR_APPROVAL' } }).tail).toEqual({ key: 'note.WAITS_FOR_APPROVAL' })
    expect(lifeNotePhrase({ kind: 'PARTLY_SHIPPED', shipped: 40, total: 114 })).toEqual({ key: 'note.PARTLY_SHIPPED', params: { shipped: 40, total: 114 } })
  })
})

describe('every status code of today → the right life (the domain\'s orderLifeOf)', () => {
  it('the office\'s SalesOrderStatus', () => {
    const lives = Object.fromEntries(SALES_ORDER_STATUSES.map((code) => [code, lifeOfStatus(code, code === 'PARTLY_SHIPPED' ? { shipped: 40, total: 114 } : null)]))
    expect(lives).toEqual({
      CONFIRMED: { life: 'CONFIRMED', note: null },
      IN_PRODUCTION: { life: 'IN_PRODUCTION', note: null },
      READY: { life: 'READY_TO_SHIP', note: null },
      PARTLY_SHIPPED: { life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 40, total: 114 } },
      SHIPPED: { life: 'SHIPPED', note: null },
      CLOSED: { life: 'SHIPPED', note: null }, // no shipment facts: as the customer's status says today
      CANCELLED: { life: 'WITHDRAWN', note: { kind: 'CANCELLED' } },
      PENDING_APPROVAL: { life: 'SENT', note: { kind: 'WAITS_FOR_APPROVAL' } },
      DELIVERED: { life: 'DELIVERED', note: null },
    })
  })

  it('the customer\'s status (REQUESTED is Sent) and a portal request\'s', () => {
    expect(CUSTOMER_ORDER_STATUSES.map((code) => lifeOfStatus(code).life)).toEqual(['SENT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED', 'SHIPPED', 'DELIVERED', 'WITHDRAWN'])
    expect(Object.fromEntries(REQUEST_STATUSES.map((code) => [code, lifeOfStatus(code)]))).toEqual({
      DRAFT: { life: 'DRAFT', note: null },
      SENT: { life: 'SENT', note: null },
      ACCEPTED: { life: 'CONFIRMED', note: null },
      REFUSED: { life: 'WITHDRAWN', note: { kind: 'REFUSED' } },
      WITHDRAWN: { life: 'WITHDRAWN', note: null },
    })
  })

  it('a partly shipped code with no pieces says 0 of 0, never a crash', () => {
    expect(lifeOfStatus('PARTLY_SHIPPED' as OrderStatusCode)).toEqual({ life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 0, total: 0 } })
  })
})

describe('the chip drawn', () => {
  it('from a life: the Pill with the life\'s mark, tone and word; outlined before the work', () => {
    const sent = draw(createElement(StateChip, { life: 'SENT' }))
    expect(sent).toContain('nds-pill info fw-sheet-st is-line')
    expect(sent).toContain('data-life="SENT"')
    expect(sent).toContain('lucide-mail')
    expect(text(sent)).toBe('Sent')
    const partly = draw(createElement(StateChip, { life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 40, total: 114 } as LifeNote }))
    // owr-s2-5 (R6 D2, pin moved): Shipped is the design's emerald (`is-emerald`), never the DS success blue alone
    expect(partly).toContain('nds-pill success fw-sheet-st is-emerald"')
    expect(text(partly)).toBe('Shipped · 40 of 114')
    expect(text(draw(createElement(StateChip, { life: 'CONFIRMED', note: { kind: 'WAITS_FOR_PRINT' } })))).toBe('Confirmed: waits for the print')
    expect(text(draw(createElement(StateChip, { life: 'WITHDRAWN', note: { kind: 'CANCELLED' } }), 'office', 'it'))).toBe('Annullato')
  })

  it('from today\'s code: mapped through orderLifeOf — no caller edit needed', () => {
    expect(text(draw(createElement(StateChip, { status: 'READY' })))).toBe('Ready to ship')
    expect(text(draw(createElement(StateChip, { status: 'PENDING_APPROVAL' })))).toBe('Sent · Waits for approval')
    expect(text(draw(createElement(StateChip, { status: 'PARTLY_SHIPPED', pieces: { shipped: 40, total: 114 } })))).toBe('Shipped · 40 of 114')
    expect(text(draw(createElement(StateChip, { status: 'REQUESTED' }), 'outside', 'it'))).toBe('Inviato')
  })

  it('today\'s chip model draws as before (the office\'s sheet and the portal\'s list until S2 / S1 pass life)', () => {
    const before = draw(createElement(StateChip, { chip: { words: 'Ready', tone: 'info', mark: LIFE_ICON.READY_TO_SHIP } }))
    expect(before).toContain('nds-pill info fw-sheet-st')
    expect(before).not.toContain('data-life')
    expect(text(before)).toBe('Ready')
  })

  it('owb-of-lm24: `size: md` is the portal Home card\'s bigger chip (the DS Pill md, mark 13 px); absent or sm is today\'s markup', () => {
    const today = draw(createElement(StateChip, { life: 'CONFIRMED' }))
    expect(draw(createElement(StateChip, { life: 'CONFIRMED', size: 'sm' }))).toBe(today)
    // owr-s2-5 (R6 D2, pin moved): Confirmed is outlined in the design's emerald (`chip line t-emerald`)
    expect(today).toContain('class="nds-pill success fw-sheet-st is-line is-emerald"')
    expect(today).toContain('width="11"')
    const md = draw(createElement(StateChip, { life: 'CONFIRMED', size: 'md' }))
    expect(md).toContain('class="nds-pill success md fw-sheet-st is-line is-emerald"')
    expect(md).toContain('width="13"')
    expect(text(md)).toBe('Confirmed')
    expect(draw(createElement(StateChip, { status: 'READY', size: 'md' }))).toContain('nds-pill success md fw-sheet-st is-emerald"')
    expect(draw(createElement(StateChip, { chip: { words: 'Ready', tone: 'info', mark: LIFE_ICON.READY_TO_SHIP }, size: 'md' }))).toContain('nds-pill info md fw-sheet-st')
  })

  it('the customer reads "At the factory’s warehouse"; the office "At our warehouse"', () => {
    expect(text(draw(createElement(StateChip, { life: 'AT_OUR_WAREHOUSE' })))).toBe('At our warehouse')
    expect(text(draw(createElement(StateChip, { life: 'AT_OUR_WAREHOUSE' }), 'outside'))).toBe('At the factory’s warehouse')
    expect(text(draw(createElement(StateChip, { life: 'AT_OUR_WAREHOUSE' }), 'outside', 'it'))).toBe('Nel magazzino della fabbrica')
  })
})

describe('the words', () => {
  it('order-life.json: the nine words, every note and the tail in it and en, the same keys and placeholders', () => {
    const keys = (locale: Locale) => Object.keys(CATALOGUE[locale][ORDER_LIFE_NS] ?? {}).sort()
    expect(keys('it')).toEqual(keys('en'))
    for (const locale of LOCALES) {
      const t = life(locale)
      for (const each of ORDER_LIFE) expect(t(`life.${each}`), `${locale} ${each}`).not.toBe(`life.${each}`)
      for (const kind of LIFE_NOTE_KINDS) expect(t(`note.${kind}`, { shipped: 1, total: 2 }), `${locale} ${kind}`).not.toBe(`note.${kind}`)
      expect(t('tail.PARTLY_SHIPPED', { shipped: 40, total: 114 })).toMatch(/^40 \S+ 114$/)
    }
    expect(ORDER_LIFE.map((each) => life('en')(`life.${each}`))).toEqual(['Draft', 'Sent', 'Confirmed', 'In production', 'Ready to ship', 'Shipped', 'At our warehouse', 'Delivered', 'Withdrawn'])
    expect(life('en')('note.PARTLY_SHIPPED', { shipped: 40, total: 114 })).toBe('40 of 114 shipped')
  })
})

describe('owr-s2-5 step 5 — R6 D2: the design\'s emerald lives (prototype ui.js lifeChip), never the DS success blue', () => {
  it('Confirmed, Ready to ship, Shipped and Delivered are emerald; the others keep their DS tone; the tone (the meaning) stays success', () => {
    expect([...LIFE_EMERALD].sort()).toEqual(['CONFIRMED', 'DELIVERED', 'READY_TO_SHIP', 'SHIPPED'])
    for (const each of LIFE_EMERALD) expect(LIFE_TONE[each], each).toBe('success')
    expect(ORDER_LIFE.filter((each) => lifeChipOf({ life: each }).emerald).sort()).toEqual([...LIFE_EMERALD].sort())
    expect(lifeChipClassOf({ line: true, emerald: true })).toBe('fw-sheet-st is-line is-emerald')
    expect(lifeChipClassOf({ line: false, emerald: true })).toBe('fw-sheet-st is-emerald')
    expect(lifeChipClassOf({ line: true, emerald: false })).toBe('fw-sheet-st is-line')
    expect(draw(createElement(StateChip, { life: 'SENT' }))).not.toContain('is-emerald')
    // owr-s2-18 (look round 2, pin moved): Delivered is the design's SOLID emerald chip (`chip solid t-emerald`)
    expect(draw(createElement(StateChip, { life: 'DELIVERED' }))).toContain('fw-sheet-st is-emerald is-solid"')
  })
  it('the emerald is the grid\'s tokens (light + dark), the outlined one keeps the surface and the emerald rule; no raw colour', () => {
    const css = readFileSync(new URL('./order-cells.css', import.meta.url), 'utf8')
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))
    expect(rule('.nds-pill.fw-sheet-st.is-emerald')).toContain('color: var(--nds-grid-tone-emerald-fg)')
    expect(rule('.nds-pill.fw-sheet-st.is-emerald')).toContain('background: var(--nds-grid-tone-emerald-bg)')
    expect(rule('.nds-pill.fw-sheet-st.is-line.is-emerald')).toContain('box-shadow: inset 0 0 0 1px var(--nds-grid-tone-emerald-rule)')
    expect(rule('.nds-pill.fw-sheet-st.is-line.is-emerald')).toContain('background: var(--nds-surface)')
    expect(css.slice(css.indexOf('owr-s2-5 step 5'))).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
})

describe('owr-s2-18 — look round 2, the state chip: the design\'s chip kinds (prototype ui.js lifeChip0, v2.css:70-75)', () => {
  it('Delivered is the SOLID chip (the strong emerald fill, white words); every other life is not', () => {
    expect([...LIFE_SOLID]).toEqual(['DELIVERED'])
    expect(ORDER_LIFE.filter((each) => lifeChipOf({ life: each }).solid)).toEqual(['DELIVERED'])
    expect(lifeChipClassOf({ line: false, emerald: true, solid: true })).toBe('fw-sheet-st is-emerald is-solid')
    expect(lifeChipClassOf({ line: false, emerald: true, solid: false })).toBe('fw-sheet-st is-emerald')
    const delivered = draw(createElement(StateChip, { life: 'DELIVERED' }))
    expect(delivered).toContain('class="nds-pill success fw-sheet-st is-emerald is-solid"')
    expect(delivered).toContain('lucide-check-check')
    expect(draw(createElement(StateChip, { life: 'SHIPPED' }))).not.toContain('is-solid')
    const css = readFileSync(new URL('./order-cells.css', import.meta.url), 'utf8')
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))
    expect(rule('.nds-pill.fw-sheet-st.is-solid.is-emerald')).toContain('color: var(--nds-white);')
    expect(rule('.nds-pill.fw-sheet-st.is-solid.is-emerald')).toContain('background: var(--nds-grid-tone-emerald-solid);')
  })

  it('an outlined life takes ITS tone\'s rule and words, its icon the tone\'s solid step: Draft slate, Sent blue, Withdrawn red, Confirmed emerald', () => {
    const css = readFileSync(new URL('./order-cells.css', import.meta.url), 'utf8')
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))
    for (const [each, tone] of [['DRAFT', 'slate'], ['SENT', 'blue'], ['WITHDRAWN', 'red']] as const) {
      expect(LIFE_LINE.has(each), each).toBe(true)
      const box = rule(`.nds-pill.fw-sheet-st.is-line[data-life='${each}']`)
      expect(box, each).toContain(`color: var(--nds-grid-tone-${tone}-fg);`)
      expect(box, each).toContain('background: var(--nds-surface);')
      expect(box, each).toContain(`box-shadow: inset 0 0 0 1px var(--nds-grid-tone-${tone}-rule);`)
      expect(rule(`.nds-pill.fw-sheet-st.is-line[data-life='${each}'] > svg`), each).toContain(`color: var(--nds-grid-tone-${tone}-solid);`)
      expect(draw(createElement(StateChip, { life: each })), each).toContain(`data-life="${each}"`)
    }
    expect(rule('.nds-pill.fw-sheet-st.is-line.is-emerald > svg')).toContain('color: var(--nds-grid-tone-emerald-solid);')
    // the shipment and line chips (the `chip` input) carry no data-life: they keep the plain grey rule
    const plain = draw(createElement(StateChip, { chip: { words: 'Packed', tone: 'info', mark: LIFE_ICON.READY_TO_SHIP, line: true } }))
    expect(plain).toContain('fw-sheet-st is-line')
    expect(plain).not.toContain('data-life')
    expect(rule('.nds-pill.fw-sheet-st.is-line')).toContain('box-shadow: inset 0 0 0 1px var(--nds-border-strong);')
    expect(css.slice(css.indexOf('owr-s2-18'))).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
})

// ---- owr-s3-20 (additive; S2's yes, the lead's decision 2026-12-01; look re-shoot 7, R7-3; prototype ship.js:20, :26; v2.css:15, :11) ----
// Written, not run by the builder (the lead runs the checks). Added pins only: no pin above was changed.
describe('owr-s3-20 — the `chip` input\'s two design tones, violet and purple: a state only a shipment has', () => {
  const css = readFileSync(new URL('./order-cells.css', import.meta.url), 'utf8')
  const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))
  const DS_TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const

  it('the two grid tones ride on the neutral Pill and name themselves as a class; a DS tone keeps its Pill tone and its classes', () => {
    expect([...GRID_CHIP_TONES]).toEqual(['violet', 'purple'])
    for (const tone of GRID_CHIP_TONES) {
      expect(isGridChipTone(tone), tone).toBe(true)
      expect(stateChipLookOf({ tone, line: true }), tone).toEqual({ tone: 'neutral', className: `fw-sheet-st is-line is-${tone}` })
      expect(stateChipLookOf({ tone }), tone).toEqual({ tone: 'neutral', className: `fw-sheet-st is-${tone}` })
    }
    for (const tone of DS_TONES) {
      expect(isGridChipTone(tone), tone).toBe(false)
      expect(stateChipLookOf({ tone, line: true }), tone).toEqual({ tone, className: 'fw-sheet-st is-line' })
      expect(stateChipLookOf({ tone }), tone).toEqual({ tone, className: 'fw-sheet-st' })
    }
    // a life never takes a grid tone: the nine lives keep the five DS tones
    expect(Object.values(LIFE_TONE).filter((tone) => isGridChipTone(tone))).toEqual([])
  })

  it('as drawn: Packed is `nds-pill neutral fw-sheet-st is-line is-violet`, On a draft shipment `… is-purple`; the icon is the chip\'s direct child; no data-life', () => {
    const packed = draw(createElement(StateChip, { chip: { words: 'Packed', tone: 'violet', mark: LIFE_ICON.READY_TO_SHIP, line: true } }))
    expect(packed).toMatch(/^<span class="nds-pill neutral fw-sheet-st is-line is-violet"><svg /)
    expect(packed).not.toContain('data-life')
    expect(text(packed)).toBe('Packed')
    const onDraft = draw(createElement(StateChip, { chip: { words: 'On a draft shipment', tone: 'purple', mark: LIFE_ICON.DRAFT, line: true } }))
    expect(onDraft).toMatch(/^<span class="nds-pill neutral fw-sheet-st is-line is-purple"><svg /)
    expect(text(onDraft)).toBe('On a draft shipment')
    // the filled kind and the bigger chip take the class the same way
    expect(draw(createElement(StateChip, { chip: { words: 'Packed', tone: 'violet', mark: LIFE_ICON.READY_TO_SHIP } }))).toContain('class="nds-pill neutral fw-sheet-st is-violet"')
    expect(draw(createElement(StateChip, { chip: { words: 'Packed', tone: 'violet', mark: LIFE_ICON.READY_TO_SHIP, line: true }, size: 'md' }))).toContain('class="nds-pill neutral md fw-sheet-st is-line is-violet"')
    // every other `chip` is drawn as before, to the letter: its DS tone on the Pill, no tone class
    for (const tone of DS_TONES) {
      expect(draw(createElement(StateChip, { chip: { words: 'Packed', tone, mark: LIFE_ICON.READY_TO_SHIP, line: true } })), tone).toContain(`class="nds-pill ${tone} fw-sheet-st is-line"`)
      expect(draw(createElement(StateChip, { chip: { words: 'Ready', tone, mark: LIFE_ICON.READY_TO_SHIP } })), tone).toContain(`class="nds-pill ${tone} fw-sheet-st"`)
    }
  })

  it('the sheet: filled = the tone\'s soft ground and words; outlined = the surface, the tone\'s rule and words, the icon in its solid step — DS grid tone tokens', () => {
    for (const tone of GRID_CHIP_TONES) {
      const filled = rule(`.nds-pill.fw-sheet-st.is-${tone}`)
      expect(filled, tone).toContain(`color: var(--nds-grid-tone-${tone}-fg);`)
      expect(filled, tone).toContain(`background: var(--nds-grid-tone-${tone}-bg);`)
      const outlined = rule(`.nds-pill.fw-sheet-st.is-line.is-${tone}`)
      expect(outlined, tone).toContain('background: var(--nds-surface);')
      expect(outlined, tone).toContain(`box-shadow: inset 0 0 0 1px var(--nds-grid-tone-${tone}-rule);`)
      expect(rule(`.nds-pill.fw-sheet-st.is-line.is-${tone} > svg`), tone).toContain(`color: var(--nds-grid-tone-${tone}-solid);`)
      // one rule each, never written twice
      expect(css.split(`.nds-pill.fw-sheet-st.is-${tone} {`), tone).toHaveLength(2)
      expect(css.split(`.nds-pill.fw-sheet-st.is-line.is-${tone} {`), tone).toHaveLength(2)
    }
    // tokens only from the added block to the end of the sheet; the plain grey rule of every other outlined `chip` is as it was
    expect(css.slice(css.indexOf('owr-s3-20'))).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
    expect(rule('.nds-pill.fw-sheet-st.is-line')).toContain('box-shadow: inset 0 0 0 1px var(--nds-border-strong);')
  })
})
