import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import type { DeviceInfo } from '../api'
import { looksAgainAfter, NAMES_LOOK_MS, readNames } from './fresh-names'

/** The names of a tablet that was connected before the people were added. Made-up people. */
const device = (names: string[]): DeviceInfo => ({
  device: { id: 'd', name: 'Tablet 1', kind: 'TABLET', station: null },
  site: { id: 's', code: 'A1', name: 'Seed plant' },
  defaultLocale: 'it',
  signIn: { badgeOnly: false },
  operatorSignedIn: false,
  roster: names.map((name) => ({ id: name, displayName: name, locale: 'it' })),
}) as unknown as DeviceInfo
const api = (answer: () => Promise<unknown>) => ({ get: answer }) as unknown as ApiClient

describe('the names come by themselves', () => {
  it('every few seconds while nobody is there to pick, with the page open and a network; a list that stands is never moved under the finger', () => {
    expect(looksAgainAfter({ names: true, people: 0, online: true })).toBe(NAMES_LOOK_MS)
    expect([looksAgainAfter({ names: true, people: 1, online: true }), looksAgainAfter({ names: false, people: 0, online: true }), looksAgainAfter({ names: true, people: 0, online: false })]).toEqual([null, null, null])
    expect(NAMES_LOOK_MS).toBeLessThanOrEqual(10_000)
  })
  it('a new name is taken; the same answer again draws nothing; an answer that did not come, or a tablet that is none any more, changes nothing', async () => {
    const take = vi.fn()
    await readNames(api(async () => device(['Ada Seed'])), device([]), take)
    expect(take.mock.calls.map(([next]) => (next as DeviceInfo).roster.map((one) => one.displayName))).toEqual([['Ada Seed']])
    take.mockClear()
    await readNames(api(async () => device(['Ada Seed'])), device(['Ada Seed']), take)
    await readNames(api(async () => Promise.reject(new Error('no answer'))), device([]), take)
    await readNames(api(async () => ({ device: null, words: 'no device' })), device([]), take)
    expect(take).not.toHaveBeenCalled()
  })
  it('the sign-in page reads them when it opens, and again when the names are opened', () => {
    const page = readFileSync(new URL('./SignIn.tsx', import.meta.url), 'utf8')
    expect(page).toContain("useFreshNames({ api: store.api, device, names: step.kind === 'names', online: store.online, take: store.setDevice })")
  })
})
