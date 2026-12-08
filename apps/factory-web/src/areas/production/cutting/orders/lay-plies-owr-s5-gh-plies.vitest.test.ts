import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { messagesFor } from '../../../../lib/i18n/messages'
import { rightRef } from '../../../../lib/i18n/rights'
import { changeLayPlies, type CutOrderRecord } from './api'
import { ordersCanAs, RECORD, RECORD_PLANNED, RECORD_RELEASED } from './demo/fixtures'
import { ORDERS_NAMESPACE, pliesHeld, pliesOnRolls } from './model'

/**
 * owr-s5-gh-plies (glitch hunt S5-05; the lead's pick 2): "Change plies…" on a lay's ⋯ — the plies one lay plans while the cut order is
 * released or being cut and the lay is planned or being spread, with the reason. The table's LAY_FULL now says to ask for it. Made-up data.
 */

const manager = ordersCanAs('manager')
const supervisor = ordersCanAs('supervisor')
const [LAY_1, LAY_2] = RECORD.lays as [CutOrderRecord['lays'][number], CutOrderRecord['lays'][number]]

describe('owr-s5-gh-plies (S5-05) — Change plies…', () => {
  it('is held with why: the right, the cut order released or being cut, the lay planned or being spread, busy', () => {
    expect(pliesHeld(RECORD, LAY_2, manager, false)).toBeNull()
    expect(pliesHeld(RECORD_RELEASED, RECORD_RELEASED.lays[1]!, manager, false)).toBeNull()
    expect(pliesHeld(RECORD, { ...LAY_2, status: 'SPREADING' }, manager, false)).toBeNull()
    expect(pliesHeld(RECORD, LAY_2, supervisor, false)).toEqual({ key: 'held.permission', params: { right: rightRef('production.cutorders.manage') } })
    expect(pliesHeld(RECORD_PLANNED, RECORD_PLANNED.lays[1]!, manager, false)).toEqual({ key: 'held.plies.status' })
    expect(pliesHeld(RECORD, LAY_1, manager, false)).toEqual({ key: 'held.plies.counted', params: { seq: 1 } })
    expect(pliesHeld(RECORD, LAY_2, manager, true)).toEqual({ key: 'held.busy' })
  })

  it('never below what its rolls give', () => {
    expect(pliesOnRolls(LAY_2)).toBe(LAY_2.rolls.reduce((sum, roll) => sum + roll.plies, 0))
    expect(pliesOnRolls({ rolls: [] })).toBe(0)
  })

  it('the call: the cut order’s version, the lay, the plies and the reason, one key', async () => {
    const sent: { path: string; body: unknown; key: string | undefined }[] = []
    const api = { post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => (sent.push({ path, body: options.body, key: options.idempotencyKey }), RECORD) } as unknown as ApiClient
    await changeLayPlies(api, 'co-1', 'lay-2', { version: 7, plies: 25, reason: 'One ply for spares' }, 'key-1')
    expect(sent).toEqual([{ path: '/production/cut-orders/co-1/lays/lay-2/plies', body: { version: 7, plies: 25, reason: 'One ply for spares' }, key: 'key-1' }])
  })

  it('every new word is there in Italian and English, and the table says to ask for it', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, [ORDERS_NAMESPACE, 'floor-fabriccut'])
      for (const key of ['lays.changePlies', 'plies.title', 'plies.body', 'plies.field', 'plies.go', 'plies.same', 'held.plies.status', 'held.plies.counted', 'notice.pliesChanged', 'refusal.PLIES_IN_PLANNING', 'refusal.PLIES_COUNTED', 'refusal.PLIES_BELOW_ROLLS']) {
        expect(words[ORDERS_NAMESPACE]![key], `${locale} ${key}`).toBeTruthy()
      }
      expect(words['floor-fabriccut']!['refusal.LAY_FULL.fix'], locale).toMatch(/Change plies|Cambia strati/)
    }
  })
})
