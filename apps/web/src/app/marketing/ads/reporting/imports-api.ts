/** Files of Amazon that a person reads in: first a look, then a yes. Mirrors `/api/advertising/reporting/imports`. */
import { getBackendUrl } from '@/lib/backend-url'

export interface ImportFile { id: string; fileName: string; status: 'PREVIEW' | 'COMMITTED' | 'FAILED' | string; rowsRead: number; rowsNew: number; rowsUnchanged: number; rowsConflicting: number; rowsSkipped: number; rowsErrored: number; windowStart: string | null; windowEnd: string | null; impressions: number; clicks: number; costCents: number; salesCents: number; purchases: number; createdAt: string; committedAt: string | null }
export interface ImportLook { importId: string; fileName: string; status: string; rowsRead: number; rowsNew: number; rowsUnchanged: number; rowsConflicting: number; /** New lines that share only some days with an older file. */ rowsShared?: number; /** Of the ones with other numbers: no ad and no product is named. */ rowsNameless?: number; /** They can be the same as older ones, and nobody can know it. */ rowsUnsure?: number; rowsSkipped: number; rowsErrored: number; windowStart: string | null; windowEnd: string | null; totals: { impressions: number; clicks: number; costCents: number; salesCents: number; purchases: number }; errors: Array<{ line: number; field: string; value: string; message: string }> }
const base = () => `${getBackendUrl()}/api/advertising/reporting/imports`
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', credentials: 'include', headers: init?.body ? { 'Content-Type': 'application/json' } : undefined, ...init }), body = (await res.json().catch(() => null)) as { error?: string } | null
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`)
  return body as T
}
export const listImports = () => call<{ items: ImportFile[] }>(base()).then((r) => r.items)
export const lookInto = (fileName: string, content: string) => call<ImportLook>(`${base()}/preview`, { method: 'POST', body: JSON.stringify({ fileName, content }) })
export const readIn = (id: string) => call<{ rows: number }>(`${base()}/${encodeURIComponent(id)}/commit`, { method: 'POST' })
export const throwAway = (id: string) => call<{ ok: boolean }>(`${base()}/${encodeURIComponent(id)}`, { method: 'DELETE' })
export async function errorFile(id: string): Promise<Blob> { const res = await fetch(`${base()}/${encodeURIComponent(id)}/errors`, { cache: 'no-store', credentials: 'include' }); if (!res.ok) throw new Error(`The file could not be made (${res.status})`); return res.blob() }
