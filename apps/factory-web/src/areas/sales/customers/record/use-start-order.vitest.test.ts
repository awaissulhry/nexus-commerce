import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { messagesFor } from '../../../../lib/i18n/messages'
import type { UndoAsk } from '../../../../lib/undo/use-undo'
import { useStartOrder } from './use-start-order'

/**
 * "New order" on a customer's page: one press makes ONE draft of this customer and opens its lines; Undo takes it away and goes back. The
 * hook is drawn on the server (no effects run) and the function it gives is called after.
 */

const seen = vi.hoisted(() => ({
  pushed: [] as string[],
  posted: [] as { path: string; body: unknown; key: string }[],
  said: [] as { words: unknown; tone: unknown }[],
  asks: [] as unknown[],
  answer: (async () => ({})) as (path: string) => Promise<unknown>,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (to: string) => seen.pushed.push(to) }) }))
vi.mock('../../../../lib/session/context', () => ({
  useOfficeApi: () => ({
    post: async (path: string, options: { body: unknown; idempotencyKey: string }) => {
      seen.posted.push({ path, body: options.body, key: options.idempotencyKey })
      return seen.answer(path)
    },
  }),
}))
vi.mock('../../../../lib/undo/use-undo', () => ({ useUndo: () => ({ doneWithUndo: (ask: unknown) => (seen.asks.push(ask), { end() {} }) }) }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: (words: ReactNode, tone: unknown) => seen.said.push({ words, tone }) }) }))

const COMPANY = 'company-1'
const ALPHA = { id: 'party-alpha', name: 'Brand Alpha' }

function hook(over: Partial<Parameters<typeof useStartOrder>[0]> = {}) {
  let start: (() => Promise<void>) | null = null
  function Probe() {
    start = useStartOrder({ prefix: '/w/DEMO', companyId: COMPANY, party: ALPHA, ...over })
    return null
  }
  renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['parties']) }, createElement(Probe)))
  return start!
}
const lastAsk = () => seen.asks.at(-1) as UndoAsk

beforeEach(() => {
  seen.pushed = []
  seen.posted = []
  seen.said = []
  seen.asks = []
  seen.answer = async () => ({ request: { id: 'draft-1', version: 1 } })
})

describe('New order on a customer’s page', () => {
  it('one press: the draft of this customer, its lines open at once, and a line that says so with Undo', async () => {
    await hook()()
    expect(seen.posted.map(({ path, body }) => ({ path, body }))).toEqual([{ path: '/sales/order-requests', body: { companyId: COMPANY, partyId: ALPHA.id } }])
    expect(seen.pushed).toEqual(['/w/DEMO/sales/orders/new?draft=draft-1&tab=lines'])
    expect(lastAsk().message).toBe('Type the lines of the draft for Brand Alpha.')
    expect(seen.said).toEqual([])
  })

  it('Undo takes away the draft just made, at its version, and goes back to the customer; a draft with something in it stays, in words', async () => {
    await hook()()
    seen.answer = async () => ({ discarded: true })
    await lastAsk().undo('undo-key', () => undefined)
    expect(seen.posted.at(-1)).toEqual({ path: '/sales/order-requests/draft-1/discard', body: { version: 1 }, key: 'undo-key' })
    expect(seen.pushed.at(-1)).toBe('/w/DEMO/sales/customers/party-alpha')
    expect(lastAsk().refusal!(new ApiError('conflict', 409, 'conflict', 'moved'))).toBe('Something stands in the draft already. Delete it on its own page.')
    expect(lastAsk().refusal!(new Error('else'))).toBeNull()
  })

  it('two quick presses make one draft, also a press while the draft’s page is on its way', async () => {
    const start = hook()
    await Promise.all([start(), start()])
    await start()
    expect(seen.posted).toHaveLength(1)
    expect(seen.pushed).toHaveLength(1)
  })

  it('a lost answer: it says so and stays; the next press asks for the SAME draft (one key)', async () => {
    const start = hook()
    seen.answer = async () => Promise.reject(new Error('no network'))
    await start()
    expect(seen.said).toEqual([{ words: 'The draft was not made. Try again.', tone: 'danger' }])
    expect(seen.pushed).toEqual([])
    seen.answer = async () => ({ request: { id: 'draft-1', version: 1 } })
    await start()
    expect(seen.posted[1]!.key).toBe(seen.posted[0]!.key)
    expect(seen.pushed).toHaveLength(1)
  })

  it('the server’s no is said in its words, and the next press asks anew', async () => {
    const start = hook()
    seen.answer = async () => Promise.reject(new ApiError('conflict', 409, 'conflict', 'Brand Alpha is on hold.'))
    await start()
    expect(seen.said).toEqual([{ words: 'Brand Alpha is on hold.', tone: 'danger' }])
    await start()
    expect(seen.posted[1]!.key).not.toBe(seen.posted[0]!.key)
  })

  it('without a company, or before the customer is read, nothing is made', async () => {
    await hook({ companyId: null })()
    expect(seen.said).toHaveLength(1)
    await hook({ party: null })()
    expect(seen.posted).toEqual([])
    expect(seen.pushed).toEqual([])
  })
})
