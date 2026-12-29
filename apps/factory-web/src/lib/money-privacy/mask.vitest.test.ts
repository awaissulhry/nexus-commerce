import { describe, expect, it } from 'vitest'
import { formatBareMoney, formatLegalMoney, formatMoney, formatNumber } from '../i18n/format'
import { MONEY_DOTS, maskText } from './mask'
import { createMaskLedger, MASK_SKIP } from './screen-mask'
import { sums } from '../testing/sums'

/**
 * N18 — the writer ↔ mask contract (the Owner, 2026-12-17: one eye that hides every amount on the screen). The mask reads EXACTLY what
 * the ONE money writer (lib/i18n/format.ts) writes: every amount it can write leaves no digit behind, keeps its currency mark where the
 * writer put it and the words around it; text that is not an amount stays. A writer change the mask cannot read fails here.
 */

const LOCALES = ['en', 'it'] as const
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY'] as const
const VALUES = [0, 5, -5, 12.5, 1080, 4099.2, 18450.5, 1234567.89, 0.0125] as const
const DISPLAYS = [undefined, 'narrowSymbol', 'code'] as const
const NOT_MONEY = 'DDT 2026/001 · 12 pieces · ISO 9001'

/** Every way a screen writes an amount through the writer. */
function written(value: number, currency: string, locale: (typeof LOCALES)[number]): string[] {
  return DISPLAYS.flatMap((currencyDisplay) => [
    formatMoney(value, currency, locale, { currencyDisplay }),
    formatMoney(value, currency, locale, { currencyDisplay, maximumFractionDigits: 4 }), // a unit price's places
    formatLegalMoney(value, currency, locale, { currencyDisplay }),
    formatNumber(value, locale, { style: 'currency', currency, currencyDisplay }),
  ])
}

