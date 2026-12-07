import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { MARCO } from '../book/fixtures'
import { readBookChoices } from './book-doors'

/**
 * Glitch hunt C13 (2026-12-07, BASE's page sweep): a brand that has not accepted the book's agreement opened Orders (the list, an order,
 * New order) and every open asked GET /portal/brand-book → 409 `refusal/BOOK_NOT_ACCEPTED`. Now the agreement is read first (the one
 * book route open before acceptance, as the book's own page does), and the book only once it is accepted. Made-up names only.
 */

const AGREEMENT = { textVersion: 'placeholder-2026-11-30', textKey: 'brandBook.agreement.placeholder', final: false, acceptedAt: null, acceptedByName: null, mayAccept: true }
const BOOK = { customers: [MARCO], free: [], may: { manage: true, money: false } }

/** A client that answers by path and records each call; `refuse` makes that path fail. */
function client(accepted: boolean, refuse: string | null = null) {
  const calls: string[] = []
  const reply = async (path: string) => {
    calls.push(path)
    if (path === refuse) throw new ApiError('conflict', 409, 'conflict', 'Refused.', null, [])
    if (path === '/portal/brand-book/agreement') return { ...AGREEMENT, accepted } as never
    if (path === '/portal/brand-book') return BOOK as never
    throw new Error(`unexpected ${path}`)
  }
  const api = {
    request: (_method: string, path: string) => reply(path),
    get: (path: string) => reply(path),
    post: (path: string) => reply(path),
    bytes: async () => new Uint8Array([1]),
  } as unknown as ApiClient
  return { api, calls }
}

describe('the Orders pages never ask a book the brand has not opened', () => {
  it('not accepted: shut, and the book itself is never asked (no 409)', async () => {
    const { api, calls } = client(false)
    expect(await readBookChoices(api)).toEqual({ state: 'closed', choices: [], manage: false })
    expect(calls).toEqual(['/portal/brand-book/agreement'])
  })

  it('accepted: the book’s customers for the select', async () => {
    const { api, calls } = client(true)
    expect(await readBookChoices(api)).toEqual({ state: 'ready', choices: [{ id: MARCO.id, name: MARCO.name }], manage: true })
    expect(calls).toEqual(['/portal/brand-book/agreement', '/portal/brand-book'])
  })

  it('a refused read (no right, offline): shut, calm', async () => {
    expect((await readBookChoices(client(true, '/portal/brand-book/agreement').api)).state).toBe('closed')
    expect((await readBookChoices(client(true, '/portal/brand-book').api)).state).toBe('closed')
  })

  it('the hook reads through it', () => {
    const source = readFileSync(new URL('./book-doors.ts', import.meta.url), 'utf8')
    const hook = source.slice(source.indexOf('export function useBookChoices('))
    expect(hook).toContain('readBookChoices(api, controller.signal)')
    expect(hook.slice(0, hook.indexOf('\n}\n'))).not.toContain('fetchBook(')
  })
})
