import type { Person } from '../../lib/session/scope-memory'
import type { TestModeNotices } from './test-mode'

/**
 * The TEST MODE strip comes once in a while (the Owner, 2 January 2027; before: on every page, always). It rests for a week when the person presses its
 * cross, and also when it stood in sight for some seconds: then it stays on this page, and the next page that is loaded comes without it. What is in test
 * mode changes: it comes at once. While it rests, the pages where it counts say it themselves (said-on-top.ts; the windows that make labels always do).
 *
 * Kept on this device in one page cookie, so the server knows it while it makes the page and nothing jumps. The cookie holds no name and no id: a short
 * mark of who read what, and when.
 */
export const TEST_MODE_COOKIE = 'factory_test_mode_seen'
export const RESTS_DAYS = 7
/** So long in sight, it was read. */
export const SEEN_AFTER_MS = 10_000
/** People and companies on one computer. */
const MOST = 12

const WEEK_S = RESTS_DAYS * 86_400
/** A clock that was set back: a mark of more than an hour ahead is none. */
const AHEAD_S = 3_600

/** FNV-1a, 32 bits: a mark, not a secret. */
function markOf(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(36)
}

/** Who reads what: another person, another company, one more site or company in test mode is another mark; null: nothing is in test mode. */
export function whatIsSaid(person: Person, companyId: string | null, notices: TestModeNotices): string | null {
  const sites = notices.carrierSites.map((site) => site.siteId).sort()
  const companies = notices.eInvoicingCompanies.map((company) => company.companyId).sort()
  return sites.length + companies.length === 0 ? null : markOf(JSON.stringify([person.tenantId, person.userId, companyId, sites, companies]))
}

/** The marks of the cookie, newest first; what cannot be read is dropped. */
function marks(raw: string | null | undefined): [string, number][] {
  return (raw ?? '')
    .split('_')
    .map((entry) => /^([0-9a-z]{1,7})-([0-9a-z]{1,8})$/.exec(entry))
    .flatMap((found) => (found ? [[found[1]!, parseInt(found[2]!, 36)] as [string, number]] : []))
}

const fresh = (at: number, now: number) => at > now - WEEK_S && at < now + AHEAD_S

/** Was this read in the last week? */
export const restsNow = (raw: string | null | undefined, what: string | null, now: number): boolean => what !== null && marks(raw).some(([mark, at]) => mark === what && fresh(at, now / 1000))

/** The cookie's new value: this was read now. */
export const rememberSeen = (raw: string | null | undefined, what: string, now: number): string =>
  [[what, Math.floor(now / 1000)] as [string, number], ...marks(raw).filter(([mark, at]) => mark !== what && fresh(at, now / 1000))]
    .slice(0, MOST)
    .map(([mark, at]) => `${mark}-${at.toString(36)}`)
    .join('_')
