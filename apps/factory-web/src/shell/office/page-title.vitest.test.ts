import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionLoad } from '../../lib/session/server'

/** Glitch hunt gh-b-16 (B28): an office tab names its page in the person's own language, as the office layout speaks. */

const state = vi.hoisted(() => ({ load: { kind: 'signed_out' } as unknown, cookie: undefined as string | undefined }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'factory_locale' && state.cookie !== undefined ? { name, value: state.cookie } : undefined) }),
  headers: async () => new Headers(),
}))
vi.mock('../../lib/session/server', () => ({ loadOfficeSession: async () => state.load }))

const { officePersonLocale, officeTitle } = await import('./page-title')

const signedIn = (locale: string): SessionLoad => ({ kind: 'signed_in', session: { user: { locale } } } as unknown as SessionLoad)

afterEach(() => {
  state.load = { kind: 'signed_out' }
  state.cookie = undefined
})

describe('officeTitle — the office person\'s own language', () => {
  it('the person\'s language, whatever the cookie says', async () => {
    state.cookie = 'it'
    state.load = signedIn('en')
    expect(await officeTitle('shell:nav.home.today')()).toEqual({ title: 'Today · Nexus Factory' })
    state.cookie = 'en'
    state.load = signedIn('it')
    expect(await officeTitle('shell:nav.home.today')()).toEqual({ title: `${(await import('../../lib/i18n/messages')).CATALOGUE.it.shell!['nav.home.today']} · Nexus Factory` })
  })

  it('a language the office does not speak is Italian, as the office layout says it (pickLocale)', async () => {
    state.cookie = 'en'
    state.load = signedIn('de')
    expect(await officePersonLocale()).toBe('it')
  })

  it('nobody signed in (or the API away): the request\'s language, as the root layout', async () => {
    state.cookie = 'en'
    expect(await officePersonLocale()).toBeNull()
    expect(await officeTitle('shell:nav.home.today')()).toEqual({ title: 'Today · Nexus Factory' })
    state.load = { kind: 'unavailable', code: 'api_down', requestId: null }
    state.cookie = undefined
    expect(await officeTitle('shell:topbar.profile')()).toEqual({ title: 'Il mio profilo · Nexus Factory' })
  })
})
