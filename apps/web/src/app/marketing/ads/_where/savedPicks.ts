/**
 * A person's own quick picks ("Germany", "Amazon Italy and eBay Germany"), kept with their other saved views
 * (`/api/saved-views`, surface `ads-where`): theirs alone, in this business, on every browser. Reading them needs
 * 'View products', saving and removing 'Edit products', as for every saved view.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { parseStoredWhere, type WhereChoice, type WherePick } from './whereModel'

const SURFACE = 'ads-where'

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${getBackendUrl()}/api/saved-views${path}`, { cache: 'no-store', ...init })
  const body = (await r.json().catch(() => null)) as { error?: string } | null
  if (!r.ok) throw new Error(body?.error ?? `The saved picks did not answer (${r.status}).`)
  return body as T
}

export async function listPicks(): Promise<WherePick[]> {
  const { items } = await call<{ items: Array<{ id: string; name: string; filters: unknown }> }>(`?surface=${SURFACE}`)
  return items.flatMap((v) => { const choice = parseStoredWhere(v.filters); return choice ? [{ id: v.id, label: v.name, choice, own: true as const }] : [] })
}

export async function savePick(label: string, { channels, markets, places }: WhereChoice): Promise<void> {
  await call('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ surface: SURFACE, name: label.slice(0, 80), filters: { v: 1, channels, markets, places } }) })
}

export async function forgetPick(id: string): Promise<void> {
  await call(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
