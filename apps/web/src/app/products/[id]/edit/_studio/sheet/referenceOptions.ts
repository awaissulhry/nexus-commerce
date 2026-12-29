import { REFERENCE_FIELDS } from '@nexus/shared/reference-values'
import { getBackendUrl } from '@/lib/backend-url'

export type ReferenceField = 'descriptionThemeId' | 'merchant_shipping_group' | 'shippingTemplate' | 'shipping_profile_id' | 'shop_section_id' | 'return_policy_id' | 'readiness_state_id'
export const isReferenceField = (key: string): key is ReferenceField => ['descriptionThemeId', 'merchant_shipping_group', 'shippingTemplate', 'shipping_profile_id', 'shop_section_id', 'return_policy_id', 'readiness_state_id'].includes(key)
export interface ReferenceOption { value: string; label: string; title?: string; searchText?: string }
export interface ReferenceChoices { options: ReferenceOption[]; labels: Record<string, string> }
export interface ReferenceScope { market?: string; productType?: string | null; connectionId?: string }
const cache = new Map<string, { expires: number; pending: boolean; value: Promise<ReferenceChoices> }>()

/**
 * W3-6 (Owner decision 14) — the picker row that EMPTIES the cell is "Clear", the DS select's own word
 * (`SELECT_CLEAR_LABEL`, not imported: this module stays free of the `.tsx` grid barrel for the node suite). Where Nexus
 * knows what a blank does, the row says that instead ("Default theme · Classic"); a blank shown as a value is "Not set".
 */
export const REFERENCE_CLEAR_LABEL = 'Clear'

/** Metadata only. Inactive themes keep their names but cannot become new assignments. */
export function descriptionThemeChoices(body: unknown): ReferenceChoices {
  const themes = (body as { themes?: unknown })?.themes
  if (!Array.isArray(themes) || themes.some(theme => !theme || typeof theme.id !== 'string' || !theme.id || typeof theme.name !== 'string' || !theme.name.trim() || typeof theme.active !== 'boolean' || typeof theme.isDefault !== 'boolean')) throw new Error('Theme names returned an incomplete response. Try again.')
  const defaultTheme = themes.find(theme => theme.active && theme.isDefault)
  const defaults = { value: '', label: defaultTheme ? `Default theme · ${defaultTheme.name}` : 'Default theme', searchText: 'Default theme' }
  const labels = Object.fromEntries(themes.map(theme => [theme.id, theme.name]))
  return { labels: { ...labels, none: 'No theme' }, options: [defaults, { value: 'none', label: 'No theme' }, ...themes.filter(theme => theme.active).map(theme => ({ value: theme.id, label: theme.name, title: `${theme.name}\nID: ${theme.id}`, searchText: `${theme.name} ${theme.id}` }))] }
}

/**
 * How this read may be answered.
 *
 * 🔴 `live` is REQUIRED, not defaulted (LX.6 / R-LX-4, `reference_explicit_flag_beats_inference`).
 * Every caller states whether an operator asked for this list — a page load never has, and
 * `?live=1` is the only thing that lets the server talk to Amazon. Deriving it from `refresh` one
 * line away is exactly the shape that let a display lookup buy a live `auth/o2/token` round trip on
 * every cold Studio load; a new caller that forgets it is a COMPILE error rather than a leak.
 */
export interface ReferenceReadIntent {
  /** An operator gesture asked for this list (the cell editor opening, a write-recovery read). */
  live: boolean
  /** Ignore a warm client-side entry — orthogonal to `live`. */
  refresh?: boolean
  /** A newly assigned ID needs a read started after it, not an older in-flight catalog. Editors share pending reads by default. */
  reusePending?: boolean
}

