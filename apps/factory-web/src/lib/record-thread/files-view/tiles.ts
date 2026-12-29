import { isOrderOwn, orderFileActsOf, orderSectionsOf, orderShownFilesOf, sharedWithCustomer, typeLabelOf, type OrderFile, type OrderFilesMay, type OrderFilesRead } from './model'

/**
 * s3-files (owner round 12-17, N11 + N31 "Files like Gmail"; contract session-3/build/pr1-files-contract.md § 4, § 5, § 7) — the ONE
 * list of an order's files on both doors (the office's Files tab, the portal's, the order's chat window, a Draft / Sent order): one flat
 * list of tiles (no groups, no "who can see", no prices choice), each "from <who> · day · size", Download and ⋯; the ⋯ offers only what
 * the read's `canChange` says yes to; tick boxes for "Download N · Remove N"; a removed file waits in "Removed (n)" with Put back; the
 * office reads one notice when the customer changed a file after the print. The pure part: no React, no API.
 */

export type TileFace = 'office' | 'customer'

/** What this reader may change on a file (the read's `canChange`; the server says yes again on every act). */
export interface TileChange {
  readonly rename: boolean
  readonly replace: boolean
  readonly remove: boolean
}
export const NO_CHANGE: TileChange = Object.freeze({ rename: false, replace: false, remove: false })

/** Who sent a file (contract § 4 `from.side` / `from.name`, read inside the read's existing `from`). */
export type TileSide = 'CUSTOMER' | 'FACTORY'

/**
 * What the reader may change on this file. Read-only: nothing. Else the read's `canChange` decides when it says it; before the server
 * half sends it, the customer changes nothing (safe) and the office keeps today's own acts (its rights over the order's own files, a state
 * holding it: no).
 */
export function tileChangeOf(file: OrderFile, input: { readonly face: TileFace; readonly orderId: string; readonly may: OrderFilesMay | undefined; readonly readOnly: boolean; readonly now: number }): TileChange {
  if (input.readOnly) return NO_CHANGE // Read-only (the office's), a preview session or offline (the portal's): nothing changes
  if (file.canChange) return file.canChange
  if (input.face === 'customer') return NO_CHANGE
  const acts = orderFileActsOf(file, { orderId: input.orderId, may: input.may, readOnly: input.readOnly, now: input.now, versions: false })
  const open = (act: 'rename' | 'newVersion' | 'delete') => acts.some((one) => one.act === act && one.held === null)
  return { rename: open('rename'), replace: open('newVersion'), remove: open('delete') }
}

/** The side that sent the file: the read's `from.side`; else the office's "added by" (the customer by name, else us); else unknown. */
export function sideOf(file: Pick<OrderFile, 'from' | 'addedBy'>): TileSide | null {
  if (file.from.side) return file.from.side
  if (!file.addedBy) return null
  return file.addedBy.kind === 'CUSTOMER' ? 'CUSTOMER' : 'FACTORY'
}

/**
 * "from <who>" (a key of record-thread-files-view): the portal reads "from you" / "from the factory" (never a floor or office name); the
 * office "from <the customer's person>" / "from the factory" (the design's words). Unknown: no "from".
 */
export function fromWordsOf(file: Pick<OrderFile, 'from' | 'addedBy'>, face: TileFace): { readonly key: string; readonly params?: Readonly<Record<string, string>> } | null {
  const side = sideOf(file)
  if (!side) return null
  if (side === 'FACTORY') return { key: 'tiles.from.factory' }
  if (face === 'customer') return { key: 'tiles.from.you' }
  const name = file.from.name ?? (file.addedBy?.kind === 'CUSTOMER' ? file.addedBy.name : null)
  return name ? { key: 'tiles.from.name', params: { name } } : { key: 'tiles.from.customer' }
}

/** The list in display order (the viewer walks the same order): every file of the read, flat — the folded papers after their own. */
export const tileFilesOf = (read: OrderFilesRead, face: TileFace): OrderFile[] => orderShownFilesOf(orderSectionsOf(read, face))

