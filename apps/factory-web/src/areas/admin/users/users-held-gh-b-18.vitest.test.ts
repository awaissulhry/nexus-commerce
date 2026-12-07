import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * gh-b-18 (S2's visual review V01-P21, P1): Admin › Users opened by a person without users.view (Sales, Planner) stayed
 * "Loading…" over grey rows for ever — nothing set the office, partner or floor list when its read was not allowed. Now each list
 * without its right is the page's refusal at once, and nothing is asked.
 */
describe('gh-b-18: the people lists never wait for a read that is not sent', () => {
  const source = readFileSync(new URL('./UsersPage.tsx', import.meta.url), 'utf8')
  const load = source.slice(source.indexOf('const load = useCallback('), source.indexOf('await Promise.all(reads)'))

  it('without users.view the office and partner lists are refused at once (no listUsers)', () => {
    expect(load).toMatch(/if \(held\.has\('users\.view'\)\)\s+reads\.push\(\s+listUsers\(api\)/)
    expect(load).toMatch(/else \{[^}]*setUsers\(failed\('problem\.forbidden'\)\)\s+setPartnerUsers\(failed\('problem\.forbidden'\)\)/)
  })

  it('without workers.view the floor list is refused at once (no listWorkers)', () => {
    expect(load).toMatch(/if \(held\.has\('workers\.view'\)\)\s+reads\.push\(\s+listWorkers\(api\)/)
    expect(load).toMatch(/else setWorkers\(failed\('problem\.forbidden'\)\)/)
  })
})