export async function loadReferenceChoices(field: ReferenceField, scope: ReferenceScope, intent: ReferenceReadIntent): Promise<ReferenceChoices> {
  const { live, refresh = false, reusePending = true } = intent
  const theme = field === 'descriptionThemeId'
  const etsy = REFERENCE_FIELDS[field].channel === 'ETSY'
  if (etsy && !scope.connectionId) throw new Error('Choose an Etsy account before selecting a resource.')
  if (!theme && !etsy && (!scope.market || !scope.productType)) throw new Error('Choose a product type and marketplace before selecting a shipping template.')
  const key = theme ? 'themes' : JSON.stringify([etsy ? field : 'shippingTemplate', scope.market, scope.productType, scope.connectionId ?? 'primary'])
  const hit = cache.get(key)
  if (hit && (hit.pending ? reusePending : !refresh && hit.expires > Date.now())) return hit.value
  const path = etsy ? `etsy/information/references?${new URLSearchParams({ accountId: scope.connectionId!, field })}` : theme ? 'ebay/description-themes?view=options' : `categories/reference-labels?${new URLSearchParams({ marketplace: scope.market!, productType: scope.productType!, shipping: '1', ...(live ? { live: '1' } : {}), ...(scope.connectionId ? { accountId: scope.connectionId } : {}) })}`
  const pending = (async () => {
    let response: Response
    try { response = await fetch(`${getBackendUrl()}/api/${path}`, { credentials: 'include', signal: AbortSignal.timeout(20_000) }) }
    catch { throw new Error(`${REFERENCE_FIELDS[field].label} names could not connect. Check your connection and try again.`) }
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(`${REFERENCE_FIELDS[field].label} names are unavailable. Try again.`)
    if (theme) return descriptionThemeChoices(body)
    if (etsy) {
      if (!Array.isArray(body?.choices) || body.choices.some((choice: any) => typeof choice.id !== 'string' || typeof choice.name !== 'string')) throw new Error('Etsy returned an incomplete resource list.')
      return { labels: Object.fromEntries(body.choices.map((choice: any) => [choice.id, choice.name])),
        options: [{ value: '', label: REFERENCE_CLEAR_LABEL }, ...body.choices.filter((choice: any) => choice.active !== false).map((choice: any) => ({ value: choice.id, label: choice.name, title: `${choice.name} · ID: ${choice.id}`, searchText: `${choice.name} ${choice.id}` }))] }
    }
    if (body?.unavailable != null && !Array.isArray(body.unavailable)) throw new Error('Shipping-template names returned an incomplete response. Try again.')
    if (body?.unavailable?.includes('shippingTemplate')) throw new Error('Shipping-template names are unavailable. Check the Amazon login in Settings → Channels, then try again.')
    const names = body?.labels?.merchant_shipping_group
    if (!names || typeof names !== 'object' || Array.isArray(names) || Object.values(names).some(name => typeof name !== 'string' || !name.trim())) throw new Error('Shipping-template names returned an incomplete response. Try again.')
    const labels = names as Record<string, string>
    return { labels, options: [{ value: '', label: REFERENCE_CLEAR_LABEL }, ...Object.entries(labels).map(([value, label]) => ({ value, label, title: `${label}\nID: ${value}`, searchText: `${label} ${value}` }))] }
  })().then(choices => {
    const entry = cache.get(key)
    if (entry?.value === pending) entry.pending = false
    return choices
  }).catch(error => { if (cache.get(key)?.value === pending) cache.delete(key); throw error })
  cache.set(key, { expires: Date.now() + 60_000, pending: true, value: pending })
  return pending
}

/* ── 2026-10-01 — names the operator just CHOSE ───────────────────────────────────────────────────────────────────────
 * A cell names its reference from the sheet's reference names, which learn a new id only from a later read (the final
 * local browser round saw a new description theme shown as its id for more than 15 s). The editor holds the chosen
 * option's name: it remembers it here, per field and account (Etsy resource ids belong to their shop), and the names
 * fall back to it for an id they cannot name. A name the sheet read always wins. */
type ChosenLabels = Record<string, Record<string, string>>
const chosen = new Map<string, ChosenLabels>()
const chosenListeners = new Set<() => void>()

export function rememberChosenReferenceLabel(field: string, connectionId: string | null | undefined, id: string, label: string): void {
  if (!id || !label.trim()) return
  const account = connectionId ?? ''
  const labels = chosen.get(account) ?? {}
  if (labels[field]?.[id] === label) return
  chosen.set(account, { ...labels, [field]: { ...labels[field], [id]: label } })
  for (const listener of chosenListeners) listener()
}

export function chosenReferenceLabels(connectionId: string | null | undefined): ChosenLabels {
  return chosen.get(connectionId ?? '') ?? {}
}

export function subscribeChosenReferenceLabels(listener: () => void): () => void {
  chosenListeners.add(listener)
  return () => { chosenListeners.delete(listener) }
}

/** `names` with each chosen name added only where `names` has none for that id. */
export function withChosenReferenceLabels<T extends Record<string, Record<string, string> | undefined>>(names: T, picked: ChosenLabels): T {
  const fields = Object.keys(picked)
  if (!fields.length) return names
  const merged: Record<string, Record<string, string> | undefined> = { ...names }
  for (const field of fields) merged[field] = { ...picked[field], ...names[field] }
  return merged as T
}

/** Tests only. */
export function forgetChosenReferenceLabels(): void { chosen.clear() }
