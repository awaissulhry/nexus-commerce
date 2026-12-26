/**
 * What this browser keeps of ONE business: unsaved rows, imported files, last results, lists of SKUs, the last account.
 *
 *   keptLong   stays when the browser is closed (localStorage)
 *   keptTab    ends with the tab (sessionStorage; it lives through a change of business and through a reload)
 *
 * The name of every value holds the business and the person. Until 25 December 2026 it did not: rows typed in one business stood
 * over the rows of the next one, and one Save sent them to its shop. A choice of taste (dark, density, a bar that is open) is no
 * content and stays outside; `keptEverywhere.vitest.test.ts` lists each of those with its reason.
 *
 * Nothing here throws: a private window and a full store answer `null` and `false`.
 *
 * A value from before has no business in its name. A choice may be read from there once (`before`): it can do no harm. Unsaved
 * rows never: they are offered with words (`OldDrafts.tsx`).
 */
import { browserPerson, forgetBrowserPerson } from './browser-identity'
import { browserWorkspaceId } from './paths'

const KEPT = 'nexus.of:'

const business = (): string => { try { return browserWorkspaceId() ?? '-' } catch { return '-' } }
/** `nexus.of:<business>:<person>:<name>` */
export const keptName = (name: string): string => `${KEPT}${business()}:${browserPerson() ?? '-'}:${name}`

type Which = 'localStorage' | 'sessionStorage'
/** Reading the store itself throws where the browser blocks site data. */
const storeOf = (which: Which): Storage | null => { try { return typeof window === 'undefined' ? null : window[which] } catch { return null } }

/** Only copies of what the server has. A full store gives them up, in every business, before anything a person typed is lost. */
const COPIES = ['ff-manifest-', 'ff-images-cache', 'ff-asin-cache-'] as const
const isCopy = (name: string): boolean => { const own = name.startsWith(KEPT) ? name.split(':').slice(3).join(':') : name; return COPIES.some((start) => own.startsWith(start)) }
function put(store: Storage, name: string, value: string): boolean {
  try { store.setItem(name, value); return true } catch { /* full */ }
  try { for (const copy of namesIn(store, '')) if (isCopy(copy)) store.removeItem(copy); store.setItem(name, value); return true } catch { return false }
}

export interface Kept {
  /** `before`: the name of the same CHOICE from the time without a business, read while this business has none of its own. */
  get(name: string, before?: string): string | null
  /** False when it was not kept (a full or a closed store). */
  set(name: string, value: string): boolean
  drop(name: string): boolean
  /** The names of this business and person that begin with `start`, without the business. */
  names(start: string): string[]
}

const keptIn = (which: Which): Kept => ({
  get: (name, before) => { try { const store = storeOf(which); return store?.getItem(keptName(name)) ?? (before ? store?.getItem(before) ?? null : null) } catch { return null } },
  set: (name, value) => { const store = storeOf(which); return !!store && put(store, keptName(name), value) },
  drop: (name) => { try { const store = storeOf(which); store?.removeItem(keptName(name)); return !!store } catch { return false } },
  names: (start) => namesIn(storeOf(which), keptName(start)).map((name) => name.slice(keptName('').length)),
})
export const keptLong: Kept = keptIn('localStorage')
export const keptTab: Kept = keptIn('sessionStorage')

/** Every name in a store that begins with `start`. */
export function namesIn(store: Storage | null, start: string): string[] {
  const out: string[] = []
  try { for (let i = 0; store && i < store.length; i++) { const name = store.key(i); if (name?.startsWith(start)) out.push(name) } } catch { /* a closed store has none */ }
  return out
}
/** The store itself, for what is older than these names. */
export const longStore = (): Storage | null => storeOf('localStorage')

/** Rows that a person typed and did not save begin with this name: signing out asks before they go. */
export const UNSAVED = 'unsaved:'
/** The same from the time without a business in the name (`components/flat-file/oldDrafts.ts` offers them). */
export const OLD_UNSAVED = ['ff-ebay-draft-', 'ff-rows-'] as const
/** The Amazon file keeps its whole sheet as a list, typed in or not; every other draft is kept only while something is unsaved. */
const holdsWork = (value: string | null): boolean => !!value && (!value.startsWith('[') || /"_(?:dirty|isNew)":true/.test(value))
/** How many drafts this person would lose by signing out, in all their businesses. */
export function unsavedDrafts(): number {
  const mine = `:${browserPerson() ?? '-'}:${UNSAVED}`
  return [storeOf('localStorage'), storeOf('sessionStorage')].flatMap((store) => [...namesIn(store, KEPT).filter((name) => name.includes(mine)), ...OLD_UNSAVED.flatMap((start) => namesIn(store, start))]
    .filter((name) => { try { return holdsWork(store?.getItem(name) ?? null) } catch { return false } })).length
}

/** The names from before the business stood in them that hold content. Signing out takes them too; a choice of taste is not here. */
const BEFORE = [
  ...OLD_UNSAVED, 'ff-opmigr1-', 'ff-sheettypes-', 'ff-manifest-', 'ff-images-cache', 'ff-asin-cache-', 'ff-submissions-', 'ff-versions-', 'ff-amazon-', 'ff-ff-amazon-', 'ff-eff-', 'ff-saved-views-v1', 'ff-import-presets', 'ff-ebay-last-market',
  'efx-added-families', 'nexus_recent', 'nexus.stockImport.', 'fnsku-label-', 'nexus-shopify-draft:', 'nexus.studio.images.v1', 'nexus.outbound.', 'fba-send-weight:', 'nexus:messages:start:', 'nexus.account.health.', 'nexus:insights:choice:', 'nexus:insights:accountant:',
  'nexus.signInTold', 'nexus.dlq.dismissedDepth', 'psie:running-import:', 'nexus-sale-where', 'nexus:not-listed-place', 'naf-wf-draft-',
] as const
/** What a list keeps by itself (packages/ui, useGridState): beside the widths it holds the filters, and they name buyers and products. */
const LISTS = 'nds-grid:'

/** After a sign-out nothing of any business stays for the next person at this computer. What another person left stays theirs. */
export function forgetKept(): void {
  const mine = `:${browserPerson() ?? '-'}:`
  for (const store of [storeOf('localStorage'), storeOf('sessionStorage')]) {
    const gone = [...namesIn(store, KEPT).filter((name) => name.includes(mine)), ...[...BEFORE, LISTS].flatMap((start) => namesIn(store, start))]
    for (const name of gone) { try { store?.removeItem(name) } catch { /* closed meanwhile */ } }
  }
  forgetBrowserPerson()
}
