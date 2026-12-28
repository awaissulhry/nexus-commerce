import { describe, expect, it } from 'vitest'
import { oneWord } from '../../bid/rules/bidRulesModel'
import { lineOf } from '../../_rules/RulesList'
import { stopped } from '../waste/fixtures'
import { stoppedOf } from '../waste/stopped'
import { negativePage } from './negativePage'
import { lineSaid, rowOfRule, savedBy, stopped7 } from './rules'
import type { WasteRuleRow } from './ruleTypes'

const set = { portfolios: [], campaigns: [], adGroups: [], counts: { portfolios: 0, campaigns: 0 } }
const rule = (over: Partial<WasteRuleRow> = {}): WasteRuleRow => ({ id: 'r1', kind: 'NEGATE_TERM', source: 'rule', readOnly: false, name: 'Clear waste', sentence: 'x', market: 'IT', mode: { set: 'ASK', acts: 'ASK', heldBy: null, also: [], autoLocked: null }, test: { kind: 'NEGATE_TERM', windowDays: 60, minClicks: 20, cpaMultiple: 1.5 }, scope: { ...set, all: true, product: null, adGroup: null }, changed7d: { ...set, paused: 1, negated: 3 }, last7d: { runs: 7, asks: 2, applied: 1, written: 4, refused: 1, askedByCaps: 1 }, waiting: 2, lastRunAt: null, nextRunAt: null, archived: false, ...over })
const by = (id: string, over = {}) => stoppedOf(stopped({ id: `neg:${id}`, owner: { kind: 'RULE', name: 'Clear waste', id: 'r1' }, ...over }), null)

describe('a rule in the shared list', () => {
  it('says what it does in plain words', () => {
    expect(lineSaid(rule())).toBe('No sale on 20 clicks and 1.5 × what one sale may cost, 60 days: block it')
    expect(lineSaid(rule({ test: null, sentence: 'Sales = €0 · Clicks ≥ 5 → negative exact · 30 d' }))).toBe('Sales none, Clicks at least 5 → block, 30 days')
  })
  it('counts what it stopped, and says what was refused', () => {
    const r = rowOfRule(rule(), null)
    expect(stopped7(r.neg)).toBe(4)
    expect(negativePage.changed(r)).toMatchObject({ n: 4, under: '1 refused', bad: true, title: expect.stringContaining('3 blocks, 1 keyword paused') })
  })
  it('what its stops cost a month before and now: only those that are old enough', () => {
    const halted = [by('1'), by('2', { effect: { ...stopped().effect!, verdict: 'TOO_EARLY', savedCents: null } }), by('3', { owner: { kind: 'PERSON', name: 'You', id: 'u' } })], s = savedBy('r1', halted)!
    expect(s).toMatchObject({ from: 3000, to: Math.round((200 / 37) * 30), stops: 1, early: 1 })
    expect(negativePage.helped(rowOfRule(rule(), halted))).toMatchObject({ good: true, unit: '%', by: -95 })
    expect(savedBy('r1', [by('1'), by('2', { currency: 'GBP', market: 'UK' })])).toBeNull()
    expect(negativePage.helped(rowOfRule(rule(), null))).toBeNull()
  })
  it('the Brain and Harvest stand above the rules and are changed elsewhere', () => {
    const h = rowOfRule(rule({ id: 'harvest', source: 'harvest', readOnly: true, name: 'Harvest (source negatives)' }), null)
    expect([h.kind, h.name, negativePage.locked(h)]).toEqual(['brain', 'Harvest', 'Harvest is set on the page Keyword harvest'])
    expect(negativePage.pick({}, h, 'AUTO')).toEqual({})
    expect(lineOf(negativePage, h, {}, null, null).pending).toBe(false)
  })
  it('a rule that asks by its own switch is on "Ask me"; Auto and Watch would do nothing here, so they are closed and it says where to change that', () => {
    const r = rowOfRule(oneWord(rule({ mode: { set: 'AUTO', acts: 'ASK', asks: true, heldBy: { kind: 'manual', label: 'Rule asks first', reason: '' }, also: [], autoLocked: null } })), null)
    expect(r.mode).toMatchObject({ set: 'ASK', heldBy: null }); expect(['OFF', 'WATCH', 'ASK', 'AUTO'].map((s) => !!negativePage.closed(r, s))).toEqual([false, true, false, true]); expect(negativePage.closed(r, 'AUTO')).toMatch(/Open the rule/)
    expect(negativePage.pick({}, r, 'AUTO')).toEqual({}); expect(negativePage.pick({}, r, 'OFF')).toEqual({ r1: 'OFF' }); expect(negativePage.many([r]).filter((o) => o.heldReason).map((o) => o.value)).toEqual(['WATCH', 'AUTO'])
  })
  it('a yes that can block or pause needs the tick', () => {
    const rows = new Map([['r1', rowOfRule(rule({ mode: { set: 'WATCH', acts: 'WATCH', heldBy: null, also: [], autoLocked: null } }), null)]])
    expect(negativePage.review({ r1: 'ASK' }, rows)[0]).toMatchObject({ raise: true, now: 'Watch', next: 'Ask me' })
    expect(negativePage.review({ r1: 'OFF' }, rows)[0]).toMatchObject({ raise: false })
  })
})
