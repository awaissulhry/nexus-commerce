/** The browser keeps the answer of a report for a minute. "Read again", and a number that was just saved, must ask the server. No browser. */
import { afterEach, expect, it, vi } from 'vitest'
import { runReport } from './report-api'
import { fetchSummary } from './summary-api'

afterEach(() => vi.unstubAllGlobals())
const p = { reportId: 'campaign', from: '2026-03-01', to: '2026-03-30', marketplaces: [], adProducts: [], search: '', groupBy: [], columns: [], sortCol: null, sortDir: 'desc' as const, page: 1, pageSize: 50 }
it('🔴 read again asks the server; the first reading may use what the browser has', async () => {
  const asked: Array<string | undefined> = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => { asked.push(init?.cache); return { ok: true, json: async () => ({}) } })
  await runReport(p); await fetchSummary(p, 'previous'); await runReport(p, undefined, true); await fetchSummary(p, 'previous', undefined, null, true)
  expect(asked).toEqual([undefined, undefined, 'reload', 'reload'])
})
