import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { changesAsk } from './changesAsk'

// 13-13 — the page showed 7 changes of one product, and the file held 3,028 lines: the file did not know the filter "product".
it('the file asks for what the page shows: every filter of the page goes along', () => {
  const address: Record<string, string> = { kind: 'prices', q: 'gloves', person: 'p1', channel: 'EBAY', product: 'prod-1', days: '30' }
  const get = (key: string) => address[key] ?? ''
  expect(changesAsk(get, null)).toMatchObject({ kind: 'prices', q: 'gloves', person: 'p1', channel: 'EBAY', product: 'prod-1', since: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })
  expect(changesAsk(get, 'settings').kind).toBe('settings')
  expect(readFileSync(join(__dirname, 'HistoryPage.tsx'), 'utf8')).toMatch(/query\('\/change-history\/export', changesAsk\(/)
})
