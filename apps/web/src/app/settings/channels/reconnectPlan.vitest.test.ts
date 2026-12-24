/** `?reconnect=<account>` — "Sign in again" of the red bar, the bell and the e-mail. */
import { describe, expect, it } from 'vitest'
import { reconnectPlan } from './reconnectPlan'

const account = (data: object) => ({ id: 'a1', channel: 'AMAZON', managedBy: 'oauth', label: 'Main shop', authStatus: 'needs_reauth', region: 'eu', ...data }) as never
const catalogue = [{ key: 'AMAZON_SP', channelType: 'AMAZON', available: true }, { key: 'ETSY', channelType: 'ETSY', available: false }] as never

describe('sign in again', () => {
  it('opens the sign-in of that account, with its region', () => {
    expect(reconnectPlan([account({})], catalogue, 'a1')).toEqual({ start: { key: 'AMAZON_SP', region: 'eu' } })
  })
  it('an old link after the repair opens nothing: it says the account works again', () => {
    expect(reconnectPlan([account({ authStatus: 'connected' })], catalogue, 'a1').notice?.title).toBe('Main shop works again.')
  })
  it('an account that went, or a channel that is not set up here, says so', () => {
    expect(reconnectPlan([], catalogue, 'a1').notice?.title).toMatch('not in this business')
    expect(reconnectPlan([account({ channel: 'ETSY' })], catalogue, 'a1').notice?.title).toMatch('cannot be signed in from here')
  })
})
