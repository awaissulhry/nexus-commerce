/** Settings › Data and privacy in its new build (25 December 2026): the page says only what the server does. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { changedKeys, consentWords, daysProblem, DOCUMENTS, DOES_NOTHING, draftOf, exportState, hangsWords, NO_EFFECT, sizeWords, WORKS, type ExportRow, type Retention } from './privacyModel'

const NOW = new Date('2026-12-25T09:00:00Z')
const API = join(__dirname, '../../../../../api/src')
const row = (more: Partial<ExportRow> = {}): ExportRow => ({ id: 'e1', status: 'COMPLETED', bytes: 2_400_000, expiresAt: '2026-12-31T09:00:00Z', downloadUrl: '/api/x', error: null, createdAt: '2026-12-24T09:00:00Z', completedAt: null, ...more })

describe('a copy of the data', () => {
  it('is ready, too old, on its way, or did not work', () => {
    expect(exportState(row(), NOW)).toEqual({ label: 'Ready', tone: 'success', canLoad: true, words: 'Made yesterday 10:00 · 2.3 MB · can be loaded until 31 Dec 2026' })
    expect(exportState(row({ expiresAt: '2026-12-25T08:00:00Z' }), NOW)).toMatchObject({ label: 'Too old', canLoad: false })
    expect(exportState(row({ status: 'RUNNING' }), NOW)).toMatchObject({ label: 'Is being made', canLoad: false })
    expect(exportState(row({ status: 'FAILED', error: 'No room.' }), NOW)).toMatchObject({ canLoad: false, words: 'Made yesterday 10:00: No room.' })
    expect([sizeWords(10), sizeWords(900_000)]).toEqual(['1 KB', '879 KB'])
  })
  it('says the limits that the server really has', () => {
    const dump = readFileSync(join(API, 'routes/settings-privacy.routes.ts'), 'utf8')
    for (const limit of ['take: 10_000', 'take: 20_000', 'take: 5_000']) expect(dump).toContain(limit)
  })
})
describe('how long things are kept', () => {
  const r: Retention = { policies: { loginEvents: 180, webhookEvents: 90, exports: 7, orders: 2555, auditLog: 730, stockLogs: 365 }, floors: {}, ceilings: {}, defaults: { loginEvents: 180, webhookEvents: 90, exports: 7 } }
  it('offers only the limits that the nightly job can carry out', () => {
    const job = readFileSync(join(API, 'jobs/data-retention-sweep.job.ts'), 'utf8')
    for (const { key } of WORKS) expect(job).toContain(key)
    expect([...WORKS, ...DOES_NOTHING].map((one) => one.key).sort()).toEqual(Object.keys(r.policies).sort())
  })
  it('counts what changed and refuses what the server refuses', () => {
    const draft = draftOf(r.policies, r.defaults)
    expect([changedKeys(draft, r), changedKeys({ ...draft, exports: '14' }, r)]).toEqual([[], ['exports']])
    expect([daysProblem('30', 1, 30), daysProblem('31', 1, 30), daysProblem('', 1, 30), daysProblem('1.5', 1, 30)]).toEqual([undefined, 'A whole number from 1 to 30', 'A whole number from 1 to 30', 'A whole number from 1 to 30'])
  })
})
describe('agreements', () => {
  it('knows all six kinds of the server, and an answer to an older text is asked again', () => {
    expect([...DOCUMENTS, ...NO_EFFECT]).toHaveLength(6)
    expect(consentWords(undefined, NOW)).toEqual({ words: 'No answer yet', accepted: false, old: false })
    expect(consentWords({ accepted: true, version: 'v2026-05', at: '2026-12-25T08:00:00Z' }, NOW)).toEqual({ words: 'You said yes today 09:00', accepted: true, old: false })
    expect(consentWords({ accepted: true, version: 'v2025-01', at: '2026-12-25T08:00:00Z' }, NOW)).toEqual({ words: 'You said yes today 09:00, to an older text', accepted: false, old: true })
  })
  it('names what hangs on a sign-in', () => {
    expect(hangsWords({ wouldDelete: { userProfile: 1, sessions: 1200 } })).toEqual([{ id: 'userProfile', label: 'Your account', count: '1' }, { id: 'sessions', label: 'Devices where you are signed in', count: '1,200' }])
  })
})
