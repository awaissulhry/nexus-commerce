/** Ads settings › Connections in words, and the steps that open a market. Pure (`connectWords.vitest.test.ts`). */
import type { AdsConnectionPlace } from '@nexus/shared/ads-settings'

/** One Amazon Ads account as GET /api/advertising/connections gives it. */
export interface Account {
  profileId: string; marketplace: string; region: string; accountLabel: string | null; mode: string; writesEnabledAt: string | null; lastWriteAt: string | null; isActive: boolean
  lastErrorAt: string | null; lastError: string | null; tokenIssuedAt: string | null; tokenIssuedAtIsEstimate: boolean; tokenExpiresAt: string | null; daysToTokenExpiry: number | null; tokenExpiryStatus: string
}
export interface AccountsAnswer { items: Account[]; adsMode: string }
export interface MarketRow { account: Account; market: string; place: AdsConnectionPlace | null; /** Two permissions of a person: out of the test mode, and open. */ open: boolean; test: boolean }

export const isOpen = (a: Pick<Account, 'isActive' | 'mode' | 'writesEnabledAt'>): boolean => a.isActive && a.mode === 'production' && !!a.writesEnabledAt
/** The accounts of Amazon with what is known of their market; the one with the most campaigns first. */
export function rowsOf(accounts: readonly Account[], places: readonly AdsConnectionPlace[]): MarketRow[] {
  const code = (m: string) => { const c = m.trim().toUpperCase(); return c === 'GB' ? 'UK' : c }
  return accounts.map((account) => { const market = code(account.marketplace); return { account, market, place: places.find((p) => p.channel === 'AMAZON' && p.market === market) ?? null, open: isOpen(account), test: account.mode !== 'production' } })
    .sort((a, b) => Number(b.account.isActive) - Number(a.account.isActive) || (b.place?.campaigns ?? 0) - (a.place?.campaigns ?? 0) || a.market.localeCompare(b.market))
}
export const stateWords = (r: MarketRow): string => (!r.account.isActive ? 'Not read' : r.open ? 'Changes ads' : 'Only reads')

export type Step = 'read' | 'login' | 'real' | 'open' | 'campaigns'
export const STEP_WORDS: Readonly<Record<Step, string>> = { read: 'Read this market', login: 'Test the login', real: 'Leave the test mode', open: 'Open the market for changes', campaigns: 'Let Nexus into the campaigns' }
/** What is still to do until Nexus may change ads there, in its order; a step that was done before is left out. The login is always tested. */
export function stepsToOpen(r: MarketRow, all: boolean): Step[] {
  return [...(r.account.isActive ? [] : ['read' as const]), 'login', ...(r.test ? ['real' as const] : []), ...(r.account.writesEnabledAt && !r.test ? [] : ['open' as const]), ...(all && (!r.place || r.place.letIn < r.place.campaigns) ? ['campaigns' as const] : [])]
}

/** The login: until when it works, and what to do. */
export function loginWords(a: Pick<Account, 'tokenExpiryStatus' | 'daysToTokenExpiry'>): { words: string; tone: 'ok' | 'warn' | 'plain' } {
  const d = a.daysToTokenExpiry
  if (a.tokenExpiryStatus === 'expired') return { words: 'Sign in again', tone: 'warn' }
  if (d !== null && d <= 60) return { words: d <= 1 ? 'Ends in 1 day' : `Ends in ${d} days`, tone: 'warn' }
  return { words: a.tokenExpiryStatus === 'no_expiry' ? 'Does not end' : d === null ? 'End not known' : `Good for ${d} days`, tone: 'plain' }
}
export function nextWords(r: MarketRow): string {
  if (r.account.tokenExpiryStatus === 'expired') return 'Sign in again'
  if (!r.account.isActive) return 'Read it, if you sell there'
  if (!r.open) return 'Open it, if Nexus may change ads there'
  const closed = r.place ? r.place.campaigns - r.place.letIn : 0
  return closed > 0 ? `Let in ${closed} more ${closed === 1 ? 'campaign' : 'campaigns'}` : 'Nothing to do'
}
/** What a test of a login answered: how fast, or the shop's own refusal. */
export interface Tested { ok: boolean; ms: number; words: string | null; /** The server only plays the shop: the answer says nothing about the login. */ played: boolean }
export const testedWords = (t: Tested): string => (t.played ? 'Test mode: nobody asked Amazon' : t.ok ? `Works, ${(Math.max(100, t.ms) / 1000).toFixed(1)} s` : `Does not work: ${t.words ?? 'no answer'}`)