/** The kind word on a tile's preview corner ("PDF", "JPG", "XLSX"); the type's when the name has none. */
export const tileKindOf = (file: Pick<OrderFile, 'name' | 'contentType'>): string => typeLabelOf(file)

/** The word under a file's icon when it has no picture: "Excel", "Word", else its kind ("ZIP"). */
export function tileWordOf(file: Pick<OrderFile, 'name' | 'contentType'>): string {
  const kind = typeLabelOf(file)
  if (kind === 'XLSX' || kind === 'XLS' || kind === 'XLSM') return 'Excel'
  if (kind === 'DOCX' || kind === 'DOC') return 'Word'
  return kind
}

/** A ⋯ act of a tile. */
export type TileAct = 'rename' | 'replace' | 'versions' | 'send' | 'prices' | 'chat' | 'remove'

/** What the host wired (a ⋯ item without its door is never drawn): the tile acts, Remove, Versions…, Send, Has prices, Show in the chat. */
export interface TileDoors {
  readonly change: boolean
  readonly remove: boolean
  readonly versions: boolean
  readonly send: boolean
  readonly prices: boolean
  readonly chat: boolean
}

export interface TileMenuItem {
  readonly act: TileAct
  /** "Has prices": on or off. */
  readonly checked?: boolean
  /** "Versions… 2": how many versions its document keeps. */
  readonly count?: number
  /** Why it waits (a key of record-thread-files-view), or null. */
  readonly held?: string | null
}

/**
 * The tile's ⋯ in the design's order, in its three parts (a rule between them): Rename… · Replace… · Versions… (office) | Send to the
 * customer · Has prices (the price right) · Show in the chat (office) | Remove. Each only where it can act: `canChange` for the three
 * changes, the host's door for the rest; nothing to offer: no ⋯.
 */
export function tileMenuOf(file: OrderFile, input: { readonly face: TileFace; readonly change: TileChange; readonly orderId: string; readonly may: OrderFilesMay | undefined; readonly readOnly: boolean; readonly seesPrices: boolean; readonly doors: TileDoors }): TileMenuItem[][] {
  const office = input.face === 'office'
  const own = isOrderOwn(file, input.orderId) && file.version !== undefined
  const first: TileMenuItem[] = []
  if (input.change.rename && input.doors.change) first.push({ act: 'rename' })
  if (input.change.replace && input.doors.change) first.push({ act: 'replace' })
  if (office && input.doors.versions && own && (file.versions ?? 1) > 1) first.push({ act: 'versions', count: file.versions! })
  const second: TileMenuItem[] = []
  if (office && !input.readOnly) {
    if (input.doors.send && own && input.may?.share && !sharedWithCustomer(file)) second.push({ act: 'send' })
    // "Has prices" only for a person with the price right; a paper born priced keeps its mark (said, never taken off).
    if (input.doors.prices && own && input.seesPrices) second.push({ act: 'prices', checked: !!file.priced, held: file.priced && file.bornPriced ? 'acts.held.bornPriced' : null })
  }
  if (office && input.doors.chat && file.inThread) second.push({ act: 'chat' })
  const third: TileMenuItem[] = input.change.remove && input.doors.remove ? [{ act: 'remove' }] : []
  return [first, second, third].filter((part) => part.length > 0)
}

/** The bulk bar over the chosen tiles: Download N (each chosen file), Remove N (those this reader may remove). */
export function tilesBulkOf(chosen: readonly OrderFile[], changeOf: (file: OrderFile) => TileChange): { readonly download: readonly string[]; readonly remove: readonly string[] } {
  return { download: chosen.map((file) => file.id), remove: chosen.filter((file) => changeOf(file).remove).map((file) => file.id) }
}

/** The tiles a phone shows before "+ N more files". */
export const PHONE_TILES = 4

