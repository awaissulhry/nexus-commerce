import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createApiClient } from '../../../lib/api/client'
import { fetchMyWorkPoll, keptMyMessages, keptWorkList } from './api'
import { listOf } from './model'

/**
 * owr-a-gh-mywork-poll (glitch hunt, lead 43's P1 from S4's speed sweep): My work's poll — every 30 s on every tablet — is ONE read,
 * `GET /production/dispatch/mywork`, where it was three (the station's list, the person's list, the messages: two of them building the
 * site's dispatch world of today on the server). Its parts are what the three reads answer (the API's PG test holds them byte-equal).
 */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const SITE = { id: 's', code: 'A1', name: 'Plant', timeZone: 'Europe/Rome' }
const STATION = { site: SITE, target: { kind: 'STATION', id: 'st', code: 'SEW-01', name: 'SEW-01', line: null, workCentre: null }, asOf: '2026-11-17T08:00:00.000Z', version: null, upcoming: null, next: null, entries: [], words: null }
const MINE = { site: SITE, asOf: '2026-11-17T08:00:00.000Z', day: '2026-11-17', version: null, current: null, next: null, entries: [], words: 'Nothing is assigned to you today.' }
const MESSAGES = { asOf: '2026-11-17T08:00:00.000Z', messages: [{ id: 'm', workOrder: { id: 'w', number: 'WO-1' }, from: 'OFFICE', text: 'The zip is in box 3.', cut: false, at: '2026-11-17T07:55:00.000Z' }] }

describe('owr-a-gh-mywork-poll — My work polls once', () => {
  it('reads GET /production/dispatch/mywork once, and keeps the list and the messages as their own reads did', async () => {
    const urls: string[] = []
    const fetch = async (url: string) => {
      urls.push(url)
      return json(200, { station: STATION, mine: MINE, messages: MESSAGES })
    }
    const api = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
    const answer = await fetchMyWorkPoll(api)
    expect(urls).toEqual(['/api/production/dispatch/mywork'])
    expect(answer.ok).toBe(true)
    if (!answer.ok) return
    expect(answer.value.list).toEqual(listOf(STATION as never, MINE as never))
    expect(answer.value.messages.messages.map((message) => message.text)).toEqual(['The zip is in box 3.'])
    expect(keptWorkList()?.value).toEqual(answer.value.list)
    expect(keptMyMessages()?.value).toEqual(answer.value.messages)
  })

  it('the page polls the one read; the separate messages read stays for a floor note (source)', () => {
    const page = readFileSync(new URL('./MyWork.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const answer = await fetchMyWorkPoll(api)')
    const read = page.slice(page.indexOf('const read = useCallback('), page.indexOf('useEffect(() => {\n    void read(true)'))
    expect(read).not.toContain('readMessages()')
    expect(read).not.toContain('fetchWorkList')
    expect(page).toMatch(/NOTE_MOVES\.has\(change\.type\)\) void readMessages\(\)/)
    expect(readFileSync(new URL('./api.ts', import.meta.url), 'utf8')).not.toContain('export async function fetchWorkList')
  })
})