describe('N18 — every amount the writer writes is masked, its mark kept, the words kept', () => {
  it('the usual marks are known before the page writes any amount (an amount in the server\'s words)', () => {
    // This runs first in a fresh module: nothing was written yet.
    expect(maskText(sums('Total € 4,099.20 due'))).toBe(sums(`Total € ${MONEY_DOTS} due`))
    expect(maskText('Totale 18.450,50\u00a0€ dovuti')).toBe(`Totale ${MONEY_DOTS}\u00a0€ dovuti`)
    expect(maskText('Paid CHF\u00a012.50')).toBe(`Paid CHF\u00a0${MONEY_DOTS}`)
    expect(maskText(sums('Owed US$ 1,080'))).toBe(sums(`Owed US$ ${MONEY_DOTS}`))
  })

  for (const locale of LOCALES) {
    for (const currency of CURRENCIES) {
      it(`${locale} × ${currency}: formatMoney, formatLegalMoney and formatNumber(currency), every display`, () => {
        for (const value of VALUES) {
          for (const amount of written(value, currency, locale)) {
            const masked = maskText(`Total ${amount} due`)
            expect(masked, amount).not.toBeNull()
            expect(masked!, amount).not.toMatch(/\d/)
            expect(masked!.startsWith('Total '), amount).toBe(true)
            expect(masked!.endsWith(' due'), amount).toBe(true)
            expect(masked!, amount).toContain(MONEY_DOTS)
            // ONE fixed mask, whatever the amount's size: the size never leaks.
            expect(masked!.split(MONEY_DOTS).length, amount).toBe(2)
            expect(masked!.length, amount).toBeLessThanOrEqual(`Total  ${MONEY_DOTS} due`.length + 4)
          }
        }
      })
    }
  }

  it('the mark stays where the writer puts it: € ••••, •••• €, CHF ••••; a sign goes with the amount', () => {
    expect(maskText(formatMoney(560, 'EUR', 'en'))).toBe(sums(`€ ${MONEY_DOTS}`))
    expect(maskText(formatMoney(-5, 'EUR', 'en'))).toBe(sums(`€ ${MONEY_DOTS}`))
    expect(maskText(formatMoney(560, 'EUR', 'it'))).toBe(`${MONEY_DOTS}\u00a0€`)
    expect(maskText(formatLegalMoney(-18450.5, 'EUR', 'it'))).toBe(`${MONEY_DOTS}\u00a0€`)
    expect(maskText(formatMoney(12.5, 'CHF', 'en'))).toBe(`CHF\u00a0${MONEY_DOTS}`)
    expect(maskText(formatMoney(1080, 'USD', 'en'))).toBe(sums(`US$ ${MONEY_DOTS}`))
    // a currency outside the usual ones: masked once the writer wrote it (Intl's `XYZ 12.50`, the writer's own fallback `12.50 EURO`)
    expect(maskText(`Owed ${formatMoney(12.5, 'XYZ', 'en')}`)).toBe(`Owed XYZ\u00a0${MONEY_DOTS}`)
    expect(formatMoney(12.5, 'EURO', 'en')).toBe('12.50\u00a0EURO')
    expect(maskText(`Owed ${formatMoney(12.5, 'EURO', 'en')}`)).toBe(`Owed ${MONEY_DOTS}\u00a0EURO`)
  })

  it('a bare amount (a screen that knows no currency) is masked once the writer wrote it; the same digits elsewhere as a weight are not', () => {
    const bare = formatBareMoney(18450, 'en')
    expect(bare).toBe('18,450.00')
    expect(maskText(`Earnings ${bare}`)).toBe(`Earnings ${MONEY_DOTS}`)
    expect(maskText(`Earnings -${bare}`)).toBe(`Earnings ${MONEY_DOTS}`)
    expect(maskText('18,450 kg')).toBeNull()
    expect(formatBareMoney(1200.5, 'it')).toBe('1200,50')
    expect(formatBareMoney(0.0125, 'en', { maximumFractionDigits: 4 })).toBe('0.0125')
  })

  it(`what is not an amount stays: "${NOT_MONEY}", dates, times, order numbers, a percent outside a money figure`, () => {
    for (const text of [NOT_MONEY, '28/10/2026, 14:05', 'SO-2026-0012 · #101 · FIT-0007', 'VAT 22 %', '3 lines, 2 charges', 'EUROPE 12', 'ECHF 5']) expect(maskText(text), text).toBeNull()
  })

  it('inside a fw-money element every figure standing alone is dots (a margin %); codes, dates and times stay', () => {
    expect(maskText('24 % margin · the target is 35,5 %', true)).toBe(`${MONEY_DOTS} % margin · the target is ${MONEY_DOTS} %`)
    expect(maskText('+3.2 points', true)).toBe(`${MONEY_DOTS} points`)
    expect(maskText('BAG-0012 BLK · 28/10/2026 14:05', true)).toBeNull()
    expect(maskText(sums(`€ 260 · 24 %`), true)).toBe(sums(`€ ${MONEY_DOTS} · ${MONEY_DOTS} %`))
  })

  it('never masks its own dots twice; a text with no digit is never touched', () => {
    expect(maskText(sums(`€ ${MONEY_DOTS}`))).toBeNull()
    expect(maskText(`${MONEY_DOTS} %`, true)).toBeNull()
    expect(maskText('Hide amounts')).toBeNull()
  })
})

// ── the screen mask's memory: only nodeValue and two attributes change; Show puts the exact original back ──

interface FakeElement {
  readonly attrs: Map<string, string>
  isConnected: boolean
  closest(selector: string): FakeElement | null
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
}
function element(classes: readonly string[] = [], tag = 'span'): FakeElement {
  const attrs = new Map<string, string>()
  return {
    attrs,
    isConnected: true,
    closest: (selector) => {
      if (selector === MASK_SKIP) return ['input', 'textarea', 'select', 'script', 'style'].includes(tag) ? element() : null
      return classes.some((name) => selector === `.${name}`) ? element() : null
    },
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => void attrs.set(name, value),
  }
}
const textNode = (value: string, parent: FakeElement) => ({ nodeValue: value, parentElement: parent, get isConnected() { return parent.isConnected } })

