import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { orderLineSchema, type OrderLine } from './api'
import { dayAt, orderRecord } from './design-data'
import { pairOf, WhereLook, type WhereLookModel } from './view/overview/LookWhere'

/**
 * owr-s2-6 (owr- S2 "orders, both doors" — the portal order page + New order; LF2 plan.md § 1 group 3, R5 P2–P16, the 2026-11-30
 * coverage P3, P4, P5, P7) — the new truth of the customer's order page, made-up data only. Each describe names its R5 item and its
 * look row (LF2/look/S2.md). Written, not run (the Owner's rule: checks at the end).
 */

const small = (url: string) => ({ small: { url, expiresAt: dayAt(1) } })
const lineOf = (over: Partial<OrderLine> = {}): OrderLine => ({ ...orderRecord().lines[0]!, ...over })
const where = (lines: readonly OrderLine[]): WhereLookModel => ({
  life: 'confirmed',
  tone: 'emerald',
  head: 'Confirmed',
  line: 'The factory prepares the work.',
  cancelled: null,
  steps: [],
  next: 'The factory prints the work.',
  facts: { pieces: 3, promised: '—', open: 0 },
  lines,
  where: null,
  linesHref: '/p/BRAND-ALPHA/orders/o-1?tab=lines',
  info: 'Where your order is.',
  failed: null,
})
const drawWhere = (lines: readonly OrderLine[], locale: 'en' | 'it' = 'en') => render(createElement(WhereLook, { model: where(lines) }), locale)

// ── P11 (look S2-7, walk 24): the mockup — the line's file name + "A4 page", its colour picture, the FRONT + BACK pair (D3 a) ──────────
describe('P11 — the mockup viewer: file name + "A4 page · front and back on one page", the front + back pair in the line’s colour', () => {
  it('reads owr-s2-1’s `pictures` (front, back; each null when not marked); an older answer without it parses', () => {
    const read = orderLineSchema.parse({ ...orderRecord().lines[0]!, pictures: { front: small('https://files.example.com/front.png'), back: null } })
    expect(read.pictures?.front?.small?.url).toBe('https://files.example.com/front.png')
    expect(read.pictures?.back).toBeNull()
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, pictures: undefined }).pictures).toBeUndefined()
    expect(pairOf(lineOf({ pictures: null }))).toBeNull()
    expect(pairOf(lineOf({ pictures: { front: null, back: null } }))).toBeNull()
    expect(pairOf(lineOf({ pictures: { front: small('f.png'), back: small('b.png') } }))).toEqual({ front: 'f.png', back: 'b.png' })
  })

  it('a line with its design file: the file’s NAME, then "A4 page · front and back on one page" (never the line’s name under it)', () => {
    const text = textOf(drawWhere([lineOf({ picture: small('https://files.example.com/l1.png'), mockup: { name: 'Race-suit-new-design-mockup-1.pdf', pages: 1 } })]))
    expect(text).toContain('Race-suit-new-design-mockup-1.pdf A4 page · front and back on one page')
    expect(textOf(drawWhere([lineOf({ picture: small('https://files.example.com/l1.png'), mockup: { name: 'm.pdf', pages: 1 } })], 'it'))).toContain('Pagina A4 · fronte e retro su una pagina')
  })

  it('FRONT and BACK side by side in the line’s colour when marked; else the one picture; the strip’s thumb is the front', () => {
    const pair = drawWhere([
      lineOf({ id: 'l-1', picture: small('https://files.example.com/main.png'), pictures: { front: small('https://files.example.com/red-front.png'), back: small('https://files.example.com/red-back.png') } }),
      lineOf({ id: 'l-2', seq: 2, picture: small('https://files.example.com/main-2.png') }),
    ])
    expect(pair).toContain('class="fw-plk-stage is-pair"')
    expect(pair).toContain('src="https://files.example.com/red-front.png"')
    expect(pair).toContain('src="https://files.example.com/red-back.png"')
    expect(textOf(pair)).toMatch(/Front .*Back/)
    expect(pair.indexOf('red-front.png')).toBeLessThan(pair.indexOf('red-back.png'))
    // the stage shows the pair, never the product's main picture beside it
    expect(pair.slice(0, pair.indexOf('fw-plk-cap'))).not.toContain('main.png')
    const one = drawWhere([lineOf({ picture: small('https://files.example.com/main.png'), pictures: null })])
    expect(one).not.toContain('is-pair')
    expect(one).toContain('src="https://files.example.com/main.png"')
    expect(textOf(drawWhere([lineOf({ pictures: { front: small('f.png'), back: null } })], 'it'))).toMatch(/Fronte .*Retro/)
    expect(readFileSync(new URL('./view/overview/LookWhere.tsx', import.meta.url), 'utf8')).toContain("<LinePicture line={pairOf(entry)?.front ? { style: entry.style, picture: entry.pictures?.front ?? null } : entry} size={56} />")
  })

  it('the word "product" in the customer’s words (R6 C12) — never "style" on the order page’s change words', () => {
    const en = CATALOGUE.en['portal-orders']!
    expect(en['change.colourwayHint']).toContain('this product')
    expect(en['ask.colourPick']).toContain('of the product')
    expect(en['lines.col.style']).toBe('Product')
    expect(CATALOGUE.it['portal-orders']!['change.colourwayHint']).toContain('questo prodotto')
  })

  it('brand wall: Brand Beta’s viewer holds nothing of Brand Alpha (made-up names, its own pictures only)', () => {
    const html = drawWhere([lineOf({ style: { code: BRAND_BETA.numbers.style, name: 'Beta jacket' }, pictures: { front: small('https://files.example.com/beta-front.png'), back: small('https://files.example.com/beta-back.png') }, mockup: { name: 'beta-mockup.pdf', pages: 1 } })])
    expect(scanText(html, BRAND_ALPHA)).toEqual([])
  })
})