// ── Removed (n): the order's removed files (the same read with `?removed=true`) ───────────────────────────────────────────────────────
/** Who removed it, as the read gives it: the face ({ side, name }) or plain words. */
export type RemovedBy = { readonly side?: TileSide | null; readonly name?: string | null } | string | null

export interface RemovedFile {
  readonly id: string
  readonly name: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly removedAt: string | null
  readonly removedBy: RemovedBy
  /** The server will put it back for this reader. */
  readonly canPutBack: boolean
}

/** The removed read's files: only those the read says are removed (an older server that ignores `?removed=true` lists none). */
export function removedFilesOf(files: readonly { readonly id: string; readonly name: string; readonly contentType: string; readonly sizeBytes: number; readonly status?: string | null; readonly removedAt?: string | null; readonly removedBy?: RemovedBy | undefined; readonly canPutBack?: boolean | undefined }[]): RemovedFile[] {
  return files
    .filter((file) => file.status === 'REMOVED' || !!file.removedAt)
    .map((file) => ({ id: file.id, name: file.name, contentType: file.contentType, sizeBytes: file.sizeBytes, removedAt: file.removedAt ?? null, removedBy: file.removedBy ?? null, canPutBack: file.canPutBack === true }))
    .sort((a, b) => (b.removedAt ?? '').localeCompare(a.removedAt ?? ''))
}

/** "Removed by <who>" (a key of record-thread-files-view): the portal reads "you" / "the factory"; the office the person's name. */
export function removedByOf(file: Pick<RemovedFile, 'removedBy'>, face: TileFace): { readonly key: string; readonly params?: Readonly<Record<string, string>> } | null {
  const by = file.removedBy
  if (!by) return null
  if (typeof by === 'string') return { key: 'tiles.removed.byName', params: { name: by } }
  if (face === 'customer' && by.side) return { key: by.side === 'CUSTOMER' ? 'tiles.removed.byYou' : 'tiles.removed.byFactory' }
  if (by.name) return { key: 'tiles.removed.byName', params: { name: by.name } }
  return by.side === 'FACTORY' ? { key: 'tiles.removed.byFactory' } : by.side === 'CUSTOMER' ? { key: 'tiles.removed.byCustomer' } : null
}

// ── After the print (contract § 5): "<customer> replaced <file> after the print. Check the papers." [Print again…] [Seen] ────────────────
export interface AfterPrintChange {
  readonly at: string
  readonly act: string
  readonly fileId: string
  readonly fileName?: string | null
  readonly by?: string | null
}

/** The act in our words: replaced · removed · put back · added (a new design) · changed (any other). */
export function afterPrintActOf(act: string): 'replaced' | 'removed' | 'putBack' | 'added' | 'changed' {
  const plain = act.toLowerCase().replace(/[^a-z]/g, '')
  if (plain.startsWith('replace') || plain === 'newversion' || plain === 'version') return 'replaced'
  if (plain.startsWith('remove')) return 'removed'
  if (plain.startsWith('putback') || plain.startsWith('restore')) return 'putBack'
  if (plain === 'added') return 'added'
  return 'changed'
}

/**
 * The notice the office reads on Files (null: nothing changed after the print): its sentence (a key of record-thread-files-view: the
 * file by name when known, else "a file"; `who` the change's person, else the customer), the file it names (its tile says "Changed after
 * the print").
 */
export function afterPrintNoticeOf(change: AfterPrintChange | null | undefined, files: readonly Pick<OrderFile, 'id' | 'name'>[] | null, customer: string): { readonly key: string; readonly params: Readonly<Record<string, string>>; readonly fileId: string } | null {
  if (!change) return null
  const act = afterPrintActOf(change.act)
  const name = change.fileName ?? files?.find((file) => file.id === change.fileId)?.name ?? null
  const who = change.by || customer
  return { key: `tiles.after.${act}${name ? '' : 'Some'}`, params: name ? { who, file: name } : { who }, fileId: change.fileId }
}