describe('N18 — the screen mask\'s memory (screen-mask.ts createMaskLedger)', () => {
  it('masks a text node in place and puts the exact original back on Show', () => {
    const ledger = createMaskLedger()
    const original = `Total ${formatMoney(18450.5, 'EUR', 'it')} dovuti`
    const node = textNode(original, element())
    ledger.text(node as unknown as Text)
    expect(node.nodeValue).toBe(`Total ${MONEY_DOTS}\u00a0€ dovuti`)
    ledger.text(node as unknown as Text) // its own dots: never masked twice
    expect(node.nodeValue).toBe(`Total ${MONEY_DOTS}\u00a0€ dovuti`)
    ledger.restore()
    expect(node.nodeValue).toBe(original)
  })

  it('a text the page changed while hidden is masked again and its NEW value comes back; a text the page changed after is left alone', () => {
    const ledger = createMaskLedger()
    const node = textNode(formatMoney(560, 'EUR', 'en'), element())
    ledger.text(node as unknown as Text)
    node.nodeValue = formatMoney(600, 'EUR', 'en') // React wrote a new amount
    ledger.text(node as unknown as Text)
    expect(node.nodeValue).toBe(sums(`€ ${MONEY_DOTS}`))
    const other = textNode(formatMoney(5, 'EUR', 'en'), element())
    ledger.text(other as unknown as Text)
    other.nodeValue = 'Paid' // the page drew something else in its place
    ledger.restore()
    expect(node.nodeValue).toBe(sums('€ 600'))
    expect(other.nodeValue).toBe('Paid')
  })

  it('never reads a field, a script or a style; a fw-money element\'s figures are dots', () => {
    const ledger = createMaskLedger()
    const typed = textNode(formatMoney(560, 'EUR', 'en'), element([], 'textarea'))
    ledger.text(typed as unknown as Text)
    expect(typed.nodeValue).toBe(sums('€ 560'))
    const margin = textNode('24 %', element(['fw-money']))
    ledger.text(margin as unknown as Text)
    expect(margin.nodeValue).toBe(`${MONEY_DOTS} %`)
    const count = textNode('24 pieces', element())
    ledger.text(count as unknown as Text)
    expect(count.nodeValue).toBe('24 pieces')
  })

  it('keeps the amount of a hint that another part of the page writes more around for a moment (whole-text), and hides an amount that comes with it', () => {
    const ledger = createMaskLedger()
    const cell = element()
    const own = `Still ${formatMoney(300, 'EUR', 'en')} to pay`
    cell.setAttribute('title', own)
    ledger.attributes(cell as unknown as Element)
    const dots = cell.getAttribute('title') as string
    cell.setAttribute('title', `The whole name of the order\n${dots}`) // the pointer rests on a cut text
    ledger.attributes(cell as unknown as Element)
    expect(cell.getAttribute('title')).toBe(`The whole name of the order\n${dots}`)
    cell.setAttribute('title', dots) // and leaves
    ledger.attributes(cell as unknown as Element)
    ledger.restore()
    expect(cell.getAttribute('title')).toBe(own)
    const again = createMaskLedger()
    again.attributes(cell as unknown as Element)
    cell.setAttribute('title', `${dots} of ${formatMoney(900, 'EUR', 'en')}`)
    again.attributes(cell as unknown as Element)
    expect(cell.getAttribute('title')).not.toContain('900')
  })

  it('masks a title and an aria-label and puts them back; forgets what left the page', () => {
    const ledger = createMaskLedger()
    const cell = element()
    cell.setAttribute('title', `Unit price ${formatMoney(12.5, 'EUR', 'en')}`)
    cell.setAttribute('aria-label', 'Order 12')
    ledger.attributes(cell as unknown as Element)
    expect(cell.getAttribute('title')).toBe(sums(`Unit price € ${MONEY_DOTS}`))
    expect(cell.getAttribute('aria-label')).toBe('Order 12')
    const gone = element()
    gone.setAttribute('title', formatMoney(5, 'EUR', 'en'))
    ledger.attributes(gone as unknown as Element)
    gone.isConnected = false
    ledger.sweep()
    ledger.restore()
    expect(cell.getAttribute('title')).toBe(sums('Unit price € 12.50'))
    expect(gone.getAttribute('title')).toBe(sums(`€ ${MONEY_DOTS}`)) // forgotten: it is no longer on the page
  })
})
