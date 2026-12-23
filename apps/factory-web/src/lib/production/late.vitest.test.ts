import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { card } from '../../areas/production/baskets/fixtures'
import { isLate } from '../../areas/production/baskets/model'
import { BasketCard } from '../../areas/production/baskets/view/BasketCard'
import { LOCALES, type Locale } from '../i18n/locales'
import { CATALOGUE } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { lateKeyOf, lateOfRisk } from './late'
import { healthView } from './model'

/** "Late" names which of the two it is: the promised day is over, or the floor says it will be. */

describe('the word "late"', () => {
  const said = (lateBy: { why: 'DAY_OVER' | 'FLOOR_SAYS'; days: number } | null, locale: Locale = 'en') => textOf(render(createElement(BasketCard, { card: card({ lateBy }), ready: false, onOpen: () => undefined }), locale))

  it('a basket card says the days over, or what the floor says; one that is on time says neither', () => {
    expect(said({ why: 'DAY_OVER', days: 4 })).toContain('4 days late')
    expect(said({ why: 'FLOOR_SAYS', days: 2 })).toContain('will be late: 2 days')
    expect(said({ why: 'DAY_OVER', days: 1 }, 'it')).toContain('1 giorno di ritardo')
    expect(said(null)).not.toMatch(/days? late|will be late/)
    expect([isLate(card({ lateBy: null })), isLate(card({ lateBy: { why: 'DAY_OVER', days: 1 } }))]).toEqual([false, true])
  })

  it('a work order: its day that is over goes first, then the floor; at risk is not late', () => {
    expect(lateOfRisk({ state: 'LATE', daysLate: 4, floorSays: 2 })).toEqual({ why: 'DAY_OVER', days: 4 })
    expect(lateOfRisk({ state: 'LATE', daysLate: null, floorSays: 2 })).toEqual({ why: 'FLOOR_SAYS', days: 2 })
    expect(lateOfRisk({ state: 'AT_RISK', daysLate: null, floorSays: 2 })).toBeNull()
    expect(lateOfRisk(null)).toBeNull()
  })

  it('the health chip says it to the office; the customer reads "Late" and never the floor\'s word', () => {
    const input = { computed: 'LATE' as const, daysLate: null, floorSays: 2 }
    const office = healthView('office', input)
    const customer = healthView('customer', input)
    expect(office === 'unknown' ? null : office.words).toMatchObject({ key: 'parts.health.floorSays', params: { count: 2 } })
    expect(customer === 'unknown' ? null : customer.words).toMatchObject({ key: 'parts.health.LATE' })
  })

  it('every page that says it has both words, in both languages', () => {
    for (const locale of LOCALES) {
      for (const [catalogue, at] of [['production-baskets', 'card'], ['teams-board', 'card'], ['production', 'late']] as const) {
        for (const why of ['DAY_OVER', 'FLOOR_SAYS'] as const) for (const form of ['one', 'other']) expect(CATALOGUE[locale][catalogue]?.[`${lateKeyOf(at, { why, days: 1 })}_${form}`], `${locale} ${catalogue} ${why} ${form}`).toBeTruthy()
      }
    }
  })
})
