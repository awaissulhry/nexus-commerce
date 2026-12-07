import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { undoRollOrKeep, undoTarget } from './api'

/**
 * owr-s5-gh-undo (glitch hunt S5-02, P0): "Undo last roll" names the roll the cutter saw last. Before, the undo carried no roll: kept
 * offline after a roll whose own add the office then refused, it took off the office's last roll — another roll, one that IS spread.
 * Now a row the office holds goes by its id, a roll this tablet kept offline by its code (the office has no id for it yet), and the
 * office refuses NOT_LAST_ROLL when its last roll is another one. A kept roll's undo waits behind the roll in the queue. Made-up data.
 */

const LAY = { lay: { id: 'lay-1' }, rolls: [], spread: { plies: 0, rolls: 0, needed: 24, used: '0' } }

/** The office as the tablet meets it: each answer in turn, every request kept. */
function office(...answers: unknown[]) {
  const sent: { path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  const api = {
    get: async () => ({}),
    request: async (_method: string, path: string, options: { body: Record<string, unknown>; idempotencyKey?: string }) => {
      sent.push({ path, body: options.body, key: options.idempotencyKey })
      return answers.shift()
    },
  } as unknown as ApiClient
  return { api, sent }
}

/** The tablet's queue: what it keeps. */
function keeper() {
  const kept: { kind: string; payload: Record<string, unknown>; clientEventId: string }[] = []
  const queue = {
    enqueue: async (kind: string, payload: Record<string, unknown>, clientEventId: string) => {
      kept.push({ kind, payload, clientEventId })
      return { clientEventId, kind, payload, state: 'waiting' }
    },
  } as never
  return { queue, kept }
}

const OFFICE_ROW = { id: '0193f1d2-0000-7000-8000-000000000004', code: 'DEMO-RL-0004' }
const KEPT_ROW = { id: 'kept:5:DEMO-RL-0005', code: 'DEMO-RL-0005' }

describe('owr-s5-gh-undo (S5-02) — Undo last roll names the roll the cutter saw last', () => {
  it('a row the office holds by its id; a roll kept on this tablet by its code', () => {
    expect(undoTarget(OFFICE_ROW)).toEqual({ layRollId: OFFICE_ROW.id })
    expect(undoTarget(KEPT_ROW)).toEqual({ rollCode: 'DEMO-RL-0005' })
  })

  it('online, a row the office holds: the undo names it; the office answers, nothing is kept', async () => {
    const { api, sent } = office(LAY)
    const { queue, kept } = keeper()
    const answer = await undoRollOrKeep(api, queue, true, 'dev-1', 'lay-1', OFFICE_ROW)
    expect(answer.kept).toBeNull()
    expect(answer.answer?.ok).toBe(true)
    expect(sent).toEqual([{ path: '/production/lays/lay-1/rolls/undo', body: { layRollId: OFFICE_ROW.id }, key: expect.stringMatching(/^dev-1\./) }])
    expect(kept).toEqual([])
  })

  it('offline, a row the office holds: kept with its id', async () => {
    const { api, sent } = office()
    const { queue, kept } = keeper()
    const answer = await undoRollOrKeep(api, queue, false, 'dev-1', 'lay-1', OFFICE_ROW)
    expect(answer.answer).toBeNull()
    expect(sent).toEqual([])
    expect(kept).toEqual([{ kind: 'production.lay.undo', payload: { layId: 'lay-1', layRollId: OFFICE_ROW.id }, clientEventId: expect.any(String) }])
  })

  it('a roll kept on this tablet: its undo waits behind it in the queue (even online) and names it by its code', async () => {
    const { api, sent } = office()
    const { queue, kept } = keeper()
    const answer = await undoRollOrKeep(api, queue, true, 'dev-1', 'lay-1', KEPT_ROW)
    expect(answer.answer).toBeNull()
    expect(sent).toEqual([])
    expect(kept).toEqual([{ kind: 'production.lay.undo', payload: { layId: 'lay-1', rollCode: 'DEMO-RL-0005' }, clientEventId: expect.any(String) }])
  })

  it('the screen sends the last row it shows, and reads the lay again when the office refuses NOT_LAST_ROLL', () => {
    const source = readFileSync(new URL('./FabricCut.tsx', import.meta.url), 'utf8')
    expect(source).toContain('undoRollOrKeep(api, queue, online, deviceId, lay.lay.id, last)')
    expect(source).toMatch(/problem\.code === 'NOT_LAST_ROLL'\) \{\s+const fresh = await layOf\(lay\.lay\.id\)/)
  })
})
