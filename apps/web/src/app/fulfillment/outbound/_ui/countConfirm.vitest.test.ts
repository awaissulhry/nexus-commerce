/** Outbound v2 CountConfirm (P1 §1b): "<Verb> <n> <noun>?" over a DS Modal; typed DELETE holds the button until typed. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@/design-system/components/useHydrated', () => ({ useHydrated: () => true }))

import { CountConfirm, type CountConfirmProps } from './CountConfirm'
import { CONFIRM_WORDS, capitalFirst, countConfirmHeld, countConfirmLabel, countConfirmTitle } from './countConfirmWords'

const saved: Record<string, unknown> = {}
beforeAll(() => {
  for (const k of ['document', 'getComputedStyle']) saved[k] = (globalThis as Record<string, unknown>)[k]
  ;(globalThis as Record<string, unknown>).document = { body: {}, activeElement: null, documentElement: {}, querySelectorAll: () => [] }
  ;(globalThis as Record<string, unknown>).getComputedStyle = () => ({ getPropertyValue: () => '' })
})
afterAll(() => { for (const [k, v] of Object.entries(saved)) (globalThis as Record<string, unknown>)[k] = v })

const noop = () => {}
const shipments = { one: 'shipment', other: 'shipments' }
const render = (p: Partial<CountConfirmProps>) =>
  renderToStaticMarkup(h(CountConfirm, { open: true, verb: 'cancel', count: 3, noun: shipments, onConfirm: noop, onCancel: noop, ...p }))

describe('orders among them that a person must look at first', () => {
  const waits = { rows: [{ id: 'a', ref: '12-1', why: 'The buyer pressed Cancel on eBay' }, { id: 'b', ref: '#4471', why: 'Check this buyer before you ship' }], onLeaveOut: noop }
  const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*class="([^"]*)"[^>]*>(.*?)<\/button>/g)].map((m) => [m[2].replace(/<[^>]+>/g, ''), /primary/.test(m[1])]).filter(([word]) => word)
  it('🔴 names each one with its reason; "Leave them out" is the main button, "Take them along" stands beside it', () => {
    const out = render({ waits })
    const words = out.replace(/<[^>]+>/g, '')
    expect(words).toContain('2 orders wait for you first')
    expect(words).toContain('12-1 · The buyer pressed Cancel on eBay')
    expect(words).toContain('#4471 · Check this buyer before you ship')
    expect(buttons(out)).toEqual([['Cancel', false], ['Take them along', false], ['Leave them out', true]])
    expect(buttons(render({ waits: { ...waits, rows: waits.rows.slice(1) } })).slice(1)).toEqual([['Take it along', false], ['Leave it out', true]])
  })
  it('none among them: the question as always', () => {
    expect(buttons(render({ waits: { ...waits, rows: [] } }))).toEqual(buttons(render({})))
  })
})

describe('countConfirmWords', () => {
  it('title and button: capital verb, count, noun for the count', () => {
    expect(capitalFirst('cancel')).toBe('Cancel')
    expect(capitalFirst('')).toBe('')
    expect(countConfirmTitle('cancel', 3, shipments)).toBe('Cancel 3 shipments?')
    expect(countConfirmTitle('Delete', 1, shipments)).toBe('Delete 1 shipment?')
    expect(countConfirmTitle('retry', 2, 'upload')).toBe('Retry 2 uploads?')
    expect(countConfirmLabel('cancel', 3, shipments)).toBe('Cancel 3 shipments')
    expect(countConfirmLabel('buy', 3, 'label', { value: 18.6, currency: 'EUR' })).toBe('Buy 3 labels · €18.60')
    expect(countConfirmLabel('buy', 3, 'label', null)).toBe('Buy 3 labels')
  })
  it('held: busy first, then the typed phrase, exact match only', () => {
    expect(countConfirmHeld({})).toBeNull()
    expect(countConfirmHeld({ busy: true })).toBe(CONFIRM_WORDS.busy)
    expect(countConfirmHeld({ busy: true, busyWords: 'Sending…' })).toBe('Sending…')
    expect(countConfirmHeld({ typed: 'DELETE', typedText: '' })).toBe('Type DELETE to confirm')
    expect(countConfirmHeld({ typed: 'DELETE', typedText: 'delete' })).toBe('Type DELETE to confirm')
    expect(countConfirmHeld({ typed: 'DELETE', typedText: 'DELETE ' })).toBe('Type DELETE to confirm')
    expect(countConfirmHeld({ typed: 'DELETE', typedText: 'DELETE' })).toBeNull()
    expect(countConfirmHeld({ busy: true, typed: 'DELETE', typedText: 'DELETE' })).toBe(CONFIRM_WORDS.busy)
  })
})

describe('CountConfirm markup', () => {
  it('closed draws nothing', () => {
    expect(render({ open: false })).toBe('')
  })
  it('title, Cancel then the primary confirm with the count, md size', () => {
    const html = render({})
    expect(html).toContain('Cancel 3 shipments?')
    expect(html).toContain('nds-modal md')
    expect(html).toMatch(/<button type="button" class="nds-btn ?"[^>]*>Cancel<\/button><button type="button" class="nds-btn primary ?">Cancel 3 shipments<\/button>/)
  })
  it('cancelLabel names the keep button when "Cancel" would read as the step ("Keep the batch")', () => {
    expect(render({ verb: 'cancel', count: 1, confirmLabel: 'Cancel batch', cancelLabel: 'Keep the batch' }))
      .toMatch(/>Keep the batch<\/button><button[^>]*>Cancel batch<\/button>/)
  })
  it('with an amount, the price is on the button', () => {
    expect(render({ verb: 'buy', noun: 'label', amount: { value: 18.6, currency: 'EUR' } })).toContain('>Buy 3 labels · €18.60</button>')
  })
  it('C\'s tracking confirm: own title and button, subtitle, a line per row, asides; busy holds with its words', () => {
    const html = render({
      verb: 'send', noun: shipments, title: 'Send tracking for 3 shipments?', confirmLabel: 'Send 3', subtitle: 'Each goes into the queue.',
      lines: ['402-1 · DHL', '402-2 · GLS'], asides: ['A shipment that already has an upload is skipped.'], busy: true, busyWords: 'Sending…',
    })
    expect(html).toContain('Send tracking for 3 shipments?')
    expect(html).toContain('Each goes into the queue.')
    expect(html).toContain('<ul class="nds-grid-confirm-list"><li>402-1 · DHL</li><li>402-2 · GLS</li></ul>')
    expect(html).toContain('<div class="nds-grid-confirm-aside spaced">A shipment that already has an upload is skipped.</div>')
    expect(html).toMatch(/aria-disabled="true"[^>]*aria-description="Sending…"[^>]*>Send 3<\/button>/)
  })
  it('danger tone draws the red button', () => {
    expect(render({ tone: 'danger' })).toContain('class="nds-btn danger"')
  })
  it('typed DELETE: the DS phrase field, the red button held until typed', () => {
    const html = render({ verb: 'delete', typed: 'DELETE' })
    expect(html).toContain('<strong class="nds-confirm-h">DELETE</strong>')
    expect(html).toContain('aria-live="polite"')
    expect(html).toMatch(/class="nds-btn danger"[^>]*aria-disabled="true"[^>]*aria-description="Type DELETE to confirm"[^>]*>Delete 3 shipments<\/button>/)
  })
})
