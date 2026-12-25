/** Settings › Data and privacy — what is true today, in words. Every line here was compared with the server on 25 December 2026. Pure. */
import { count, dateWords, momentWords } from '../../channels/_lib/words'

// ── A copy of the data (`settings-privacy.routes.ts`, the dump) ──
export interface ExportRow { id: string; status: string; bytes: number | null; expiresAt: string | null; downloadUrl: string | null; error: string | null; createdAt: string; completedAt: string | null }
export const IN_THE_COPY = 'the company, the brand, the people, products, listings, orders, notifications, webhooks, API keys, agreements and the change history'
export const NOT_IN_THE_COPY = 'messages, buyers, returns, reviews, stock, purchase orders and invoices'
/** The server cuts there, without a word. */
export const LIMITS = 'At most 10,000 products, 20,000 listings, 10,000 orders and 5,000 changes, the newest first.'
export const sizeWords = (bytes: number): string => (bytes < 1024 * 1024 ? `${count(Math.max(1, Math.round(bytes / 1024)))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
export function exportState(row: ExportRow, now: Date): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; canLoad: boolean; words: string } {
  const made = `Made ${momentWords(new Date(row.createdAt), now)}`
  if (row.status === 'FAILED') return { label: 'Did not work', tone: 'danger', canLoad: false, words: [made, row.error].filter(Boolean).join(': ') }
  if (row.status !== 'COMPLETED') return { label: 'Is being made', tone: 'warning', canLoad: false, words: made }
  const over = row.expiresAt !== null && new Date(row.expiresAt).getTime() < now.getTime()
  return { label: over ? 'Too old' : 'Ready', tone: over ? 'neutral' : 'success', canLoad: !over && row.downloadUrl !== null, words: [made, row.bytes === null ? '' : sizeWords(row.bytes), over ? 'the link has ended' : row.expiresAt ? `can be loaded until ${dateWords(new Date(row.expiresAt))}` : ''].filter(Boolean).join(' · ') }
}

// ── How long Nexus keeps things (`jobs/data-retention-sweep.job.ts`, each night) ──
export interface Retention { policies: Record<string, number>; floors: Record<string, number>; ceilings: Record<string, number>; defaults: Record<string, number> }
/** The limits that do something. */
export const WORKS = [
  { key: 'loginEvents', label: 'Sign-ins', words: 'Who signed in, when and from where. Older ones are deleted each night.' },
  { key: 'webhookEvents', label: 'Messages from the shops', words: 'What Amazon, eBay, Shopify and Etsy send to Nexus. After this time the content goes away, also names and addresses in it. That a message came stays.' },
  { key: 'exports', label: 'Copies of the data', words: 'How long a copy stands in the list above.' },
] as const
/** The limits that somebody could set, and that change nothing. */
export const DOES_NOTHING = [
  { key: 'orders', label: 'Orders', words: 'Nexus never deletes an order by itself.' },
  { key: 'auditLog', label: 'Change history', words: 'It stays for good: the database does not let anybody delete a line of it.' },
  { key: 'stockLogs', label: 'Stock movements', words: 'They stay for good. This limit belongs to a list that Nexus does not write any more.' },
] as const
export const daysProblem = (text: string, floor: number, ceiling: number): string | undefined => { const n = Number(text); return text.trim() !== '' && Number.isSafeInteger(n) && n >= floor && n <= ceiling ? undefined : `A whole number from ${count(floor)} to ${count(ceiling)}` }
export type Draft = Record<string, string>
export const draftOf = (from: Record<string, number>, defaults: Record<string, number>): Draft => Object.fromEntries(WORKS.map(({ key }) => [key, String(from[key] ?? defaults[key])]))
export const changedKeys = (draft: Draft, r: Retention): string[] => WORKS.map((one) => one.key as string).filter((key) => draft[key] !== String(r.policies[key] ?? r.defaults[key]))

// ── Agreements ──
export type Consents = Record<string, { accepted: boolean; version: string; at: string }>
export const VERSION = 'v2026-05'
export const DOCUMENTS = [
  { kind: 'DPA', label: 'Agreement on personal data', words: 'Nexus handles names and addresses of buyers for you.' },
  { kind: 'TOS', label: 'Terms of service', words: '' },
  { kind: 'PRIVACY_POLICY', label: 'Privacy policy', words: '' },
] as const
/** Choices that switch nothing: Nexus has no such cookies and sends no such mails. */
export const NO_EFFECT = [{ kind: 'COOKIE_ANALYTICS', label: 'Cookies for statistics' }, { kind: 'COOKIE_MARKETING', label: 'Cookies for advertising' }, { kind: 'MARKETING_EMAIL', label: 'Mails with news' }] as const
export function consentWords(state: Consents[string] | undefined, now: Date): { words: string; accepted: boolean; old: boolean } {
  if (!state) return { words: 'No answer yet', accepted: false, old: false }
  const old = state.version !== VERSION
  return { words: `You said ${state.accepted ? 'yes' : 'no'} ${momentWords(new Date(state.at), now)}${old ? ', to an older text' : ''}`, accepted: state.accepted && !old, old }
}

// ── What hangs on a sign-in ──
export interface AccountPreview { wouldDelete: Record<string, number> }
const HANGS: Record<string, string> = { userProfile: 'Your account', user: 'Your account', sessions: 'Devices where you are signed in', recoveryCodes: 'Recovery codes', loginEvents: 'Sign-ins', notificationPrefs: 'What reaches you', notificationWebhooks: 'Webhooks you made', consents: 'Your answers to the agreements', exportRequests: 'Copies you made' }
export const hangsWords = (p: AccountPreview): Array<{ id: string; label: string; count: string }> => Object.entries(p.wouldDelete).map(([id, n]) => ({ id, label: HANGS[id] ?? id, count: count(n) }))
