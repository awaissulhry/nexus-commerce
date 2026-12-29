import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { BasketRead } from '../api'
import { basketReadsAgainOn, callIsOpen, isTyping, renewGate } from './renew'

/** An open basket page renews itself (./renew.ts): what it reads again on, and what holds it. */

const BASKET = { id: 'basket-1', workOrderId: 'wo-1' }
const change = (type: string, fields: Record<string, unknown> = {}) => ({ type, fields })
const flags = (over: Partial<NonNullable<BasketRead['flags']>>): NonNullable<BasketRead['flags']> => ({ first: false, late: null, problem: null, ask: null, answer: null, ...over })
const call = (state: string) => ({ callId: 'call-1', typeCode: 'ASK_LOGO', state, minutes: 1, escalated: false, withCustomer: false })

describe('what the open basket reads again on', () => {
  it("a call raised or answered, a give changed, Do this first: as the start page and the leader's home", () => {
    for (const type of ['help_call.raised', 'help_call.answered', 'help_call.changed', 'dispatch.assignment_changed', 'production.basket_flag_changed', 'production.basket_late_told']) expect(basketReadsAgainOn(change(type), BASKET), type).toBe(true)
    expect(basketReadsAgainOn(change('thread.message_posted'), BASKET)).toBe(false)
    expect(basketReadsAgainOn(change('stock.changed'), BASKET)).toBe(false)
  })

  it('a change that names another basket, or another work order, is not this one', () => {
    expect(basketReadsAgainOn(change('production.scanned', { workOrderId: 'wo-1', bundleId: 'basket-1' }), BASKET)).toBe(true)
    expect(basketReadsAgainOn(change('production.scanned', { workOrderId: 'wo-1', bundleId: 'basket-2' }), BASKET)).toBe(false)
    expect(basketReadsAgainOn(change('production.scanned', { workOrderId: 'wo-2' }), BASKET)).toBe(false)
    expect(basketReadsAgainOn(change('production.baskets_moved', { workOrderId: 'wo-1', bundleIds: ['basket-2', 'basket-1'] }), BASKET)).toBe(true)
    expect(basketReadsAgainOn(change('production.baskets_moved', { workOrderId: 'wo-1', bundleIds: ['basket-2'] }), BASKET)).toBe(false)
  })

  it('another design of its work: the floor never works from an old one', () => {
    expect(basketReadsAgainOn(change('production.design_on_floor_changed', { workOrderId: 'wo-1' }), BASKET)).toBe(true)
    expect(basketReadsAgainOn(change('production.design_on_floor_changed', { workOrderId: 'wo-2' }), BASKET)).toBe(false)
  })

  it('every 30 seconds only while a call or a question waits', () => {
    expect(callIsOpen(null)).toBe(false)
    expect(callIsOpen(flags({}))).toBe(false)
    expect(callIsOpen(flags({ problem: call('SENT') }))).toBe(true)
    expect(callIsOpen(flags({ ask: call('ON_THE_WAY') }))).toBe(true)
    expect(callIsOpen(flags({ ask: call('SOLVED') }))).toBe(false)
  })
})

describe('never under the hands of the person', () => {
  it('a read that comes while they type waits, and is made once when they are done', () => {
    let held = true
    let reads = 0
    const gate = renewGate({ held: () => held, read: () => void (reads += 1) })
    gate.ask()
    gate.ask()
    expect(reads).toBe(0)
    held = false
    gate.settle()
    gate.settle()
    expect(reads).toBe(1)
    gate.ask()
    expect(reads).toBe(2)
  })

  it('typing: a field, not a button', () => {
    expect(isTyping({ tagName: 'TEXTAREA', isContentEditable: false })).toBe(true)
    expect(isTyping({ tagName: 'INPUT', isContentEditable: false })).toBe(true)
    expect(isTyping({ tagName: 'BUTTON', isContentEditable: false })).toBe(false)
    expect(isTyping(null)).toBe(false)
  })

  it('the page: a renewing read is quiet, waits for an act and an open window, and follows the ticks kept on the phone', () => {
    const page = readFileSync(fileURLToPath(new URL('./BasketPage.tsx', import.meta.url)), 'utf8')
    expect(page).toContain('useRenew({')
    expect(page).toMatch(/const handsFull = busy \|\| /)
    expect(page).toContain('followed(queue, ticksOf(code))')
  })
})
