import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { DEPARTMENT_TONES } from '../department/model'
import { cardToneOf, LIFE_CARD_TONE } from './order-life-tone'

/**
 * owb-fl-lm14 (LF look/S5.md rows 30, 31; P/ui.js lifeTone) — the ONE table of an order's life colour on a head card, for the office's
 * Chains page and the floor's chain alike; neither keeps a copy.
 */

describe('the order\'s life colour (P lifeTone), one table for both doors', () => {
  it('a group tone for every life, as the prototype', () => {
    expect(LIFE_CARD_TONE).toEqual({ DRAFT: 'slate', SENT: 'blue', CONFIRMED: 'emerald', IN_PRODUCTION: 'emerald', READY_TO_SHIP: 'emerald', SHIPPED: 'emerald', AT_OUR_WAREHOUSE: 'slate', DELIVERED: 'emerald', WITHDRAWN: 'red' })
    for (const life of ORDER_LIFE) expect(DEPARTMENT_TONES, life).toContain(LIFE_CARD_TONE[life])
  })

  it('made on a chain: the step\'s department tone (slate when it names none); else the life\'s; no order: none', () => {
    expect(cardToneOf('IN_PRODUCTION', { department: { tone: 'pink' } })).toBe('pink')
    expect(cardToneOf('IN_PRODUCTION', { department: null })).toBe('slate')
    expect(cardToneOf('IN_PRODUCTION', null)).toBe('emerald')
    expect(cardToneOf('CONFIRMED', null)).toBe('emerald')
    expect(cardToneOf('SENT', null)).toBe('blue')
    expect(cardToneOf('WITHDRAWN', null)).toBe('red')
    expect(cardToneOf(null, null)).toBeNull()
    expect(cardToneOf(undefined, null)).toBeNull()
  })

  it('the office and the floor chain models read it from here and keep no copy of the table', () => {
    for (const path of ['../../areas/production/chains/model.ts', '../../floor/chains/model.ts']) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8')
      expect(source, path).toMatch(/import \{ cardToneOf \} from '(\.\.\/)+lib\/order-life-tone\/order-life-tone'/)
      expect(source, path).not.toContain('LIFE_CARD_TONE')
      expect(source, path).not.toMatch(/WITHDRAWN: 'red'/)
    }
  })
})
