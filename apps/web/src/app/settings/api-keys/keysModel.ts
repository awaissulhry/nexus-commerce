/** Settings › Developer › API keys — states, rights and the form, in words. Pure. */
import { dateWords, leftWords, momentWords, agoWords } from '../../channels/_lib/words'

export interface ApiKeyRow {
  id: string
  label: string
  keyPrefix: string
  createdAt: string
  lastUsed: string | null
  revokedAt: string | null
  scopes: string[]
  ipAllowlist: string[]
  expiresAt: string | null
  rotatedAt: string | null
  rotatedToId: string | null
  rotationGraceUntil: string | null
}
type Tone = 'success' | 'warning' | 'danger' | 'neutral'
const past = (iso: string | null, now: Date) => iso !== null && new Date(iso).getTime() <= now.getTime()

export type KeyState = 'works' | 'soon' | 'replaced' | 'ended' | 'off'
/** `works`: also `soon`, an old key that a new one replaces and that still opens for a while. */
export function stateOf(key: ApiKeyRow, now: Date): { id: KeyState; label: string; tone: Tone; works: boolean } {
  if (key.revokedAt) return { id: 'off', label: 'Switched off', tone: 'danger', works: false }
  if (past(key.expiresAt, now)) return { id: 'ended', label: 'Ended', tone: 'danger', works: false }
  if (key.rotatedAt) return key.rotationGraceUntil && !past(key.rotationGraceUntil, now) ? { id: 'soon', label: 'Old key', tone: 'warning', works: true } : { id: 'replaced', label: 'Replaced', tone: 'neutral', works: false }
  return { id: 'works', label: 'Works', tone: 'success', works: true }
}

/** The areas a key can open, in the order of the menu. The codes are the server's (`lib/api-key-scopes.ts`). */
export const AREAS = [
  { id: 'products', label: 'Products', words: 'Products, families, photos' },
  { id: 'listings', label: 'Listings', words: 'Listings and channels' },
  { id: 'orders', label: 'Orders', words: 'Orders and buyers' },
  { id: 'stock', label: 'Stock', words: 'Stock, inbound, outbound, returns, buying' },
  { id: 'analytics', label: 'Numbers', words: 'Sales, profit and forecast; a key can only read them' },
] as const
export const EVERYTHING = 'admin'
export const code = (area: string, change: boolean) => `${area}:${change ? 'write' : 'read'}`
export const canChange = (area: string) => area !== 'analytics'

/** "Products: read and change", "Orders: read". A key from before without a right is told as what it is. */
export function rightsWords(scopes: readonly string[], businesses: boolean): string[] {
  if (scopes.includes(EVERYTHING)) return ['Everything']
  if (!scopes.length) return [businesses ? 'No right: it opens nothing' : 'From before: it opens everything']
  return AREAS.flatMap(({ id, label }) => {
    const see = scopes.includes(code(id, false)), change = scopes.includes(code(id, true))
    return see || change ? [`${label}: ${see && change ? 'read and change' : see ? 'read' : 'change only'}`] : []
  })
}
/** The second line of a key: when it was made, when it was used, when it ends. */
export function lifeWords(key: ApiKeyRow, now: Date): string[] {
  const state = stateOf(key, now)
  return [
    `Made ${momentWords(new Date(key.createdAt), now)}`,
    key.lastUsed ? `last used ${agoWords(new Date(key.lastUsed), now)}` : 'never used',
    ...(state.id === 'off' ? [`off since ${momentWords(new Date(key.revokedAt!), now)}`] : state.id === 'soon' ? [`stops working ${momentWords(new Date(key.rotationGraceUntil!), now)}`]
      : key.expiresAt ? [state.id === 'ended' ? `ended on ${dateWords(new Date(key.expiresAt))}` : `ends on ${dateWords(new Date(key.expiresAt))} (${leftWords(new Date(key.expiresAt), now)})`] : ['has no end']),
  ]
}
/** Less than two weeks left: the day is told in the colour of a warning. */
export const endsSoon = (key: ApiKeyRow, now: Date): boolean => stateOf(key, now).id === 'works' && key.expiresAt !== null && new Date(key.expiresAt).getTime() - now.getTime() < 14 * 86_400_000

// ── The form ──
export const ENDS = [{ value: '30', label: 'In 30 days' }, { value: '90', label: 'In 90 days' }, { value: '180', label: 'In 6 months' }, { value: '365', label: 'In 1 year' }, { value: '', label: 'Never' }] as const
export const GRACE = [{ value: '24', label: '1 day more' }, { value: '168', label: '7 days more' }, { value: '1', label: '1 hour more' }, { value: '0', label: 'It stops now' }] as const
export const addressesOf = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).filter(Boolean))]
/** The same rule as the server's (`actions.ts`): an IPv4 address, one with a range, or anything with colons. */
export const badAddresses = (text: string): string[] => addressesOf(text).filter((one) => !/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(one) && !one.includes(':'))
/** Why the key cannot be made yet; null: it can. */
export function whyHeld(form: { name: string; scopes: readonly string[]; addresses: string }): string | null {
  if (!form.name.trim()) return 'Give the key a name first.'
  if (!form.scopes.length) return 'Choose what the key may open.'
  const bad = badAddresses(form.addresses)
  return bad.length ? `This is no address: ${bad.join(', ')}` : null
}
/** A press on a box. Who may change may also read: a key that can only write is a trap, so "change" ticks "read" too. */
export function toggled(scopes: readonly string[], area: string, change: boolean): string[] {
  const own = code(area, change), other = code(area, !change), rest = scopes.filter((one) => one !== own)
  if (scopes.includes(own)) return change ? rest : rest.filter((one) => one !== other)
  return change && !scopes.includes(other) ? [...rest, other, own] : [...rest, own]
}
