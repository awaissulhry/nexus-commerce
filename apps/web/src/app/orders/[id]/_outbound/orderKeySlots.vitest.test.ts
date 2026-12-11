/**
 * Outbound v2 (ov2/order-key-slots) — the order page's per-intent key slots never replay an older "done" after the
 * OPPOSITE command succeeded on the same subject. The server (B7) replays a stored result for the same key + body within
 * its receipt window, so a key kept after an unknown answer (Trash, no answer) and sent again after a successful Restore
 * would report "moved to Trash" while the order stays restored. A success forgets the opposite slot's kept key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keyed } from '../OrderDetailClient'
import { sendNoteChange } from './NotesCard'

type Reply = 'lost' | number
let replies: Reply[] = []
let keys: string[] = []

beforeEach(() => {
  replies = []
  keys = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    keys.push(new Headers(init.headers).get('Idempotency-Key') ?? '')
    const next = replies.shift()
    if (next === undefined || next === 'lost') throw new TypeError('Failed to fetch')
    return new Response(JSON.stringify(next < 300 ? { ok: true } : { error: 'no' }), { status: next, headers: { 'Content-Type': 'application/json' } })
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

const trash = (id: string) => keyed(`order-trash:${id}`, '/orders/bulk-soft-delete', { ids: [id] }, 'POST', [`order-restore:${id}`])
const restore = (id: string) => keyed(`order-restore:${id}`, '/orders/bulk-restore', { ids: [id] }, 'POST', [`order-trash:${id}`])
const vat = (id: string, item: string, rate: number) =>
  keyed(`order-item-vat:${id}:${item}:${rate}`, `/orders/${id}/items/${item}/vat`, { rate }, 'PATCH', [`order-item-vat:${id}:${item}:`])

describe('order page key slots after an opposite change', () => {
  it('an unknown Trash keeps its key for the retry (the control)', async () => {
    replies = ['lost', 200]
    expect((await trash('o-control')).unknown).toBe(true)
    await trash('o-control')
    expect(keys[1]).toBe(keys[0])
  })

  it('Trash (no answer) → Restore ok → Trash again sends a NEW key', async () => {
    replies = ['lost', 200, 200]
    expect((await trash('o1')).unknown).toBe(true)
    expect((await restore('o1')).ok).toBe(true)
    await trash('o1')
    expect(keys[2]).not.toBe(keys[0])
  })

  it('Restore (no answer) → Trash ok → Restore again sends a NEW key', async () => {
    replies = ['lost', 200, 200]
    expect((await restore('o2')).unknown).toBe(true)
    expect((await trash('o2')).ok).toBe(true)
    await restore('o2')
    expect(keys[2]).not.toBe(keys[0])
  })

  it('a REFUSED opposite command forgets nothing: the Trash retry still reuses its key', async () => {
    replies = ['lost', 409, 200]
    await trash('o3')
    expect((await restore('o3')).ok).toBe(false)
    await trash('o3')
    expect(keys[2]).toBe(keys[0])
  })

  it('another order keeps its key: Restore ok on o4 does not touch o40', async () => {
    replies = ['lost', 200, 200]
    await trash('o40')
    await restore('o4')
    await trash('o40')
    expect(keys[2]).toBe(keys[0])
  })

  it('VAT 10 (no answer) → VAT 22 ok → VAT 10 again sends a NEW key', async () => {
    replies = ['lost', 200, 200]
    expect((await vat('o5', 'i1', 10)).unknown).toBe(true)
    expect((await vat('o5', 'i1', 22)).ok).toBe(true)
    await vat('o5', 'i1', 10)
    expect(keys[2]).not.toBe(keys[0])
  })

  it('a VAT change on another line keeps this line\'s kept key', async () => {
    replies = ['lost', 200, 200]
    await vat('o6', 'i1', 10)
    await vat('o6', 'i2', 22)
    await vat('o6', 'i1', 10)
    expect(keys[2]).toBe(keys[0])
  })

  it('Pin (no answer) → Unpin ok → Pin again sends a NEW key', async () => {
    replies = ['lost', 200, 200]
    await expect(sendNoteChange('o7', 'n1', 'pin')).rejects.toThrow()
    expect((await sendNoteChange('o7', 'n1', 'unpin')).response.ok).toBe(true)
    await sendNoteChange('o7', 'n1', 'pin')
    expect(keys[2]).not.toBe(keys[0])
  })

  it('Unpin (no answer) → Pin ok → Unpin again sends a NEW key', async () => {
    replies = ['lost', 200, 200]
    await expect(sendNoteChange('o8', 'n1', 'unpin')).rejects.toThrow()
    expect((await sendNoteChange('o8', 'n1', 'pin')).response.ok).toBe(true)
    await sendNoteChange('o8', 'n1', 'unpin')
    expect(keys[2]).not.toBe(keys[0])
  })

  it('a pin of another note keeps this note\'s kept key', async () => {
    replies = ['lost', 200, 200]
    await expect(sendNoteChange('o9', 'n1', 'pin')).rejects.toThrow()
    await sendNoteChange('o9', 'n2', 'unpin')
    await sendNoteChange('o9', 'n1', 'pin')
    expect(keys[2]).toBe(keys[0])
  })
})
