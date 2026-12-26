/** A save by a person who did not get every value: keep-hidden.ts. Pure; every name and number is made up. */
import type { FastifyRequest } from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import { hiddenKeys } from './field-filter.js'
import { keepHidden } from './keep-hidden.js'

const as = (...rights: string[]) => ({ __rbacResolved: { isOwner: false, permissions: new Set<string>(rights) } }) as unknown as FastifyRequest
const owner = { __rbacResolved: { isOwner: true, permissions: new Set<string>() } } as unknown as FastifyRequest, blind = as()
const stored = { values: { c1: { top: { biasPct: 50, maxCpcCents: 90 }, rest: { bidCents: 20 } }, c2: { top: { biasPct: 10 } } }, maxCpcCents: 77, name: 'Plan of €5.00', lines: [{ id: 'a', dailyBudget: 7 }, { id: 'b', dailyBudget: 9 }] }
beforeEach(() => { vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1') })
afterEach(() => { vi.unstubAllEnvs() })

describe('a save by a person who did not get every value', () => {
  it('leaves the body alone for who sees all of it, and where nothing is taken out of the answers', () => {
    const body = { values: {} }
    expect(keepHidden(owner, stored, body)).toBe(body); expect(keepHidden(as(FIELDS.financialsView), stored, body)).toBe(body); expect(keepHidden(blind, null, body)).toBe(body)
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '0'); vi.stubEnv('NEXUS_RBAC_MODE', 'shadow'); expect(keepHidden(blind, stored, body)).toBe(body); expect(hiddenKeys(blind)).toBeNull()
  })
  it('keeps what was not sent, and takes everything else as it is sent', () => {
    expect(keepHidden(blind, stored, { values: { c1: { top: { biasPct: 60 }, rest: {} }, c2: { top: { biasPct: 20 } }, c3: { top: { biasPct: 1 } } } }))
      .toEqual({ values: { c1: { top: { biasPct: 60, maxCpcCents: 90 }, rest: { bidCents: 20 } }, c2: { top: { biasPct: 20 } }, c3: { top: { biasPct: 1 } } } })
  })
  it('a part that is taken out goes with all that the person saw of it', () => {
    expect(keepHidden(blind, stored, { values: {} })).toEqual({ values: { c1: { top: { maxCpcCents: 90 }, rest: { bidCents: 20 } } } })
  })
  it('a value that is typed wins; null says nothing, also on top; a key that is not sent is not added', () => {
    expect(keepHidden(blind, stored, { values: { c1: { top: { maxCpcCents: 40 }, rest: { bidCents: null } } } })).toEqual({ values: { c1: { top: { maxCpcCents: 40 }, rest: { bidCents: 20 } } } })
    expect(keepHidden(blind, stored, { maxCpcCents: null, name: 'New' })).toEqual({ name: 'New' }); expect(keepHidden(blind, stored, { maxCpcCents: 5 })).toEqual({ maxCpcCents: 5 })
  })
  it('asks for the one right of each key: who has it, clears the value', () => {
    expect(keepHidden(as(FIELDS.financialsAdspendView), stored, { maxCpcCents: null, values: {} })).toEqual({ maxCpcCents: null, values: {} })
    const extra = { own: FIELDS.financialsMarginsView, both: [FIELDS.financialsAdspendView, FIELDS.financialsRevenueView] } as const
    expect(keepHidden(as(FIELDS.financialsAdspendView), { a: { own: 1, both: 2, seen: 3 } }, { a: {} }, { extra })).toEqual({ a: { own: 1, both: 2 } })
  })
  it('finds a line again by its id, then by what was seen of it, then by its place; a line that was taken out stays out', () => {
    expect(keepHidden(blind, stored, { lines: [{ id: 'b' }, { id: 'c' }] })).toEqual({ lines: [{ id: 'b', dailyBudget: 9 }, { id: 'c' }] })
    const was = { steps: [{ hour: 1, bidCents: 10 }, { hour: 2, bidCents: 20 }, { hour: 3, bidCents: 30 }] }
    expect(keepHidden(blind, was, { steps: [{ hour: 3 }, { hour: 1 }] })).toEqual({ steps: [{ hour: 3, bidCents: 30 }, { hour: 1, bidCents: 10 }] })
    expect(keepHidden(blind, was, { steps: [{ hour: 1 }, { hour: 9 }, { hour: 3 }] })).toEqual({ steps: [{ hour: 1, bidCents: 10 }, { hour: 9, bidCents: 20 }, { hour: 3, bidCents: 30 }] })
    expect(keepHidden(blind, was, { steps: [] })).toEqual({ steps: [] })
  })
  it('puts nothing of the old thing into another kind of thing', () => {
    expect(keepHidden(blind, { action: { type: 'bid_down', bidDeltaPct: -10 } }, { action: { type: 'alert' } })).toEqual({ action: { type: 'alert' } })
    expect(keepHidden(blind, { action: { type: 'bid_down', bidDeltaPct: -10 } }, { action: { type: 'bid_down' } })).toEqual({ action: { type: 'bid_down', bidDeltaPct: -10 } })
  })
  it('a sentence that comes back without its amount stays as it is stored; another one is new', () => {
    const words = (t: string) => t.replace(/€[\d.]+/g, '…')
    expect(keepHidden(blind, stored, { name: 'Plan of …' }, { words })).toEqual({ name: 'Plan of €5.00' })
    expect(keepHidden(blind, stored, { name: 'My plan' }, { words })).toEqual({ name: 'My plan' }); expect(keepHidden(blind, stored, { name: 'Plan of …' })).toEqual({ name: 'Plan of …' })
  })
})
