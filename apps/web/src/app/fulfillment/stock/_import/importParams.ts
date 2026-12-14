/**
 * ISR v2 ST-16 — the Import / Export page's address (P2-web §3b): `/fulfillment/stock/import?tab=import|export|history|aliases`.
 * Import is the default and is written as no `tab`; anything unknown reads as Import. Framework-free (Node tests).
 */
import { stockHref } from '../_lib/stockRoutes'

export const IMPORT_TABS = ['import', 'history', 'aliases', 'export'] as const
export type ImportTab = (typeof IMPORT_TABS)[number]

export const IMPORT_TAB_WORDS: Record<ImportTab, string> = { import: 'Import', history: 'History', aliases: 'SKU aliases', export: 'Export' }

export function parseImportTab(value: string | null | undefined): ImportTab {
  return (IMPORT_TABS as readonly string[]).includes(value ?? '') ? (value as ImportTab) : 'import'
}

/** The page's address for a tab (workspace-free): Import → no `tab`. */
export function importTabHref(tab: ImportTab): string {
  return stockHref('importExport', tab === 'import' ? {} : { tab })
}

/** The page's query for a tab, other keys kept. */
export function withImportTab(query: string, tab: ImportTab): string {
  const p = new URLSearchParams(query)
  if (tab === 'import') p.delete('tab')
  else p.set('tab', tab)
  return p.toString()
}
