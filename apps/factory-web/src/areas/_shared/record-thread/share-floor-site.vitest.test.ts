import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { FloorSiteHeld, shareWithParty } from './api'

/**
 * owr-s1-20 (S2's find, LF2/shared-asks.md 2026-12-01; the same fault S4 found in S2's file windows): the dock's "Share N" sent no
 * `floorSiteId` for a file that keeps FLOOR, so PUT /files/:id/visibility refused the whole act (the server asks the site whenever FLOOR
 * is in). The share now names the order's floor site by S2's ONE rule (`floorSiteFor` / `visibilityTo`, owr-s2-38), never a copy.
 */
type Sent = { method: string; path: string; body: Record<string, unknown> }
function clientThatKeeps(sent: Sent[]): ApiClient {
  const request = async (method: string, path: string, options: { body: Record<string, unknown> }) => {
    sent.push({ method, path, body: options.body })
    return { file: { id: 'f1', version: 2, visibility: options.body.visibility } }
  }
  return { request } as unknown as ApiClient
}

describe('owr-s1-20 — "Share with the customer" names the floor site of a file that keeps the floor', () => {
  it('a file on the floor: the customer is added, the floor stays, and the order\'s floor site goes with it', async () => {
    const sent: Sent[] = []
    await shareWithParty(clientThatKeeps(sent), { id: 'f1', version: 1, visibility: ['OFFICE', 'FLOOR'] }, 'party-1', 'site-1')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.method).toBe('PUT')
    expect(sent[0]?.path).toBe('/files/f1/visibility')
    expect(sent[0]?.body).toEqual({ visibility: ['OFFICE', 'FLOOR', 'PARTNER'], partyId: 'party-1', floorSiteId: 'site-1', version: 1 })
  })
  it('a file not on the floor: no floor site is sent (as before)', async () => {
    const sent: Sent[] = []
    await shareWithParty(clientThatKeeps(sent), { id: 'f1', version: 3, visibility: ['OFFICE'] }, 'party-1', 'site-1')
    expect(sent[0]?.body).toEqual({ visibility: ['OFFICE', 'PARTNER'], partyId: 'party-1', version: 3 })
  })
  it('a file on the floor while the order has no ONE floor site: nothing is sent (never a refused act)', async () => {
    const sent: Sent[] = []
    await expect(shareWithParty(clientThatKeeps(sent), { id: 'f1', version: 1, visibility: ['OFFICE', 'FLOOR'] }, 'party-1', null)).rejects.toBeInstanceOf(FloorSiteHeld)
    expect(sent).toHaveLength(0)
  })
  it('the bulk "Share N" checks every chosen file first (nothing half shared) and passes the site; the dock gives its record\'s site', () => {
    const acts = readFileSync(new URL('./use-file-acts.ts', import.meta.url), 'utf8')
    expect(acts).toContain("if (action === 'share' && raw.some((file) => !floorSiteFor(visibilityTo(file.visibility, 'CUSTOMER'), site))) {")
    expect(acts).toContain("notify({ ns: 'record-thread-files-view', key: 'acts.problem.floorSite', tone: 'warning' })")
    expect(acts).toContain("if (action === 'share' && partyId) await shareWithParty(api, file, partyId, site)")
    const dock = readFileSync(new URL('./DockedOfficeThread.tsx', import.meta.url), 'utf8')
    expect(dock).toContain('floorSiteId: host.record.siteId ?? null,')
    // ONE rule: the share reuses S2's, it does not write its own
    const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
    expect(api).toContain("import { floorSiteFor, visibilityTo } from '../../../lib/record-thread/files-view/model'")
    expect(api).not.toContain("[...new Set(['OFFICE', ...file.visibility, 'PARTNER'])]")
  })
})
