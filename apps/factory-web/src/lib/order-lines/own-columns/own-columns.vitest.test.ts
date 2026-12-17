import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../../i18n/messages'
import { render, textOf } from '../../record-thread/parts/testing'
import type { OwnColumn } from '../schema'
import { ORDER_LINES_NS } from '../words'
import { ownChipsOf } from './OwnChips'
import { OwnColumnsBody, type OwnColumnsWindowModel } from './OwnColumnsWindow'
import { choicesOf, newColumnProblem, OWN_COLUMNS_MAX, roomForColumn, switchOff } from './rules'

/** owb-po3.3 — "Columns of your own": the rules and their refusals, the chips (2, then "+ n"), the window, every word in en AND it. */

const t = (locale: 'en' | 'it') => createTranslator(locale, CATALOGUE[locale][ORDER_LINES_NS] ?? {})
const COLUMNS: OwnColumn[] = [
  { id: 'c-sizing', name: 'Sizing', kind: 'CHOICE', choices: ['Standard size', 'Made to measure'], closed: false, version: 1 },
  { id: 'c-remake', name: 'Remake', kind: 'YES_NO', choices: [], closed: false, version: 1 },
  { id: 'c-comment', name: 'Comment', kind: 'TEXT', choices: [], closed: false, version: 1 },
]
const VALUES = { 'c-sizing': 'Made to measure', 'c-remake': true, 'c-comment': 'Rider 19 wants the collar 1 cm lower.' }

describe('columns of your own', () => {
  const open = (name: string, over: Partial<(typeof COLUMNS)[number]> = {}) => ({ id: name, name, kind: 'TEXT' as const, choices: [], closed: false, version: 1, ...over })

  it('the rules, in words: a name · ≤ 40 · a fixed column’s name (EN + IT) · the same name twice (case-free) · a choice needs two', () => {
    expect(newColumnProblem({ name: ' ', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.name')
    expect(newColumnProblem({ name: 'x'.repeat(41), kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.long')
    expect(newColumnProblem({ name: 'Material', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.fixed')
    expect(newColumnProblem({ name: 'Taglie', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.fixed')
    expect(newColumnProblem({ name: 'sizing', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.twice')
    expect(newColumnProblem({ name: 'sizing', kind: 'TEXT', choices: '' }, [open('Sizing', { closed: true })])).toBeNull()
    expect(newColumnProblem({ name: 'Team', kind: 'CHOICE', choices: 'Home, home' }, COLUMNS)).toBe('own.refused.choices')
    expect(choicesOf('Home, Away, home, , Third')).toEqual(['Home', 'Away', 'Third'])
  })

  it('at most 8 on one order; a column with a value asks before it goes off; the others go at once', () => {
    expect(roomForColumn(Array.from({ length: OWN_COLUMNS_MAX }, (_, index) => `c${index}`))).toBe(false)
    expect(roomForColumn(['c1'])).toBe(true)
    expect(switchOff('c-comment', { 'l-1': { 'c-comment': { value: 'Lower collar' } } })).toBe('ask')
    expect(switchOff('c-comment', { 'l-1': { 'c-comment': { value: null } } })).toBe('go')
  })

  it('chips: two, then "+ n" with the rest in the tip; a Yes reads the column’s name; a text its name; the same fact once', () => {
    const tr = t('en')
    const { chips, more } = ownChipsOf(COLUMNS, [VALUES, VALUES], tr, 'en')
    expect(chips.map((chip) => chip.words)).toEqual(['Made to measure', 'Remake'])
    expect(more).toEqual({ count: 1, tip: 'Comment: Rider 19 wants the collar 1 cm lower.' })
    expect(ownChipsOf(COLUMNS, [{ 'c-remake': false }], tr, 'en').chips).toEqual([])
  })

  it('the window: your columns on or off, the quick ones, a new one with its kinds; the office reads the customer’s words', () => {
    const win: OwnColumnsWindowModel = { open: true, door: 'portal', columns: COLUMNS, used: ['c-sizing'], values: {}, busy: false, refused: null, writeHeld: null }
    const html = textOf(render(createElement(OwnColumnsBody, { model: win, actions: { onClose: () => undefined } })))
    expect(html).toContain('Your columns — switch one on for this order')
    expect(html).toContain('Name on the piece')
    expect(html).not.toMatch(/Often used.*\bSizing\b.*A new column/) // a quick one the customer already has is not offered again
    for (const kind of ['Text', 'Yes / No', 'Choice', 'Number', 'Date']) expect(html).toContain(kind)
    const office = textOf(render(createElement(OwnColumnsBody, { model: { ...win, door: 'office' }, actions: { onClose: () => undefined } }), 'it'))
    expect(office).toContain('Le colonne del cliente — attivane una per questo ordine')
  })

  it('every word in en AND it, with the same placeholders', () => {
    const en = CATALOGUE.en[ORDER_LINES_NS]!
    const it = CATALOGUE.it[ORDER_LINES_NS]!
    expect(Object.keys(it).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(en)) expect((it[key]!.match(/\{\w+\}/g) ?? []).sort(), key).toEqual((en[key]!.match(/\{\w+\}/g) ?? []).sort())
  })
})
