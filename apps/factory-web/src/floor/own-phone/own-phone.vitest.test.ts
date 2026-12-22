import { describe, expect, it } from 'vitest'
import { OWN_PHONE_PIN_ISSUE } from '@nexus/factory-domain/auth/floor/session'
import type { ApiClient } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { FLOOR_LOCALES } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { ownPersonOf } from '../model'
import { asksOwnPhonePin, PinGate, withPinGate } from './pin-gate'

/** A person's own phone: whose it is, and the PIN before "do it anyway" (one window for every screen). */

const pinFirst = () => new ApiError('step_up', 403, 'forbidden', 'Enter your PIN first.', null, [{ path: 'stepUp', message: 'Required.' }, { path: OWN_PHONE_PIN_ISSUE, message: 'PIN' }])
const signature = () => new ApiError('step_up', 403, 'forbidden', 'Enter your PIN first.', null, [{ path: 'stepUp', message: 'Required.' }])

function fakeApi(answers: (() => unknown)[]) {
  const calls: { path: string; options: unknown }[] = []
  const post = async (path: string, options?: unknown) => {
    calls.push({ path, options })
    const value = answers.shift()!()
    if (value instanceof Error) throw value
    return value
  }
  const api = { request: (_method: string, path: string, options?: unknown) => post(path, options), get: post, post, bytes: async () => new Uint8Array() } as unknown as ApiClient
  return { api, calls }
}

describe('whose own phone it is', () => {
  const ada = { id: 'w1', displayName: 'Ada' }
  it('only a phone with one person; a tablet, or a person with no PIN yet, asks as before', () => {
    expect(ownPersonOf({ device: { mode: 'PHONE' }, roster: [ada] })).toEqual({ id: 'w1', name: 'Ada' })
    expect(ownPersonOf({ device: { mode: 'STATION' }, roster: [ada] })).toBeNull()
    expect(ownPersonOf({ device: { mode: 'PHONE' }, roster: [] })).toBeNull()
    expect(ownPersonOf(null)).toBeNull()
  })
})

describe('the PIN before "do it anyway" on an own phone', () => {
  it('asks once, then sends the very same request again', async () => {
    const gate = new PinGate()
    const { api, calls } = fakeApi([pinFirst, () => 'done'])
    const options = { body: { override: { reason: 'Made-up reason', codes: ['QUALITY_HOLD'] } }, idempotencyKey: 'key-1' }
    const answer = withPinGate(api, gate).post('/production/baskets/b/pass', options as never)
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(gate.getSnapshot().open).toBe(true)
    gate.answer(true)
    expect(await answer).toBe('done')
    expect(calls).toEqual([{ path: '/production/baskets/b/pass', options }, { path: '/production/baskets/b/pass', options }])
    expect(gate.getSnapshot().open).toBe(false)
  })

  it('left without a PIN: the page gets the refusal, nothing is sent again', async () => {
    const gate = new PinGate()
    const { api, calls } = fakeApi([pinFirst])
    const answer = withPinGate(api, gate).post('/production/scans')
    const refused = expect(answer).rejects.toMatchObject({ kind: 'step_up' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    gate.answer(false)
    await refused
    expect(calls).toHaveLength(1)
  })

  it("a signature's own PIN step stays the page's, and any other answer passes through", async () => {
    const gate = new PinGate()
    const { api } = fakeApi([signature, () => 'read'])
    await expect(withPinGate(api, gate).post('/quality/sign')).rejects.toMatchObject({ kind: 'step_up' })
    expect(gate.getSnapshot().open).toBe(false)
    expect(await withPinGate(api, gate).get('/floor/me')).toBe('read')
    expect([asksOwnPhonePin(pinFirst()), asksOwnPhonePin(signature()), asksOwnPhonePin(new Error('x'))]).toEqual([true, false, false])
  })

  it('has its words in every floor language', () => {
    const keys = Object.keys(messagesFor('en', ['floor-phone'])['floor-phone']!)
    for (const locale of FLOOR_LOCALES) for (const key of keys) expect(messagesFor(locale, ['floor-phone'])['floor-phone']?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
