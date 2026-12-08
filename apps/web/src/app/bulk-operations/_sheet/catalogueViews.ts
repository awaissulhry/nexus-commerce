/**
 * The bulk sheet's columns and its built-in view (plan §4; contract C4; lead ruling PAGE-2, 12-08):
 *
 *   - the built-in "Default" view shows the plan's columns; the sheet opens on it for a person with no pick and no layout
 *     of their own (`useSheetColumns` `landingPresetId`);
 *   - Customise also offers the plan's hidden columns (Min margin %, Low stock alert, GTIN, EAN). The read is asked only
 *     for the columns on screen (`columns=`): a hidden column is read the moment someone turns it on, and stays read for
 *     the life of that sheet. Never every column;
 *   - saved views are the studio's own (the Columns menu), on this page's surfaces `bulk-operations:views:master` and
 *     `bulk-operations:layout:master`, and keep the page's filters with their columns (`CataloguePageState`).
 *
 * Pure: the tests import it in Node.
 */
import { SHEET_GROUPS } from '@nexus/shared/sheet-groups'
import type { SheetColumn } from '@/app/products/[id]/edit/_studio/sheet/master/types'

export const DEFAULT_VIEW_ID = 'default'
export const DEFAULT_VIEW_LABEL = 'Default'

/** The columns the Default view shows, board order (Readiness, the row's own progress, is added after them). */
export const DEFAULT_COLUMN_KEYS = ['name', 'status', 'basePrice', 'minPrice', 'maxPrice', 'costPrice', 'stock_own', 'stock_fba', 'brand'] as const

/** The plan's hidden columns that this read can serve (Product type, Fulfilment and Listed on are not sheet columns). */
export const HIDDEN_COLUMN_KEYS = ['minMargin', 'lowStockThreshold', 'gtin', 'ean'] as const

/** Every column this page offers, in board order. */
export const OFFERED_COLUMN_KEYS: readonly string[] = ['name', 'status', 'basePrice', 'minPrice', 'maxPrice', 'costPrice', 'minMargin', 'stock_own', 'lowStockThreshold', 'stock_fba', 'brand', 'gtin', 'ean']

const HIDDEN = new Set<string>(HIDDEN_COLUMN_KEYS)

/** The built-in Default view, as the studio's server-views list takes it. */
export function defaultView(readinessKey: string): { id: string; label: string; columnKeys: string[] } {
  return { id: DEFAULT_VIEW_ID, label: DEFAULT_VIEW_LABEL, columnKeys: [...DEFAULT_COLUMN_KEYS, readinessKey] }
}

/**
 * What to ask the read for: the Default view's columns, the hidden columns read already, and every hidden column now on
 * screen — in board order. A hidden column taken off the screen stays read (no second read for a column you just hid).
 */
export function columnsToRead(read: readonly string[], onScreen: readonly string[]): string[] {
  const wanted = new Set<string>([...DEFAULT_COLUMN_KEYS, ...read.filter((key) => HIDDEN.has(key)), ...onScreen.filter((key) => HIDDEN.has(key))])
  return OFFERED_COLUMN_KEYS.filter((key) => wanted.has(key))
}

/** Two column lists hold the same keys in the same order (so a new array does not make a new read). */
export const sameColumns = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key, i) => key === b[i])

type Stub = Pick<SheetColumn, 'key' | 'label' | 'kind'> & { group: { label: string; key: string; tone: SheetColumn['groupTone'] } }
const offer = SHEET_GROUPS.offer
const identity = SHEET_GROUPS.offerIdentity
const STUBS: readonly Stub[] = [
  { key: 'minMargin', label: 'Min margin %', kind: 'number', group: offer },
  { key: 'lowStockThreshold', label: 'Low stock alert', kind: 'number', group: offer },
  { key: 'gtin', label: 'GTIN', kind: 'text', group: identity },
  { key: 'ean', label: 'EAN', kind: 'text', group: identity },
]

/** Why a hidden column's cells are empty for a moment: it is read when it is turned on. */
export const READ_WHEN_SHOWN = 'Shown once it is read: turn the column on and the sheet reads it.'

/**
 * Customise's entries for the hidden columns the read has not sent yet (read only, never written; each is replaced by
 * the read's own column as soon as it is read). A column the read withheld (no right to see it) is not offered.
 */
export function unreadHiddenColumns(read: readonly { key: string }[], withheld: readonly { key: string }[]): SheetColumn[] {
  const present = new Set([...read.map((c) => c.key), ...withheld.map((c) => c.key)])
  return STUBS.filter((stub) => !present.has(stub.key)).map((stub) => ({
    key: stub.key, writeField: stub.key, label: stub.label, kind: stub.kind,
    group: stub.group.label, groupKey: stub.group.key, groupTone: stub.group.tone,
    storage: 'column', scope: 'global', requiredBy: [], editable: false, defaultVisible: false, helpText: READ_WHEN_SHOWN,
  }))
}
