/**
 * A person's own quick picks ("Germany", "Amazon Italy and eBay Germany"), kept on the server
 * (`/api/advertising/places/picks`): theirs alone, in this business, on every browser. Whoever sees the ads can keep them and
 * take them away: they are the person's own.
 */
import type { AdsPlacePick } from '@nexus/shared/ads-places'
import { getBackendUrl } from '@/lib/backend-url'
import { parseStoredWhere, type WhereChoice, type WherePick } from './whereModel'

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${getBackendUrl()}/api/advertising/places/picks${path}`, { cache: 'no-store', ...init })
  const body = (await r.json().catch(() => null)) as { error?: string } | null
  if (!r.ok) throw new Error(body?.error ?? `The saved picks did not answer (${r.status}).`)
  return body as T
}

export async function listPicks(): Promise<WherePick[]> {
  const { items } = await call<{ items: AdsPlacePick[] }>('')
  return items.flatMap((p) => { const choice = parseStoredWhere(p.choice); return choice ? [{ id: p.id, label: p.name, choice, own: true as const }] : [] })
}

export async function savePick(label: string, { channels, markets, places }: WhereChoice): Promise<void> {
  await call('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: label.slice(0, 80), choice: { channels, markets, places } }) })
}

export async function forgetPick(id: string): Promise<void> {
  await call(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
