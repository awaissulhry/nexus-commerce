/**
 * GX.8 — what a saved view is made of, and how it is put back.
 *
 * ── One rule: a tab's state IS its localStorage prefix ────────────────────────
 *
 * Section layout, grid columns and chart heights are each owned by the component that draws
 * them, and each writes straight to localStorage. A registry naming every one of those keys by
 * hand would be correct on the day it was written and silently wrong the first time somebody
 * added a grid — the view would keep saving, keep restoring, and quietly leave the new panel out.
 *
 * So a tab owns a PREFIX, every key it stores begins with it, and a view is whatever is under
 * that prefix at the moment you save. A panel added tomorrow is carried with no change here.
 * The one obligation this puts on the page is that the prefixes stay disjoint and everything a
 * tab stores starts with its own (`views.vitest.test.ts`).
 *
 * ── Applying REPLACES, never merges ──────────────────────────────────────────
 *
 * Restoring a view drops the keys under the prefix that the view does not carry. Merging would
 * leave a panel you hid after saving still hidden, which makes a view mean "some of what I was
 * looking at" — and no operator can tell which parts.
 *
 * ── What stands in the address ────────────────────────────────────────────────
 *
 * The days, the places, the comparison and what a part shows live in the address, not in storage. A view keeps them as one
 * entry of its own, `rpx-<tab>-address` (`addressKey`): so a view is everything a person sees, and needs no second shape.
 * The list of reports is not here: a report is saved as a report, with its versions.
 */
import { emitPrefsChanged } from '@/design-system/patterns/prefs-bus'
import { sameWhere, WHERE_PARAMS, WHERE_START, whereFromAddress, withWhere } from '../_where/whereModel'

/** Tab id → the prefix every one of its stored keys begins with. Must stay mutually disjoint. */
export const TAB_PREFIX: Record<string, string> = {
  brand: 'rpx-brand-',
  'market-share': 'rpx-share-',
  business: 'rpx-business-',
  hourly: 'rpx-hourly-',
  hours: 'rpx-hours-',
  explorer: 'rpx-explorer-',
}

/** Everything this tab has stored, right now, exactly as the browser holds it. */
export function captureKeys(tab: string): Record<string, string> {
  const prefix = TAB_PREFIX[tab]
  const out: Record<string, string> = {}
  if (!prefix) return out
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith(prefix)) continue
      const v = localStorage.getItem(k)
      if (v != null) out[k] = v
    }
  } catch { /* private mode — a view can still be saved from what is on screen, just not read back */ }
  return out
}

/**
 * Replace this tab's stored keys with the view's. Returns false if storage refused the write.
 *
 * Announces every key it touches on `prefs-bus`, for the same reason the components that own
 * those keys do: this is a preference write like any other, and the one listener that matters is
 * the saved-view strip working out whether the screen still matches the view. Without the
 * announcement it compared against a capture taken before the restore and reported "unsaved
 * changes" on a view the operator had just that second applied.
 */
export function applyKeys(tab: string, keys: Record<string, string>): boolean {
  const prefix = TAB_PREFIX[tab]
  if (!prefix) return false
  const touched = new Set<string>()
  try {
    // Collect first, delete second: removing while enumerating shifts the indices under us and
    // skips every other key.
    const existing: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefix)) existing.push(k)
    }
    for (const k of existing) { localStorage.removeItem(k); touched.add(k) }
    for (const [k, v] of Object.entries(keys)) {
      if (k.startsWith(prefix)) { localStorage.setItem(k, v); touched.add(k) }
    }
    return true
  } catch {
    return false
  } finally {
    // In `finally` so a write that failed part-way still tells anyone listening that the store
    // moved — a listener holding a capture of a half-restored tab is the worst of the three states.
    for (const k of touched) emitPrefsChanged(k)
  }
}

/** Whether what is on screen has drifted from what was saved. Order-independent. */
export function keysDiffer(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return true
  return ka.some((k) => a[k] !== b[k])
}

/** The entry of a view that holds the address of the page: its days, its places and what the part shows. */
export const addressKey = (tab: string): string => `${TAB_PREFIX[tab] ?? 'rpx-'}address`
const NOT_KEPT = ['tab', 'view', 'open', 'win']
/** The address as a view keeps it. */
export function keptAddress(p: URLSearchParams): string {
  const out = new URLSearchParams(p)
  for (const k of NOT_KEPT) out.delete(k)
  // The places the page starts with may stand in the address or not: that is the same view.
  const where = whereFromAddress(out)
  if (where && sameWhere(where, WHERE_START)) for (const k of WHERE_PARAMS) out.delete(k)
  out.sort()
  return out.toString()
}
/** What a part is now: what it keeps in the browser, and its address. */
export const viewNow = (tab: string, p: URLSearchParams): Record<string, string> => ({ ...captureKeys(tab), [addressKey(tab)]: keptAddress(p) })
/** What of a view goes back into the browser: all but its address. */
export const storedKeys = (keys: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(keys).filter(([k]) => !k.endsWith('-address')))
/** A view of the page before this one: it keeps no address, so nobody can say if it changed. */
export const isOldView = (v: { payload: { tab: string; keys: Record<string, string> } }): boolean => v.payload.keys[addressKey(v.payload.tab)] === undefined
/** Where a view opens: its own address, and for one saved before there was any its one market. */
export function viewAddress(v: { id: string; payload: { tab: string; market: string; keys: Record<string, string> } }, tab: string): string {
  const out = new URLSearchParams(v.payload.keys[addressKey(v.payload.tab)] ?? (v.payload.market !== 'all' ? `chs=amazon&mks=${v.payload.market}` : ''))
  // Said, also when it is only the start: else the places of now would stay.
  if (!whereFromAddress(out)) for (const [k, x] of new URLSearchParams(withWhere('', WHERE_START))) out.set(k, x)
  if (tab !== 'business') out.set('tab', tab)
  out.set('view', v.id)
  return out.toString()
}
