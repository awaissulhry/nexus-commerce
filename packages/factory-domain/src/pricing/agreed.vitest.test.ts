import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { askStepBody } from './contracts'
import {
  AGREED_WORDS,
  agreedPriceOf,
  agreedWords,
  DEFAULT_STEP_FROMS,
  isAgreedYear,
  nextStepFrom,
  percentProblem,
  priceProblem,
  priceText,
  samePrice,
  stateOfTyped,
  stepFigures,
  stepOutProblem,
  stepsProblem,
  stepsWithout,
  stepsWithUpTo,
  upToOf,
  wishProblem,
  yearOf,
} from './agreed'

/**
 * owr-s4-2 step 2.1 — the agreed prices' rules, pure (factory-domain pricing/agreed): each rule and its words in English AND Italian,
 * word for word the web's (apps/factory-web messages agreed-prices.json "refused.*"). Written, not run (Owner rule: checks at the end).
 */

const webWords = (locale: 'en' | 'it') => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../apps/factory-web/messages/${locale}/agreed-prices.json`, import.meta.url)), 'utf8')) as { refused: Record<string, unknown> }

describe('a typed price (plSet: more than 0, at most 999,999)', () => {
  it('takes a plain number with at most 6 decimals', () => {
    expect(agreedPriceOf('500')?.toString()).toBe('500')
    expect(agreedPriceOf('12.5')?.toString()).toBe('12.5')
    expect(agreedPriceOf(' 999999 ')?.toString()).toBe('999999')
    expect(agreedPriceOf('0.000001')?.toString()).toBe('0.000001')
  })

  it('refuses 0, a negative, more than 999,999, more than 6 decimals, a sum, words, empty', () => {
    for (const text of ['0', '0.0', '-5', '1000000', '999999.000001', '1.1234567', '=500+20', '500+20', 'abc', '', '1,5', null, undefined]) expect(priceProblem(text as string | null), String(text)).toBe('price')
    expect(priceProblem('480')).toBeNull()
  })

  it('a wish may be empty (price asked), else it is a price', () => {
    expect(wishProblem(null)).toBeNull()
    expect(wishProblem(undefined)).toBeNull()
    expect(wishProblem('330')).toBeNull()
    expect(wishProblem('0')).toBe('wish')
    expect(wishProblem('lots')).toBe('wish')
  })

  it('prices compare as Decimals and are kept without trailing zeros', () => {
    expect(samePrice('420', '420.000000')).toBe(true)
    expect(samePrice('0.1', '0.10')).toBe(true)
    expect(samePrice('420', '420.01')).toBe(false)
    expect(samePrice(null, '1')).toBe(false)
    expect(priceText('420.000000')).toBe('420')
    expect(priceText('12.500000')).toBe('12.5')
    expect(priceText('0.1234567')).toBe('0.123457')
  })
})

describe('the quantity steps (plBreak, plAddTier, plDelTier)', () => {
  it('a year starts with 1 – 50 · 51 – 100 · 101 and more', () => {
    expect([...DEFAULT_STEP_FROMS]).toEqual([1, 51, 101])
    expect(upToOf([1, 51, 101], 0)).toBe(50)
    expect(upToOf([1, 51, 101], 1)).toBe(100)
    expect(upToOf([1, 51, 101], 2)).toBeNull()
    expect(stepFigures(1, 50)).toBe('1 – 50')
    expect(stepFigures(101, null)).toBe('101+')
  })

  it('at least two steps, the first from 1, each next one later', () => {
    expect(stepsProblem([1, 51, 101])).toBeNull()
    expect(stepsProblem([1, 2])).toBeNull()
    expect(stepsProblem([1])).toBe('twoSteps')
    expect(stepsProblem([])).toBe('twoSteps')
    expect(stepsProblem([2, 51])).toBe('step')
    expect(stepsProblem([1, 51, 51])).toBe('step')
    expect(stepsProblem([1, 60, 51])).toBe('step')
    expect(stepsProblem([1, 50.5])).toBe('step')
  })

  it('"up to" a step: more than the step before it and less than the next one (the next step keeps at least one piece)', () => {
    expect(stepsWithUpTo([1, 51, 101], 0, 40)).toEqual({ froms: [1, 41, 101] })
    expect(stepsWithUpTo([1, 51, 101], 1, 150)).toEqual({ froms: [1, 51, 151] })
    expect(stepsWithUpTo([1, 51, 101], 0, 1)).toEqual({ froms: [1, 2, 101] })
    expect(stepsWithUpTo([1, 51, 101], 0, 0)).toEqual({ problem: 'step' })
    expect(stepsWithUpTo([1, 51, 101], 0, 100)).toEqual({ problem: 'step' })
    expect(stepsWithUpTo([1, 51, 101], 0, 99)).toEqual({ froms: [1, 100, 101] })
    expect(stepsWithUpTo([1, 51, 101], 1, 50)).toEqual({ problem: 'step' })
    // The open last step has no "up to".
    expect(stepsWithUpTo([1, 51, 101], 2, 300)).toEqual({ problem: 'step' })
    expect(stepsWithUpTo([1, 51, 101], 0, 40.5)).toEqual({ problem: 'step' })
  })

  it('a new step after the last one: + 50, + 100 from 101 pieces on', () => {
    expect(nextStepFrom([1, 51])).toBe(101)
    expect(nextStepFrom([1, 51, 101])).toBe(201)
    expect(nextStepFrom([1, 51, 101, 201])).toBe(301)
    expect(nextStepFrom([1, 31])).toBe(81)
  })

  it('owr-s4-9 walk 17: the customer adds a step too (the same next quantity); the old refusal is gone; a second press says so in both languages', () => {
    expect(nextStepFrom(DEFAULT_STEP_FROMS)).toBe(201)
    expect(Object.keys(AGREED_WORDS)).not.toContain('portalStep')
    expect(AGREED_WORDS.stepTaken.en).toBe('This quantity step is there already. The prices are read again.')
    expect(AGREED_WORDS.stepTaken.it).toBe('Questo scaglione di quantità c’è già. I prezzi vengono letti di nuovo.')
    // POST /portal/pricing/agreed/steps: the year, and the step the screen drew (1 or more, whole pieces) or none.
    expect(askStepBody.parse({ year: 2027, fromQty: 201 })).toEqual({ year: 2027, fromQty: 201 })
    expect(askStepBody.parse({ year: 2027 })).toEqual({ year: 2027 })
    for (const fromQty of [0, -50, 1.5, '201']) expect(askStepBody.safeParse({ year: 2027, fromQty }).success, String(fromQty)).toBe(false)
    expect(askStepBody.safeParse({ year: 2027, fromQty: 201, price: '1' }).success).toBe(false)
  })

  it('a step out: only while more than two remain, never the open last one; its quantities go to the step after it', () => {
    expect(stepOutProblem(3, 0)).toBeNull()
    expect(stepOutProblem(3, 1)).toBeNull()
    expect(stepOutProblem(3, 2)).toBe('lastStep')
    expect(stepOutProblem(2, 0)).toBe('twoSteps')
    expect(stepsWithout([1, 51, 101], 0)).toEqual([1, 101])
    expect(stepsWithout([1, 51, 101, 201], 1)).toEqual([1, 51, 201])
  })
})

describe('the percent (plBulkPct: a number, not 0; above −100, at most 1000)', () => {
  it('takes 5, -3, +5, 2.5 and the limits', () => {
    for (const pct of ['5', '-3', '2.5', '-99', '-99.5', '1000']) expect(percentProblem(pct), pct).toBeNull()
  })
  it('refuses words and 0 ("percent"), −100 and less or more than 1000 ("percentRange")', () => {
    for (const pct of ['', 'five', '0', '0.0', '5%x', null]) expect(percentProblem(pct as string | null), String(pct)).toBe('percent')
    for (const pct of ['-100', '-150', '1000.01', '5000']) expect(percentProblem(pct), pct).toBe('percentRange')
  })
})

describe('the state of a typed price (plSet / plYes)', () => {
  it('is the factory\'s OFFER, AGREED at once when it is the customer\'s open wish', () => {
    expect(stateOfTyped('480', null)).toBe('OFFER')
    expect(stateOfTyped('480', '470')).toBe('OFFER')
    expect(stateOfTyped('480', '480.00')).toBe('AGREED')
    expect(stateOfTyped('0.30', '0.3')).toBe('AGREED')
  })
  it('the year of a day; the years an agreed price may name', () => {
    expect(yearOf('2027-01-01')).toBe(2027)
    expect(isAgreedYear(2027)).toBe(true)
    expect(isAgreedYear(1999)).toBe(false)
    expect(isAgreedYear(3000)).toBe(false)
    expect(isAgreedYear(2027.5)).toBe(false)
  })
})

describe('the words, in English and Italian', () => {
  it('every refusal has both languages, never empty, never the same sentence twice in one language', () => {
    for (const [key, words] of Object.entries(AGREED_WORDS)) {
      expect(words.en.trim().length, `${key} en`).toBeGreaterThan(0)
      expect(words.it.trim().length, `${key} it`).toBeGreaterThan(0)
      expect(words.it, key).not.toBe(words.en)
    }
    expect(agreedWords('price', 'it')).toBe(AGREED_WORDS.price.it)
    expect(agreedWords('price')).toBe(AGREED_WORDS.price.en)
  })

  it('the refusals the grid shows are word for word the web\'s (messages agreed-prices.json refused.*), both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const refused = webWords(locale).refused
      for (const key of ['price', 'step', 'wish', 'percent', 'percentRange', 'duplicate', 'stale', 'gone'] as const) expect(AGREED_WORDS[key][locale], `${locale} ${key}`).toBe(refused[key])
      const forbidden = refused.forbidden as { office: string; portal: string }
      expect(AGREED_WORDS.forbiddenOffice[locale]).toBe(forbidden.office)
      expect(AGREED_WORDS.forbiddenPortal[locale]).toBe(forbidden.portal)
    }
  })

  it('the money wall: no JavaScript number on money in the rules (no Number( / parseFloat on a price)', () => {
    const source = readFileSync(fileURLToPath(new URL('./agreed.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/parseFloat\(|Number\(/)
  })
})
