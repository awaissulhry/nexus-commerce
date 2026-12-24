/** "Import from eBay" of the old FBA page: the look first, then the import. Pure words and the calls. */
import { getBackendUrl } from '@/lib/backend-url'

/** One fact both sides have, with different values (`GET /api/catalog/ebay/import/preview`). */
export interface EbayOverwrite { sku: string; field: string; label: string; from: string; to: string }
export interface EbayImportPreview { total: number; newProducts: string[]; fills: { facts: number; products: number }; overwrites: EbayOverwrite[]; inBin: string[] }
export interface EbayImportResult { created: number; updated: number; leftAlone: number; total: number; products: Array<{ sku: string; action: string; error?: string }> }

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
export const overwriteKey = (o: EbayOverwrite) => JSON.stringify([o.sku, o.field])

/** What the import does without any tick. */
export function importLines(look: EbayImportPreview): string[] {
  const lines = [`eBay has ${count(look.total, 'item')}.`]
  if (look.newProducts.length) lines.push(`${count(look.newProducts.length, 'product')} ${look.newProducts.length === 1 ? 'is' : 'are'} new. Nexus makes ${look.newProducts.length === 1 ? 'it' : 'them'} without a price.`)
  if (look.fills.facts) lines.push(`${count(look.fills.facts, 'empty fact')} on ${count(look.fills.products, 'product')} ${look.fills.facts === 1 ? 'gets' : 'get'} eBay's value.`)
  if (look.inBin.length) lines.push(`${count(look.inBin.length, 'item')} ${look.inBin.length === 1 ? 'belongs to a product' : 'belong to products'} in the bin. Nexus leaves ${look.inBin.length === 1 ? 'it' : 'them'} alone.`)
  return lines
}
/** True when the import would do nothing unless a fact is ticked. */
export const nothingToImport = (look: EbayImportPreview) => look.newProducts.length === 0 && look.fills.facts === 0

export function importDoneWords(result: EbayImportResult): string {
  const failed = result.products.filter((p) => p.action === 'error')
  const parts = [`${count(result.created, 'product')} made`, `${count(result.updated, 'product')} changed`]
  if (result.leftAlone) parts.push(`${count(result.leftAlone, 'fact')} left as in Nexus`)
  return `Import from eBay: ${parts.join(', ')}.${failed.length ? ` ${count(failed.length, 'product')} failed: ${failed[0].sku}, ${failed[0].error ?? 'no reason given'}` : ''}`
}
/** The Amazon button only counts: it never imported anything. */
export const amazonCountWords = (n: number) => `Nexus has ${count(n, 'Amazon product')}. This button only counts them. It imports nothing: Nexus reads Amazon by itself every night.`

async function answerOf<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: { message?: string } | string; message?: string }
  if (!res.ok || !body.data) throw new Error((typeof body.error === 'string' ? body.error : body.error?.message) ?? body.message ?? `HTTP ${res.status}`)
  return body.data
}
export const readEbayImport = async () => answerOf<EbayImportPreview>(await fetch(`${getBackendUrl()}/api/catalog/ebay/import/preview`, { cache: 'no-store' }))
export const runEbayImport = async (overwrite: readonly EbayOverwrite[]) => answerOf<EbayImportResult>(await fetch(`${getBackendUrl()}/api/catalog/ebay/import`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ overwrite: overwrite.map(({ sku, field, from, to }) => ({ sku, field, from, to })) }),
}))
