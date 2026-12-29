import type { FileAudience, FileKind } from '../../../record-panels/model'
import type { UseOnModel } from '../files/view/UseOnDialog' // F-OF-302: "Use on another record…" on the order's own files
import { fileSeries, recordFiles, type FileOrigin, type FileSeries, type FilesParty, type ThreadFile } from '../files/model'
import { namedSeries, pricedLockedOf } from '../files/model' // F-CP-144
import { isPicture } from '@nexus/factory-domain/files/thumbs/strip' // F-OP-125: the previews route's own picture rule
import type { ViewerFile } from '../popups/model' // F-OP-127
import type { AsksState } from './asks/asks' // F-OF-201
import type { RemovedFile } from './tiles' // s3-files: "Removed (n)"

/**
 * B-TH-299 — the Files view (threads plan T9; features T9-F01…F06, F09, F10, F13): every file of ONE record (its POST /files
 * files) in a centred window up to 1160 px (a full-screen sheet on a phone): groups, versions, real multi-select with a
 * counted bulk bar, the upload with the system's kinds and an audience, retention, legal hold and quarantine read-only,
 * "Missing before Shipped" from the required-document rule. Tabs that do work or use their own file API keep their files
 * (R-1 to R-4): only the record's own files come here. The pure part; no React, no API.
 *
 * Not drawn until the back end has it: groups by origin (From the customer · Ours · Made by us · Floor) wait for the
 * file's origin (WALL-G13, B-TH-029) — until then the files group by the system's kinds; "Use on the quote / order /
 * style" (N8, B-TH-024); mark-up and expiry stay on the record's Files tab. B-TH-283 (N11, B-TH-083): the upload asks "This is a
 * measurement sheet" (a PDF or a photo; never for the floor); a sheet is locked for who may not open it, and marked for who may.
 *
 * Brand wall (W13, W25, W26): "Share with <customer>" shares with THIS record's party only (B-TH-003 refuses any other);
 * the Customer mark shows only on files shared with this party; another record's file is never listed.
 */

/** A group of the window: by origin when every file says where it came from, else by the system's kind. */
export type GroupKey = { readonly by: 'origin'; readonly origin: FileOrigin } | { readonly by: 'kind'; readonly kind: FileKind }

export interface FilesGroup {
  readonly key: string
  readonly group: GroupKey
  readonly series: readonly FileSeries[]
}

const ORIGINS: readonly FileOrigin[] = ['party', 'ours', 'made', 'floor']
const KINDS: readonly FileKind[] = ['PHOTO', 'DOCUMENT', 'CERTIFICATE', 'ATTACHMENT', 'AUDIO', 'FISCAL_ARCHIVE']

/** The record's documents in groups: by origin once the API says it for every file (WALL-G13), else by kind; empty groups hidden. */
export function filesGroups(files: readonly ThreadFile[], record: { readonly type: string; readonly id: string }): FilesGroup[] {
  // F-CP-144: a priced document locked for this reader is in no group (never named, never chosen): ONE counted line says it.
  const series = namedSeries(fileSeries(recordFiles(files, record)))
  const byOrigin = series.length > 0 && series.every((one) => one.latest.origin)
  if (byOrigin) {
    return ORIGINS.map((origin) => ({ key: `origin:${origin}`, group: { by: 'origin' as const, origin }, series: series.filter((one) => one.latest.origin === origin) })).filter((group) => group.series.length > 0)
  }
  return KINDS.map((kind) => ({ key: `kind:${kind}`, group: { by: 'kind' as const, kind }, series: series.filter((one) => one.latest.kind === kind) })).filter((group) => group.series.length > 0)
}

/** F-CP-144: the record's priced documents this reader may not open, counted ("2 priced documents — you cannot open them"). */
export const pricedLockedIn = (files: readonly ThreadFile[], record: { readonly type: string; readonly id: string }): number => pricedLockedOf(fileSeries(recordFiles(files, record)))

/** What the person may do in the window (their rights over the record; the API checks every call again). */
export interface FilesAbilities {
  /** files.upload */
  readonly upload: boolean
  /** files.manage: change who sees a file (share with the record's party, office only). */
  readonly share: boolean
  /** files.delete */
  readonly delete: boolean
  /** F-CP-144 (B-CP-014): files.read — "Mark as priced" (anyone who reaches the record; taking it off is a price holder's). */
  readonly mark?: boolean
}

/** The bulk bar's actions, each with the files it reaches (only those it is allowed for: the button says the count). */
export interface BulkReach {
  readonly download: readonly string[]
  /** Shared with THIS record's party (B-TH-003); empty without a party or the right. */
  readonly share: readonly string[]
  readonly officeOnly: readonly string[]
  readonly remove: readonly string[]
  /** Chosen files a legal hold keeps (Delete refuses them, said in words). */
  readonly onHold: number
}

/** What each bulk action reaches among the chosen files (the files in force of the chosen documents). */
export function bulkReach(chosen: readonly ThreadFile[], party: FilesParty | null, can: FilesAbilities): BulkReach {
  // B-TH-231: a sheet locked for this reader is neither downloaded nor shared by them (they cannot open it).
  const available = chosen.filter((file) => file.status === 'AVAILABLE' && !file.locked)
  const sharedWithParty = (file: ThreadFile) => file.visibility.includes('PARTNER') && party !== null && file.partyId === party.id
  return {
    download: available.map((file) => file.id),
    share: can.share && party ? available.filter((file) => !sharedWithParty(file)).map((file) => file.id) : [],
    officeOnly: can.share ? chosen.filter((file) => file.visibility.some((audience) => audience !== 'OFFICE')).map((file) => file.id) : [],
    remove: can.delete ? chosen.filter((file) => !file.legalHold).map((file) => file.id) : [],
    onHold: can.delete ? chosen.filter((file) => file.legalHold).length : 0,
  }
}

/** A range for shift-click: the ids from the last clicked row to this one, in the window's order. */
export function rangeOf(order: readonly string[], from: string | null, to: string): string[] {
  const end = order.indexOf(to)
  const start = from === null ? -1 : order.indexOf(from)
  if (start < 0 || end < 0) return [to]
  const [low, high] = start <= end ? [start, end] : [end, start]
  return order.slice(low, high + 1)
}

/** The read-only lines of a file: held, legal hold, retention (kept until, due for removal). Keys of `record-thread-files-view`. */
export function keepLines(file: ThreadFile, now: number): { readonly key: string; readonly tone: 'neutral' | 'warning' | 'danger'; readonly params?: Readonly<Record<string, string | number>> }[] {
  const lines: { key: string; tone: 'neutral' | 'warning' | 'danger'; params?: Record<string, string | number> }[] = []
  if (file.status === 'QUARANTINED') lines.push({ key: file.quarantineReason === 'virus_found' ? 'keep.infected' : file.quarantineReason === 'scan_pending' ? 'keep.scanPending' : 'keep.held', tone: file.quarantineReason === 'virus_found' ? 'danger' : 'warning' })
  if (file.legalHold) lines.push({ key: 'keep.legalHold', tone: 'warning' })
  if (file.retainUntil) lines.push(Date.parse(file.retainUntil) < now ? { key: 'keep.due', tone: 'neutral' } : { key: 'keep.until', tone: 'neutral', params: { date: file.retainUntil } })
  return lines
}

/** A required document still missing before a status move (the required-document rule): WARN lets the move go, BLOCK refuses it. */
export interface MissingDocument {
  readonly id: string
  /** The document's name as the rule calls it ("Declaration of conformity"). */
  readonly document: string
  /** The status it is needed before ("Shipped"), in words. */
  readonly before: string
  readonly level: 'WARN' | 'BLOCK'
}

/** The upload being asked: the dropped files, then one kind and one audience for all of them (the audience starts on Office). */
export interface UploadAsk {
  readonly files: readonly { readonly name: string; readonly sizeBytes: number }[]
  readonly kind: FileKind
  readonly audience: 'OFFICE' | Exclude<FileAudience, 'OFFICE'>
  /** The kinds and audiences this record takes (record-panels' uploadChoices). */
  readonly kinds: readonly FileKind[]
  readonly audiences: readonly FileAudience[]
  /** B-TH-283 (B-TH-083): "This is a measurement sheet" — filed as body data (only holders of the measurements right open it). */
  readonly sheet?: boolean
  /** F-CP-144 (B-CP-014): "This file shows prices" — then only people who see prices open it. */
  readonly priced?: boolean
  // ---- F-OF-103 (order FILES tab): "Where it goes" — the order or one of its lines (absent: the record the window is on) ----
  readonly places?: readonly UploadPlace[]
  /** The chosen place's key. */
  readonly place?: string
  // ---- end F-OF-103
  /** F-OF-203: "Upload for this ask" — the asker's words on top (null: a priced ask, no words for this reader), and the ask answered after. */
  readonly forAsk?: { readonly id: string; readonly words: string | null; readonly by: string; readonly dueOn: string; readonly target: string }
  // ---- owr-s2-13 (M-59 / M-62; prototype files.js `fadd`): the order's "Add a file" window ----
  /** "Its name": the name the ONE file gets (filled with the file's own name when it is chosen; absent: the file's own name). */
  readonly name?: string
  /** The kind follows each file (the order's window asks no "What it is"): kindForFile in use-file-upload. Absent: `kind` as chosen. */
  readonly byFile?: boolean
  // ---- end owr-s2-13
}

// ── owr-s2-13 (M-59 / M-62; prototype files.js `fadd`): "Add a file" — Its name, Where it belongs (the design's chips), Who can see it ──
/** "Where it belongs": the design's chips over the order's places (Order & thread · Lines & mockups · Production). */
export type AddGroup = 'order' | 'lines' | 'production' | /* owr-s2-16 */ 'quality' | 'shipments'
export const ADD_GROUPS: readonly AddGroup[] = ['order', 'lines', 'production', 'quality', 'shipments']
const GROUP_OF_KIND: Readonly<Record<UploadPlace['kind'], AddGroup>> = { order: 'order', line: 'lines', workOrder: 'production', quality: 'quality', shipment: 'shipments' }
export const addGroupOf = (place: Pick<UploadPlace, 'kind'>): AddGroup => GROUP_OF_KIND[place.kind]
/**
 * The chips the window draws, in the design's order: a group only when the order offers a place in it. owr-s2-16: "Quality" and
 * "Shipments" from the read's `places` (owr-s2-9c) — drawn only where the reader may upload, never a chip that does nothing.
 */
export const addGroupsOf = (places: readonly UploadPlace[]): AddGroup[] => ADD_GROUPS.filter((group) => places.some((place) => addGroupOf(place) === group))
/** The places of one group (a group of more than one — the lines, the work orders — asks which one under the chips). */
export const placesOfGroup = (places: readonly UploadPlace[], group: AddGroup): UploadPlace[] => places.filter((place) => addGroupOf(place) === group)
/** The place a chip picks: the chosen one when it is in that group already, else the group's first. */
export function placeForGroup(places: readonly UploadPlace[], group: AddGroup, current: string | undefined): string | null {
  const own = placesOfGroup(places, group)
  return own.find((place) => place.key === current)?.key ?? own[0]?.key ?? null
}
/** "Who can see it": the audiences the window offers as chips (the design: Office only · the customer · Floor — never a link here). */
export const addAudiencesOf = (audiences: readonly FileAudience[], party: { readonly name: string } | null): FileAudience[] => audiences.filter((one) => one !== 'LINK' && (one !== 'PARTNER' || party !== null))
/** The name's limit (the design's field: 120). */
export const ADD_NAME_MAX = 120
/**
 * The name ONE file gets: "Its name" trimmed (at most 120), its file's extension kept when the typed name has none (a download still
 * opens); empty, or more than one file: each file's own name.
 */
export function addNameOf(ask: Pick<UploadAsk, 'name' | 'files'>, file: { readonly name: string }): string {
  const typed = ask.files.length === 1 ? (ask.name ?? '').trim().slice(0, ADD_NAME_MAX) : ''
  if (!typed) return file.name
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(file.name)?.[0] ?? ''
  return ext && !/\.[A-Za-z0-9]{1,8}$/.test(typed) ? `${typed}${ext}` : typed
}
/** Why "Add the file" waits (a key and its namespace), or null: working, no file yet, a measurement sheet or a priced file for the floor. */
export function addHeldOf(ask: UploadAsk, busy: boolean): { readonly ns: 'view' | 'priced'; readonly key: string } | null {
  if (busy) return { ns: 'view', key: 'upload.busy' }
  if (ask.files.length === 0) return { ns: 'view', key: 'add.needFile' }
  const sheet = uploadAskHeld(ask)
  if (sheet) return { ns: 'view', key: sheet }
  const priced = uploadPricedHeld(ask)
  return priced ? { ns: 'priced', key: priced } : null
}
// ── end owr-s2-13

/** F-OF-103: a place a file can go to from the order's Files ("Where it goes"): the order itself, or one of its lines. */
export interface UploadPlace {
  readonly key: string
  /** F-OF-203: a work order too — the place a floor ask's file lands on, when the office uploads for it. */
  readonly record: { readonly type: 'SalesOrder' | 'SalesOrderLine' | 'WorkOrder' | /* owr-s2-16 */ 'Inspection' | 'Shipment'; readonly id: string }
  /** The words: "The order", or "Line {seq} · {what}" (the line's style and colour); F-OF-203: a work order by its number (`what`);
   *  owr-s2-16: an inspection or a shipment by its label (`what`). */
  readonly kind: 'order' | 'line' | 'workOrder' | /* owr-s2-16 */ 'quality' | 'shipment'
  /** owr-s2-16 (owr-s2-9c `places`): the company the file is announced in when it is not the order's (an inspection's, a shipment's). */
  readonly companyId?: string
  readonly seq?: number
  readonly what?: string | null
  /** Who may be asked to see a file there (a line's sharing waits for the read's `may`: B-OF-014). */
  readonly audiences: readonly FileAudience[]
}

/** B-TH-283: why the upload waits (a key of record-thread-files-view), or null: a measurement sheet never goes to the floor. */
export const uploadAskHeld = (ask: Pick<UploadAsk, 'sheet' | 'audience'>): string | null => (ask.sheet && ask.audience === 'FLOOR' ? 'upload.sheetFloor' : null)

/** F-CP-144: why the upload waits (a key of `record-files`), or null: a file that shows prices never goes to the floor (it sees none). */
export const uploadPricedHeld = (ask: Pick<UploadAsk, 'priced' | 'audience'>): string | null => (ask.priced && ask.audience === 'FLOOR' ? 'priced.floor' : null)

export const START_AUDIENCE: FileAudience = 'OFFICE'

// ── F-SA-237 (sales page plan N9, picks P14, R7; 10-order-page §2.7; review BW-1) ───────────────────────────────────────────────
/**
 * A SALES ORDER's files (the T9 rule "one record's files" changes for a SalesOrder, by the lane agreement): every file of the order
 * by where it comes from — the order and its thread, its lines and artwork, the customer's requests, production, quality, shipments
 * and invoices, returns — from ONE walled read (`GET /sales/orders/:orderId/files`, B-SA-036). The order's Files tab and the thread's
 * Files window on the order draw the SAME body from it. Each file says who can see it (shared with the customer / office only), where
 * it hangs, "also on …" exactly as the read names it (only this customer's records the reader reaches; any other counted); files the
 * reader may not open are counted, never named. A file opens through the read's own route, never the generic preview.
 */
export const ORDER_FILE_AUDIENCES = ['CUSTOMER_CAN_SEE', 'OFFICE_ONLY'] as const
export type OrderFileAudience = (typeof ORDER_FILE_AUDIENCES)[number]

export interface OrderFileRef {
  readonly type: string
  readonly id: string
  readonly label: string
}

export interface OrderFile {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly category: string | null
  readonly contentType: string
  readonly sizeBytes: number
  readonly versionNo: number
  readonly at: string
  /** F-OF-101 (B-OF-003, S3): `state` — an annulled DDT's paper, an invoice's replaced file (kept by law; absent: in force). */
  readonly from: OrderFileRef & {
    readonly state?: OrderFileState | null
    /** B-OF-003 (S3): a DDT's paper — the shipment it travels with; fx5w (W-12, fx5s): when it left and its DDT's number (each optional). */
    readonly shipment?: { readonly id: string; readonly label: string; readonly shippedOn?: string | null; readonly ddtNumber?: string | null } | null
    /** s3-files (contract § 4): who sent it — the customer's side or the factory's, and the name the reader may read; absent: not said. */
    readonly side?: 'CUSTOMER' | 'FACTORY' | null
    readonly name?: string | null
  }
  readonly line: { readonly id: string; readonly seq: number } | null
  readonly audience: OrderFileAudience
  readonly bodyData: boolean
  readonly alsoOn: readonly OrderFileRef[]
  readonly alsoOnOther: number
  readonly inThread: { readonly messageId: string } | null
  /** F-SA-238: a library document (a DDT, an invoice …) in its own words; absent: a plain file. */
  readonly documentWords?: { readonly it: string; readonly en: string } | null
  /** What a plain file is, when it is more than its name (the design the customer said yes to). */
  readonly said?: { readonly it: string; readonly en: string } | undefined
  /** F-OP-125 (B-OP-050, office only): who added it — a person or the customer by name; the floor never by a worker's name. */
  readonly addedBy?: { readonly kind: 'PERSON' | 'FLOOR' | 'CUSTOMER'; readonly name: string | null } | null
  // ---- F-OF-101 (order FILES tab, 15-steps W1): what the read says of each file — every one OPTIONAL until its server step lands
  // (B-OF-001, S3); absent: the tab draws what it drew before (never a fake 0, never a held door for a missing fact).
  /** F2-B1 (B-PT-013, sent today): a tech-pack file — the version the request named; `newer`: the one in force is newer. */
  readonly techPack?: { readonly named: number; readonly newer: boolean } | null
  /** The file's lock for every act (StoredFile.version). */
  readonly version?: number
  readonly seriesId?: string | null
  /** The versions kept of its document (> 1: "Versions…"). */
  readonly versions?: number
  readonly kept?: { readonly legalHold: boolean; readonly retainUntil: string | null }
  /** A fiscal copy (never a version, never deleted). */
  readonly fiscal?: boolean
  /** A paper Nexus made (never deleted). */
  readonly made?: 'GENERATED' | 'INVOICE' | 'POD' | 'RETURN_LABEL' | null
  readonly bornPriced?: boolean
  readonly priced?: boolean
  /** F-OF-102: the TRUE audiences beyond the office (empty: office only); absent: the two-state `audience`. */
  readonly audiences?: readonly OrderFileReach[]
  // ---- end F-OF-101
  /** F-OF-201 (B-OF-033, S2): the ask this file answered (arrived or accepted); absent until S2. */
  readonly askId?: string | null
  /** owr-s2-16 (owr-s2-9c): the earlier versions of its document, newest first (ORDER / LINES files only; absent: not said). */
  readonly earlier?: readonly { readonly versionNo: number; readonly name: string; readonly at: string }[]
  /** s3-files (contract § 4): what this reader may change on it (the server says yes again); absent: tiles.ts tileChangeOf decides. */
  readonly canChange?: { readonly rename: boolean; readonly replace: boolean; readonly remove: boolean }
}

/** F-OP-125 (B5): a made-to-measure line's newest worksheet (body data; opened by the made-to-measure route, each opening recorded). */
export interface OrderWorksheet {
  readonly documentId: string
  readonly profileId: string
  readonly line: { readonly id: string; readonly seq: number }
  readonly version: number
  readonly number: string | null
  readonly language: string
  readonly createdAt: string
}

export interface OrderFilesGroup {
  readonly key: string
  /** The group's words as the read gives them (it + en). */
  readonly words: { readonly it: string; readonly en: string }
  readonly files: readonly OrderFile[]
  /** F-OP-125 (B5): the LINES group's MTM worksheets the read sends (the measurements right only; else counted in measurementsLeftOut). */
  readonly worksheets?: readonly OrderWorksheet[]
  readonly leftOut: number
  readonly measurementsLeftOut: number
  /** F-CP-144 (B-CP-023): the group's priced documents this reader may not open (counted, never named); absent: none. */
  readonly pricedLeftOut?: number
  /** F-OF-102 (B-OF-002, S3): the group's files held by the virus scan (counted; the reader's own are cards too); absent: none said. */
  readonly heldCount?: number
}

export interface OrderFilesRead {
  readonly order: { readonly id: string; readonly number: string }
  readonly groups: readonly OrderFilesGroup[]
  readonly total: number
  readonly truncated: boolean
  // ---- F-OF-101 / F-OF-102 (B-OF-001, B-OF-002, S3; optional until they land) ----
  /** The reader's OWN office uploads still held by the virus scan (a card each; nobody else's is named). */
  readonly held?: readonly OrderHeldFile[]
  /** What the reader may do over THIS order's scope; absent: the session's rights decide, as before. */
  readonly may?: OrderFilesMay
  readonly cap?: number
  // ---- end F-OF-101 / F-OF-102
  // ---- F-OF-201 (B-OF-033, S2; optional until it lands: no band until then) ----
  readonly asks?: readonly FileAsk[]
  /** Asks the reader does not read (a work order out of reach, body data without the right): counted, never named. */
  readonly asksLeftOut?: number
  /** The customer's open portal tasks "upload a document" on this order (its own home: no ask command on them). */
  readonly customerAsks?: readonly CustomerAsk[]
  // ---- end F-OF-201
  /** owr-s2-f3 (rows 6, 13): the customer's OWN asks of us (OPEN: it asks a file of us · ARRIVED: it checks our file); absent: not read. */
  readonly fromCustomer?: readonly CustomerOwnFileAsk[]
  // ---- owr-s2-16 (owr-s2-9c #2353): where "Add a file" may land a file for Quality / Shipments (only where the reader may upload), and the
  // site of the order's live work orders when ONE (the Floor chip); absent in an older answer: no such chip. companyId null: the order's.
  readonly places?: {
    readonly inspections: readonly { readonly id: string; readonly label: string; readonly companyId: string | null }[]
    readonly shipments: readonly { readonly id: string; readonly label: string; readonly companyId: string | null }[]
  }
  readonly floorSiteId?: string | null
}

/** The order's files on screen: the read (null while it is read), a failed read, and what this person may do. */
export interface OrderFilesModel {
  readonly read: OrderFilesRead | null
  readonly problem: string | null
  readonly selected: readonly string[]
  /** files.manage: share the order's OWN files with its customer. */
  readonly canShare: boolean
  readonly busy?: boolean
  /** F-OP-126: the previews read for the cards in view, by file id (absent: the kind's icon until it comes). */
  readonly previews?: Readonly<Record<string, CardPreview>>
  /** F-OP-127: the ONE viewer while open — the walk of every file in display order, the one shown, the card to give the focus back to. */
  readonly viewer?: { readonly files: readonly ViewerFile[]; readonly index: number; readonly returnTo: HTMLElement | null } | null
  /**
   * F-SA-238: `customer` — the portal's face of the same body: the customer's own shared files only, no audience label (all are
   * theirs), no "also on", no left-out count (never "n hidden"), no choosing or sharing; default `office`.
   */
  readonly face?: 'office' | 'customer'
  // ---- F-OF-101 / F-OF-103 (order FILES tab, W1) ----
  /** What the reader may do here (the read's `may`, else the session's rights); absent: no act is offered. */
  readonly may?: OrderFilesMay
  /** "Add files…": the upload being asked (where it goes, what it is, who sees it), or null. */
  readonly upload?: UploadAsk | null
  /** The last upload's outcome: files refused (with why) and files the virus scan holds (said, never lost: F5-B6). */
  readonly uploadOutcome?: { readonly refused: readonly { readonly name: string; readonly reason: string }[]; readonly held: readonly string[]; /** s3-files: how many of the same upload are on the order. */ readonly added?: number }
  // ---- end F-OF-101 / F-OF-103
  /** F-OF-201: "Waiting for files" — what the reader may do, the open window, its picks, a refusal (use-file-asks); absent: no band. */
  readonly asks?: AsksState
  // ---- F-OF-302 / F-OF-303 (W3): the card's ⋯ and the file windows ----
  /** Read-only acts nothing (L3): the ⋯ keeps Versions… and Copy link. */
  readonly readOnly?: boolean
  /** The page's ONE depth is mounted (Versions… opens there); false: no Versions… in this place. */
  readonly versionsHere?: boolean
  /** The file window open (Who can see…, Rename…, Delete…, New version…, Mark as priced?), its refusal, the last act's notice. */
  readonly acts?: FileActsState
  /** B-TH-231: "Use on another record…" open on one of the order's own files (the dock's window, drawn by the body). */
  readonly useOn?: UseOnModel | null
  // ---- end F-OF-302
  // ---- owr-s2-13 (M-59): the windows' words and the price grain ----
  /** The order's subject (the windows' second line: "<number> · <subject>"); absent: the number only. */
  readonly subject?: string | null
  /** The reader sees prices (the price grain): "Prices · This file has prices" in Add a file and Versions and details; absent: as before. */
  readonly seesPrices?: boolean
  // ---- end owr-s2-13
  // ---- s3-files (N11, N31): the ONE list's own state ----
  /** "Removed (n)": the order's removed files (the read with `?removed=true`; null while it is read); absent: no fold. */
  readonly removed?: { readonly files: readonly RemovedFile[] | null; readonly problem: boolean } | null
  /** The last Remove (a toast "File removed · Undo"; `seq` grows with each remove); null: none. */
  readonly undo?: { readonly seq: number; readonly ids: readonly string[] } | null
  /** The files being removed or put back now (their buttons wait). */
  readonly moving?: readonly string[]
  /** The file the customer changed after the print (its tile says so); null: none. */
  readonly changedAfterPrint?: string | null
  // ---- end s3-files
}

/**
 * The groups that list a file (or a worksheet, F-OP-125; F-OF-102: a file held by the virus scan). F-OF-101 (P0-B1): a group whose only
 * files are ones the reader may not open is not drawn — those are counted ONCE, on the counted line under the Files head, never under
 * a heading "Order & thread 0" nor as "+ 1" under a group.
 */
export const orderGroupsShown = (read: OrderFilesRead): OrderFilesGroup[] => read.groups.filter((group) => group.files.length > 0 || (group.worksheets?.length ?? 0) > 0 || (group.heldCount ?? 0) > 0 || (read.held ?? []).some((held) => held.group === group.key))

/** F-CP-144: the order's priced documents this reader may not open, counted over every group ("2 priced documents — you cannot open them"). */
export const orderPricedLeftOut = (read: OrderFilesRead): number => read.groups.reduce((sum, group) => sum + (group.pricedLeftOut ?? 0), 0)

/** "N files you cannot open": every group's left-out files and body data without the right, counted. */
export const orderLeftOut = (read: OrderFilesRead): number => read.groups.reduce((sum, group) => sum + group.leftOut + group.measurementsLeftOut, 0)

/** Every listed file once, in the groups' order (the keys walk it; the bulk bar counts it). */
export const orderFilesOf = (read: OrderFilesRead): OrderFile[] => read.groups.flatMap((group) => group.files)

/**
 * The bulk bar over the chosen cards: Download N (every chosen file); F-OF-303 (L7, D4): "Who can see N…" — the order's OWN files and its
 * lines' the read gives at a version (it replaced "Share N own": it shares or takes back) — and Delete N… — those of them no state holds
 * (a legal hold, a fiscal copy, a paper Nexus made, kept until …). `canWho` / `canDelete`: the door is there at all (the right; not
 * Read-only: L3); an empty list holds it with words.
 */
export function orderBulkReach(chosen: readonly OrderFile[], orderId: string, input: { readonly may: OrderFilesMay | undefined; readonly readOnly: boolean; readonly now: number }): { readonly download: readonly string[]; readonly who: readonly string[]; readonly remove: readonly string[]; readonly canWho: boolean; readonly canDelete: boolean } {
  const acts = (file: OrderFile) => orderFileActsOf(file, { orderId, may: input.may, readOnly: input.readOnly, now: input.now, versions: false })
  const open = (file: OrderFile, act: OrderFileAct) => acts(file).some((one) => one.act === act && one.held === null)
  const canWho = !input.readOnly && !!input.may?.share
  const canDelete = !input.readOnly && !!input.may?.delete
  return {
    download: chosen.map((file) => file.id),
    who: canWho ? chosen.filter((file) => open(file, 'whoCanSee')).map((file) => file.id) : [],
    remove: canDelete ? chosen.filter((file) => open(file, 'delete')).map((file) => file.id) : [],
    canWho,
    canDelete,
  }
}

/**
 * F-SA-238: the portal read (GET /portal/sales-orders/:orderId/files, B-SA-037) as the body reads it — the customer's groups, every file
 * shared with it (no audience, no "also on", nothing counted), labels by the customer's own numbers (a record with none: no chip).
 */
export function portalFilesRead(read: { readonly order: { readonly id: string }; readonly groups: readonly { readonly key: string; readonly words: { readonly it: string; readonly en: string }; readonly files: readonly { readonly id: string; readonly name: string; readonly kind: string; readonly category: string | null; readonly documentWords: { readonly it: string; readonly en: string } | null; readonly said?: { readonly it: string; readonly en: string } | undefined; readonly contentType: string; readonly sizeBytes: number; readonly versionNo: number; readonly at: string; readonly from: { readonly type: string; readonly id: string; readonly label: string | null; /* s3-files */ readonly side?: 'CUSTOMER' | 'FACTORY' | null; readonly name?: string | null }; readonly line: { readonly id: string; readonly seq: number } | null; readonly inThread?: { readonly messageId: string } | null; /* s3-files */ readonly canChange?: { readonly rename: boolean; readonly replace: boolean; readonly remove: boolean } }[] }[]; readonly total: number }, ownNumber: string): OrderFilesRead {
  return {
    order: { id: read.order.id, number: ownNumber },
    groups: read.groups.map((group) => ({
      key: group.key,
      words: group.words,
      files: group.files.map((file) => ({ ...file, from: { type: file.from.type, id: file.from.id, label: file.from.label ?? '', ...(file.from.side ? { side: file.from.side } : {}), ...(file.from.name ? { name: file.from.name } : {}) }, audience: 'CUSTOMER_CAN_SEE' as const, bodyData: false, alsoOn: [], alsoOnOther: 0, inThread: file.inThread ?? null /* owr-s2-c6 */ })),
      worksheets: [], // F-OP-125: none in the portal
      leftOut: 0,
      measurementsLeftOut: 0,
    })),
    total: read.total,
    truncated: false,
  }
}

/** Where a file sits, in words: "in the conversation" for a thread attachment, else its record ("from WO-0311"). */
export function sourceOf(file: Pick<OrderFile, 'from' | 'inThread'>, orderId: string): { readonly key: string; readonly params?: Readonly<Record<string, string>> } {
  if (file.inThread) return { key: 'order.source.thread' }
  if (file.from.type === 'SalesOrder' && file.from.id === orderId) return { key: 'order.source.order' }
  return { key: 'order.source.from', params: { record: file.from.label } }
}
// ── end F-SA-237

// ── F-OP-125 (order page plan N7 "files like Gmail"; 10-order-page §9.1): the order's file cards ───────────────────────────────────
/** What a card's preview area shows (the API's previews route says the same kinds, B-OP-050 previewKindOf). */
export type CardKind = 'PICTURE' | 'PDF' | 'OTHER' | 'LOCKED'

/** A card's kind (the previews route's own rule, B-OP-050 previewKindOf): body data is LOCKED whatever it is (a lock, never a picture); a
 *  picture (factory-domain isPicture); a PDF; anything else (Word, Excel, a ZIP …). */
export function cardKindOf(file: Pick<OrderFile, 'contentType' | 'bodyData'>): CardKind {
  if (file.bodyData) return 'LOCKED'
  if (isPicture(file.contentType)) return 'PICTURE'
  return file.contentType.split(';')[0]!.trim().toLowerCase() === 'application/pdf' ? 'PDF' : 'OTHER'
}

/** The card's type word, as a mail client says it: the name's extension ("PDF", "DOCX", "JPG"), else the type's ("PNG"); never a sentence. */
export function typeLabelOf(file: Pick<OrderFile, 'name' | 'contentType'>): string {
  const dot = file.name.lastIndexOf('.')
  const extension = dot > 0 && dot < file.name.length - 1 ? file.name.slice(dot + 1) : ''
  if (/^[A-Za-z0-9]{1,5}$/.test(extension)) return extension.toUpperCase()
  const subtype = file.contentType.split(';')[0]!.split('/')[1] ?? ''
  return /^[A-Za-z0-9]{1,5}$/.test(subtype) ? subtype.toUpperCase() : ''
}

/** "added by <name>" (office only): a person or the customer by name; the floor as "the floor" — never a worker; nobody known: none. */
export function addedByOf(file: Pick<OrderFile, 'addedBy'>): { readonly key: string; readonly params?: Readonly<Record<string, string>> } | null {
  const who = file.addedBy
  if (!who) return null
  if (who.kind === 'FLOOR') return { key: 'card.addedByFloor' }
  return who.name ? { key: 'card.addedBy', params: { name: who.name } } : null
}

/** The LINES group's worksheets (B5), in line order. */
export const orderWorksheetsOf = (group: Pick<OrderFilesGroup, 'worksheets'>): OrderWorksheet[] => [...(group.worksheets ?? [])].sort((a, b) => a.line.seq - b.line.seq)

/** The cards in the order they are drawn (each group's files, then its worksheets): the keys and the viewer walk them. */
export const cardOrderOf = (read: OrderFilesRead): string[] => orderGroupsShown(read).flatMap((group) => [...group.files.map((file) => file.id), ...orderWorksheetsOf(group).map((sheet) => worksheetCardId(sheet))])

/** A worksheet's card id (never a file id: it opens through the made-to-measure route). */
export const worksheetCardId = (sheet: Pick<OrderWorksheet, 'documentId'>): string => `worksheet:${sheet.documentId}`

/** ← / → / ↑ / ↓ over the cards: the next card's place, a grid row being `columns` cards; null at either end (no wrap). */
export function cardStep(at: number, count: number, key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', columns: number): number | null {
  const step = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : key === 'ArrowUp' ? -Math.max(1, columns) : Math.max(1, columns)
  const next = at + step
  return next < 0 || next >= count ? null : next
}
// ── end F-OP-125

// ── F-OP-126 (review R-14): what a card's preview area shows once its preview is read (none yet: the kind's icon) ──
/** picture: the small preview's address; page: PDF page 1 drawn here (a data URL); largePdf: "Large PDF: open it to see it"; icon: none. */
export type CardPreview = { readonly kind: 'picture'; readonly src: string } | { readonly kind: 'page'; readonly src: string } | { readonly kind: 'largePdf' } | { readonly kind: 'icon' }
// ── end F-OP-126

// ── F-OF-101 (order FILES tab, 10-design §5; 13-backend B-OF-001…003; 15-steps W1): the tab's groups, their blocks, the counted line ──
/** B-OF-003: a paper of its source that stands replaced, kept by law (folded under "Show N older", said on its card). */
export type OrderFileState = 'ANNULLED' | 'REPLACED'
/** B-OF-001: who beyond the office sees a file — the TRUE chip (F-OF-102). */
export type OrderFileReach = 'CUSTOMER' | 'LINK' | 'FLOOR'
/** B-OF-002: one of the reader's OWN uploads the virus scan still holds (never opened, never previewed). */
export interface OrderHeldFile {
  readonly id: string
  readonly name: string
  /** The read's group key it shows in (the order's or its lines'). */
  readonly group: string
  readonly at: string
  readonly reason: 'SCAN_PENDING' | 'INFECTED' | 'SCAN_FAILED' | 'OTHER'
}
/** B-OF-001: what the reader may do over THIS order's scope (company + customer). */
export interface OrderFilesMay {
  readonly upload: boolean
  readonly delete: boolean
  readonly share: boolean
  readonly ask: boolean
  readonly askCustomer: boolean
}

/** The tab's own group for the invoices and credit notes: the read keeps them in SHIPMENTS ("Shipments & invoices"); the web splits them off. */
export const INVOICES_GROUP = 'INVOICES'
/** The groups the web names itself (the read's one SHIPMENTS group becomes "Shipments" and "Invoices & credit notes"): `order.group.<key>`. */
export const OWN_WORDS_GROUPS: readonly string[] = ['SHIPMENTS', INVOICES_GROUP]
/** The groups drawn as one block per source record, each with its door "Open on … ›" (the record's own page keeps its commands). */
const BLOCK_GROUPS: readonly string[] = ['TECH_PACK', 'REQUESTS', 'PRODUCTION', 'QUALITY', 'SHIPMENTS', INVOICES_GROUP, 'RETURNS']
/** Production and Quality: one block per work order / inspection number (a hold, a defect or a check sits under it). */
const BY_LABEL: readonly string[] = ['PRODUCTION', 'QUALITY']
/** The record a block's door opens first when several kinds share the block (a work order before its hold). */
const HOME_FIRST: readonly string[] = ['WorkOrder', 'Inspection', 'Shipment', 'Invoice', 'Complaint', 'ReturnAuthorisation']

/** A file of an invoice or a credit note (B-OF-003: credit notes join the invoices' records). */
export const isInvoiceFile = (file: Pick<OrderFile, 'from'>): boolean => file.from.type === 'Invoice'
/** An annulled DDT's paper or a replaced invoice file: folded, said on its card ("Annulled — kept by law"). */
export const foldedOf = (file: Pick<OrderFile, 'from'>): boolean => file.from.state === 'ANNULLED' || file.from.state === 'REPLACED'

/** One source inside a group (a shipment, a work order, an invoice …): its head and door, the files in force, the folded papers. */
export interface OrderFilesBlock {
  readonly key: string
  /** null: no head (the order's own groups); `label` null: a door only ("Open on the Changes tab ›"). fx5w (W-12): a shipment's block says
   *  when it left and its DDT ("SEED-SH-0011 · Shipped 12 Nov · DDT 144/2026"), each part only when the read gives it. */
  readonly head: { readonly label: string | null; readonly door: OrderFileRef | null; readonly shipment?: { readonly shippedOn: string | null; readonly ddtNumber: string | null } } | null
  readonly files: readonly OrderFile[]
  readonly older: readonly OrderFile[]
}

/** One group of the tab as it is drawn. */
export interface OrderFilesSection {
  readonly key: string
  /** The read's words; null: the web's own (`order.group.<key>`, OWN_WORDS_GROUPS). */
  readonly words: { readonly it: string; readonly en: string } | null
  readonly blocks: readonly OrderFilesBlock[]
  readonly worksheets: readonly OrderWorksheet[]
  /** F-OF-102: the reader's own uploads the scan holds (cards); `checking`: everyone else's, counted ("1 being checked"). */
  readonly held: readonly OrderHeldFile[]
  readonly checking: number
  /** The cards it lists (files in force + worksheets; the folded papers not counted). */
  readonly count: number
}

function blocksOf(key: string, files: readonly OrderFile[], face: 'office' | 'customer'): OrderFilesBlock[] {
  if (files.length === 0) return []
  const split = (list: readonly OrderFile[]) => ({ files: list.filter((file) => !foldedOf(file)), older: list.filter(foldedOf) })
  // The customer's face: no doors, no office words — the group's cards only.
  if (face === 'customer' || !BLOCK_GROUPS.includes(key)) return [{ key, head: null, ...split(files) }]
  // Requests: their files open on this order's Changes tab (one door; the request's code is no head).
  if (key === 'REQUESTS') return [{ key, head: { label: null, door: files[0]!.from }, ...split(files) }]
  const order: string[] = []
  const byKey = new Map<string, OrderFile[]>()
  for (const file of files) {
    const ref = blockRefOf(file)
    const id = BY_LABEL.includes(key) ? `label:${file.from.label}` : `${ref.type}:${ref.id}`
    const list = byKey.get(id)
    if (list) list.push(file)
    else {
      byKey.set(id, [file])
      order.push(id)
    }
  }
  return order.map((id) => {
    const list = byKey.get(id)!
    const home = HOME_FIRST.map((type) => list.find((file) => file.from.type === type)).find((file) => file !== undefined) ?? list[0]!
    const door = BY_LABEL.includes(key) ? home.from : blockRefOf(home)
    // fx5w (W-12, fx5s): the shipment's facts from a DDT paper of the block (the paper in force first; the read may give none).
    const facts = [...list.filter((file) => !foldedOf(file)), ...list.filter(foldedOf)].map((file) => file.from.shipment).find((ship) => !!ship && (!!ship.shippedOn || !!ship.ddtNumber))
    const shipment = door.type === 'Shipment' && facts ? { shipment: { shippedOn: facts.shippedOn ?? null, ddtNumber: facts.ddtNumber ?? null } } : {}
    return { key: `${key}:${id}`, head: { label: door.label || null, door: { type: door.type, id: door.id, label: door.label }, ...shipment }, ...split(list) }
  })
}

/** F-OF-101 (B-OF-003, S3): the record a file's block hangs on — a DDT's paper inside the shipment it travels with; else its own record. */
export const blockRefOf = (file: Pick<OrderFile, 'from'>): OrderFileRef => (file.from.shipment ? { type: 'Shipment', id: file.from.shipment.id, label: file.from.shipment.label } : file.from)

/**
 * The tab's groups in the read's order (10-design §5): SHIPMENTS split into Shipments and Invoices & credit notes by `from.type`; one
 * block per source in the groups made on other pages (Production by work order, one block per shipment, invoice, case …); the
 * folded papers under their block; the reader's held uploads and everyone else's counted. A group with nothing to draw is left out.
 */
export function orderSectionsOf(read: OrderFilesRead, face: 'office' | 'customer' = 'office'): OrderFilesSection[] {
  const office = face === 'office'
  const out: OrderFilesSection[] = []
  for (const group of read.groups) {
    const parts: (readonly [string, readonly OrderFile[]])[] =
      group.key === 'SHIPMENTS' ? [['SHIPMENTS', group.files.filter((file) => !isInvoiceFile(file))], [INVOICES_GROUP, group.files.filter(isInvoiceFile)]] : [[group.key, group.files]]
    for (const [key, files] of parts) {
      const first = key === group.key
      const worksheets = office && first ? orderWorksheetsOf(group) : []
      const held = office && first ? (read.held ?? []).filter((one) => one.group === group.key) : []
      const checking = office && first ? Math.max(0, (group.heldCount ?? 0) - held.length) : 0
      if (files.length === 0 && worksheets.length === 0 && held.length === 0 && checking === 0) continue
      out.push({ key, words: OWN_WORDS_GROUPS.includes(key) ? null : group.words, blocks: blocksOf(key, files, face), worksheets, held, checking, count: files.filter((file) => !foldedOf(file)).length + worksheets.length })
    }
  }
  return out
}

/** Every listed file in display order (groups → blocks → the files in force, then the folded ones): the keys and the ONE viewer walk it. */
export const orderShownFilesOf = (sections: readonly OrderFilesSection[]): OrderFile[] => sections.flatMap((section) => section.blocks.flatMap((block) => [...block.files, ...block.older]))

/** The files a box may choose (the files in force; never a folded paper). */
export const orderChoosableOf = (sections: readonly OrderFilesSection[]): OrderFile[] => sections.flatMap((section) => section.blocks.flatMap((block) => block.files))

/** The counted line (P0-B1/B2): the files the reader may not open, said ONCE with the reasons, and the files the virus scan holds. */
export interface OrderCounted {
  readonly locked: number
  readonly priced: number
  readonly sheets: number
  readonly role: number
  readonly checking: number
}

export function orderCountedOf(read: OrderFilesRead, sections: readonly OrderFilesSection[]): OrderCounted {
  const priced = orderPricedLeftOut(read)
  const sheets = read.groups.reduce((sum, group) => sum + group.measurementsLeftOut, 0)
  const role = read.groups.reduce((sum, group) => sum + group.leftOut, 0)
  return { locked: priced + sheets + role, priced, sheets, role, checking: sections.reduce((sum, section) => sum + section.checking, 0) }
}

/** F-OF-102: shared with this order's customer — the true audiences when the read says them, else the two-state audience. */
export const sharedWithCustomer = (file: Pick<OrderFile, 'audience' | 'audiences'>): boolean => (file.audiences ? file.audiences.includes('CUSTOMER') : file.audience === 'CUSTOMER_CAN_SEE')

/** The Files section's answer — "23 files · 13 shared with <customer> · newest 21 Nov" — in the reader's own numbers. */
export function filesAnswerOf(sections: readonly OrderFilesSection[]): { readonly count: number; readonly shared: number; readonly newest: string | null } {
  const files = orderChoosableOf(sections)
  return {
    count: sections.reduce((sum, section) => sum + section.count, 0),
    shared: files.filter(sharedWithCustomer).length,
    newest: files.reduce<string | null>((best, file) => (best === null || file.at > best ? file.at : best), null),
  }
}

/** One part of the tab's answer: a key of record-thread-files-view and its words (`date`: a day the view writes as "28 Nov"). */
export interface TabAnswerPart {
  readonly key: string
  readonly params?: Readonly<Record<string, number | string>>
}

/**
 * The tab's one answer above its sections (10-design §3; fx5w W-02): what is asked (when the read sends its asks: "Nothing is asked" or
 * "3 files are asked for · 1 arrived — check it · 1 is 2 days late · 1 is asked of you, due 28 Nov"), what the virus scan holds, and how
 * many files the order has — "No files yet, and nothing is asked" when there is neither. The reader's own numbers; no full stop (the view
 * ends the sentence once: W-01).
 */
export function tabAnswerOf(read: OrderFilesRead, counted: Pick<OrderCounted, 'locked'>): { readonly parts: readonly TabAnswerPart[]; readonly tone: 'info' | 'warning' } {
  const held = read.groups.reduce((sum, group) => sum + (group.heldCount ?? 0), 0)
  const asks = read.asks
  // The READER's asks (10-design §3): a priced ask a reader without prices may not read (its words withheld) is counted on the band's line only.
  const open = (asks ?? []).filter((ask) => (ask.status === 'OPEN' || ask.status === 'ARRIVED') && ask.words !== null)
  const late = open.filter((ask) => ask.status === 'OPEN' && ask.lateDays > 0)
  const mine = open.filter((ask) => ask.status === 'OPEN' && ask.forMe)
  const noFiles = read.total === 0 && held === 0
  // No file and nothing asked: one sentence.
  if (noFiles && asks !== undefined && open.length === 0) return { parts: [{ key: counted.locked > 0 ? 'tab.noneOpenNoAsks' : 'tab.noneNoAsks' }], tone: 'info' }
  const parts: TabAnswerPart[] = []
  if (asks !== undefined) {
    if (open.length === 0) parts.push({ key: 'tab.nothingAsked' })
    else {
      parts.push({ key: 'tab.asked', params: { count: open.length } })
      const arrived = open.filter((ask) => ask.status === 'ARRIVED').length
      if (arrived > 0) parts.push({ key: 'tab.arrived', params: { count: arrived } })
      if (late.length === 1) parts.push({ key: 'tab.lateOne', params: { count: late[0]!.lateDays } })
      else if (late.length > 1) parts.push({ key: 'tab.late', params: { count: late.length } })
      if (mine.length === 1 && mine[0]!.dueOn) parts.push({ key: 'tab.mine', params: { date: mine[0]!.dueOn } })
      else if (mine.length > 0) parts.push({ key: 'tab.mineMany', params: { count: mine.length } })
    }
  }
  if (held > 0) parts.push({ key: 'held.checking', params: { count: held } })
  if (noFiles) parts.push({ key: parts.length > 0 ? (counted.locked > 0 ? 'tab.noneOpenLater' : 'tab.noneLater') : counted.locked > 0 ? 'tab.noneOpen' : 'tab.none' })
  else if (read.total > 0 || held === 0) parts.push({ key: 'tab.files', params: { count: read.total } })
  return { parts, tone: held > 0 || late.length > 0 ? 'warning' : 'info' }
}
// ── end F-OF-101

// ── F-OF-102 (order FILES tab, 10-design §2, §5; F6-B2, P0-B13, F4-B4): the TRUE chip and the held files ──
/** A card's audience chip in the dock's words (record-thread-files `audience.*`): Office only · Customer · Floor · Link. */
export type OrderChipMark = 'office' | 'customer' | 'floor' | 'link'

/**
 * Who sees a file, truly: the read's `audiences` when it says them (a floor or link file is no longer "Office only"; an invoice the
 * customer reads says Customer), else the two-state audience it has today — one word per meaning either way (P0-B13).
 */
export function chipMarksOf(file: Pick<OrderFile, 'audience' | 'audiences'>): OrderChipMark[] {
  if (!file.audiences) return [file.audience === 'CUSTOMER_CAN_SEE' ? 'customer' : 'office']
  const marks: OrderChipMark[] = []
  if (file.audiences.includes('CUSTOMER')) marks.push('customer')
  if (file.audiences.includes('FLOOR')) marks.push('floor')
  if (file.audiences.includes('LINK')) marks.push('link')
  return marks.length > 0 ? marks : ['office']
}

/** Why the reader's own upload is held, in the body's words (record-thread-files-view `keep.*`). */
export const heldReasonKey = (held: Pick<OrderHeldFile, 'reason'>): string => (held.reason === 'SCAN_PENDING' ? 'keep.scanPending' : held.reason === 'INFECTED' ? 'keep.infected' : 'keep.held')
// ── end F-OF-102

// ── F-OF-201 (order FILES tab W2; 13-backend B-OF-031…033): an ask for a file, as the order's files read sends it ──
export type FileAskWho = 'PERSON' | 'OFFICE_ROLE' | 'FLOOR_ROLE' | 'FLOOR_TEAM' | 'STEP'
export type FileAskTarget = 'SalesOrder' | 'SalesOrderLine' | 'WorkOrder'
/** One open ask (OPEN or ARRIVED; an accepted one leaves the band — its file says it). `words` null: priced, the reader sees no prices. */
export interface FileAsk {
  readonly id: string
  readonly version: number
  readonly status: 'OPEN' | 'ARRIVED'
  readonly words: string | null
  readonly priced: boolean
  readonly bodyData: boolean
  readonly fileKind: string
  readonly lands: { readonly type: FileAskTarget; readonly id: string; readonly label: string; readonly step: { readonly id: string; readonly seq: number; readonly name: string } | null }
  /** An office person's name, a role's or team's name, the step's words — never a floor worker. */
  readonly who: { readonly kind: FileAskWho; readonly label: string }
  /** The reader holds one of its open Tasks ("Upload for this ask"). */
  readonly forMe: boolean
  readonly dueOn: string
  /** Derived on the server (the company's day); 0: not late. */
  readonly lateDays: number
  readonly askedBy: { readonly name: string }
  readonly askedAt: string
  readonly rounds: number
  readonly lastReason: string | null
  readonly chasedAt: string | null
  readonly answered: { readonly at: string; readonly by: { readonly kind: 'OFFICE'; readonly name: string } | { readonly kind: 'FLOOR' }; readonly fileIds: readonly string[]; readonly held: number } | null
  readonly may: { readonly answer: boolean; readonly decide: boolean; readonly change: boolean }
}
/** owr-s2-f3 (rows 6, 13): one of the customer's own asks of us for a file (the files read's `fromCustomer`): what, its state, when. */
export interface CustomerOwnFileAsk {
  readonly id: string
  readonly what: string
  /** OPEN (we upload it) · ARRIVED (the customer checks our file). */
  readonly state: string
  readonly askedAt: string
}
/** The customer's portal task "upload a document" on the order (PartnerTask): shown as a row with its own home only. */
export interface CustomerAsk {
  readonly id: string
  /** What the portal task asks, in both languages (the read's words, as the groups' are). */
  readonly words: { readonly it: string; readonly en: string } | null
  readonly dueOn: string | null
  readonly lateDays: number
  readonly status: string
}
// ── end F-OF-201

// ── F-OF-302 / F-OF-303 (order FILES tab W3; 10-design §5 "Card ⋯", §7): every act on a file — which, for whom, held by what ──
/** An act of a card's ⋯ on the order's own files (any other file's ⋯: Open in the conversation, Open on its home ›). */
export type OrderFileAct = 'newVersion' | 'versions' | 'whoCanSee' | 'markPriced' | 'unmarkPriced' | 'rename' | 'useOn' | 'delete' | /* owr-s2-13 */ 'details'

/**
 * fx7w (end check 2): Read-only on the order's FILES (L3) is a reader who holds no right that acts on files or asks — not the page's
 * "changes no order" (a Factory designer or a pattern maker changes no order, yet uploads the file asked of them). The read's `may`
 * still decides each act.
 */
export const FILES_ACT_RIGHTS: readonly string[] = ['files.upload', 'files.manage', 'files.delete', 'tasks.manage']
export const filesReadOnly = (permissions: readonly string[]): boolean => !FILES_ACT_RIGHTS.some((right) => permissions.includes(right))

/** A file of the order itself or of one of its lines: its acts live on its card (production, quality, shipment, invoice files: their home's). */
export const isOrderOwn = (file: Pick<OrderFile, 'from'>, orderId: string): boolean => (file.from.type === 'SalesOrder' && file.from.id === orderId) || file.from.type === 'SalesOrderLine'

/**
 * The card's ⋯ acts for this reader (F-OF-302): on the order's own files (the order's and its lines') — New version… · Versions… · Who
 * can see… · Mark as priced / Take the price mark off · Rename… · Use on another record… · Delete…; none on any other file (its ⋯ opens
 * the conversation or its home). A right missing hides an act; the file's state holds it with words (a fiscal copy, a paper Nexus made,
 * a legal hold, kept until …; a paper born priced keeps its mark). Read-only: Versions… only (L3). Until the read says the file's version
 * (B-OF-001, S3) no act that writes is offered (never a held door for a missing fact).
 */
export function orderFileActsOf(file: OrderFile, input: { readonly orderId: string; readonly may: OrderFilesMay | undefined; readonly readOnly: boolean; readonly now: number; /** Versions… opens here (the page's depth). */ readonly versions: boolean }): readonly { readonly act: OrderFileAct; readonly held: string | null; readonly params?: Readonly<Record<string, string>> }[] {
  const out: { act: OrderFileAct; held: string | null; params?: Record<string, string> }[] = []
  const own = isOrderOwn(file, input.orderId)
  const facts = file.version !== undefined
  if (own && input.versions && (file.versions ?? 0) > 1) out.push({ act: 'versions', held: null })
  if (own && facts && !input.readOnly && input.may) {
    const made = !!file.made
    const fiscal = !!file.fiscal
    if (input.may.upload) out.unshift({ act: 'newVersion', held: fiscal ? 'acts.held.fiscal' : made ? 'acts.held.madeVersion' : null })
    if (input.may.share) out.push({ act: 'whoCanSee', held: null })
    if (!file.priced) out.push({ act: 'markPriced', held: null })
    else out.push({ act: 'unmarkPriced', held: file.bornPriced ? 'acts.held.bornPriced' : null })
    if (input.may.upload) out.push({ act: 'rename', held: fiscal ? 'acts.held.fiscalName' : made ? 'acts.held.madeName' : null })
    // B-TH-231: a copy never carries body data (a measurement sheet opens recorded, on its own record).
    if (input.may.upload && !file.bodyData) out.push({ act: 'useOn', held: null })
    if (input.may.delete) {
      const until = file.kept?.retainUntil ?? null
      const kept = until !== null && Date.parse(until) > input.now
      const held = file.kept?.legalHold ? 'keep.legalHold' : fiscal ? 'acts.held.fiscal' : made ? 'acts.held.madeDelete' : kept ? 'acts.held.kept' : null
      out.push({ act: 'delete', held, ...(held === 'acts.held.kept' && until ? { params: { date: until } } : {}) })
    }
  }
  return out
}

/** The file's audiences as the visibility command takes them (B-OF-001's `audiences`; else the two-state audience). */
export function visibilityOf(file: Pick<OrderFile, 'audience' | 'audiences'>): readonly FileAudience[] {
  const reach = file.audiences ?? (file.audience === 'CUSTOMER_CAN_SEE' ? ['CUSTOMER' as const] : [])
  return ['OFFICE', ...reach.map((one): FileAudience => (one === 'CUSTOMER' ? 'PARTNER' : one))]
}

/** One file a window acts on, said by name (and how many versions a delete removes). */
export interface ActItem {
  readonly id: string
  readonly name: string
  readonly version: number
  readonly visibility: readonly FileAudience[]
  /** The versions kept of its document (a delete removes them all: D4). */
  readonly versions: number
  /** Its version number (a new version is the next). */
  readonly versionNo: number
}

/** The window open on a file or on the chosen files (F-OF-303), with what it holds; the container keeps it, the body draws it. */
export type FileActWindow =
  | { readonly kind: 'whoCanSee'; readonly items: readonly ActItem[]; readonly to: 'OFFICE' | 'CUSTOMER' }
  | { readonly kind: 'rename'; readonly items: readonly [ActItem]; readonly name: string }
  | { readonly kind: 'delete'; readonly items: readonly ActItem[]; readonly reason: string }
  /** owr-s2-13 (M-59; prototype files.js `fdoc`): "Versions and details…" on one file — a new version's name, the delete's why as typed. */
  | { readonly kind: 'details'; readonly fileId: string; readonly name: string; readonly reason: string; /** s3-files: "Replace…" / "Versions…" — the window's versions and new version only (no who can see, prices or delete). */ readonly only?: 'versions' }

export interface FileActsState {
  readonly window: FileActWindow | null
  readonly busy: boolean
  /** A refusal in the window (a key of record-thread-files-view, with the API's words when it gives them). */
  readonly problem: { readonly key: string; readonly params?: Readonly<Record<string, string>> } | null
  /** What the last act did (one notice: its words' namespace and key), or why it did not. */
  readonly notice: { readonly ns: string; readonly key: string; readonly params?: Readonly<Record<string, string | number>>; readonly tone: 'success' | 'danger' | 'warning' } | null
  /** The order's customer by name (Who can see's second choice); null: none. */
  readonly party: string | null
}

export const ACT_REASON = Object.freeze({ min: 3, max: 500 })
/** Why a window's act is held (a key of record-thread-files-view), or null. */
export function actHeld(window: FileActWindow): string | null {
  if (window.kind === 'delete') return window.reason.trim().length < ACT_REASON.min || window.reason.trim().length > ACT_REASON.max ? 'acts.held.why' : null
  if (window.kind === 'rename') return !window.name.trim() || window.name.trim() === window.items[0].name ? 'acts.held.sameName' : null
  if (window.kind === 'whoCanSee') return window.items.every((item) => (window.to === 'CUSTOMER') === item.visibility.includes('PARTNER')) ? 'acts.held.noChange' : null
  return null
}

// ── owr-s2-13 (M-59, walk 59; prototype files.js `fileModal('fdoc')`): "Versions and details…" — ONE window per file holds its versions,
// a new version, who can see it, its prices and its delete (the design's window); the card's menu keeps beside it only what the window
// has not (Rename…, Use on another record…, Open in the conversation, Open on …). The same commands as before (use-file-acts).
/** The acts the window holds. */
export const DETAIL_ACTS: readonly OrderFileAct[] = ['newVersion', 'versions', 'whoCanSee', 'markPriced', 'unmarkPriced', 'delete']
/** One act of the window, sent from it at once (a new version with its file, who can see, the price mark, the delete with its why). */
export type DetailStep = 'version' | 'share' | 'office' | 'floor' | 'priced' | 'unpriced' | 'delete' // owr-s2-37a step 6: + floor
type ActOf = { readonly act: OrderFileAct; readonly held: string | null; readonly params?: Readonly<Record<string, string>> }
/** The card's menu: "Versions and details…" first (when the window holds anything for this reader), then Rename… and Use on another record…. */
export function cardMenuOf(acts: readonly ActOf[]): ActOf[] {
  const out: ActOf[] = acts.some((one) => DETAIL_ACTS.includes(one.act)) ? [{ act: 'details', held: null }] : []
  for (const one of acts) if (one.act === 'rename' || one.act === 'useOn') out.push(one)
  return out
}
/** What the window offers this reader on this file (null: not drawn), each held with its words by the file's state. */
export interface FileDetails {
  readonly version: { readonly held: string | null } | null
  readonly who: boolean
  readonly priced: { readonly act: 'markPriced' | 'unmarkPriced'; readonly held: string | null } | null
  readonly remove: { readonly held: string | null; readonly params?: Readonly<Record<string, string>> } | null
  /** The page's ONE depth lists and restores the earlier versions ("Versions…"). */
  readonly versions: boolean
}
export function detailsOf(acts: readonly ActOf[]): FileDetails {
  const find = (act: OrderFileAct) => acts.find((one) => one.act === act) ?? null
  const version = find('newVersion')
  const priced = find('markPriced') ?? find('unmarkPriced')
  const remove = find('delete')
  return {
    version: version ? { held: version.held } : null,
    who: find('whoCanSee') !== null,
    priced: priced ? { act: priced.act === 'unmarkPriced' ? 'unmarkPriced' : 'markPriced', held: priced.held } : null,
    remove: remove ? { held: remove.held, ...(remove.params ? { params: remove.params } : {}) } : null,
    versions: find('versions') !== null,
  }
}
/** Delete this file: why? — 3 to 500 characters (the audit keeps it), as the Delete window. */
export const detailWhyHeld = (reason: string): string | null => (reason.trim().length < ACT_REASON.min || reason.trim().length > ACT_REASON.max ? 'acts.held.why' : null)
// ── end owr-s2-13

// ── owr-s2-37a step 6 (look round 6 M-59; prototype files.js:67 "Who can see it": ONE choice of three — Office only · the customer · Floor) ──
/** Who can see the file in the window: the choice pressed (a file the floor and the customer both see, from before, presses both). */
export type DetailSee = 'OFFICE' | 'CUSTOMER' | 'FLOOR'
/**
 * The visibility of one choice of the window: the office always; the customer (PARTNER) OR the floor (FLOOR) — the design's ONE choice; a
 * link the file has stays (its own page sets it). Pressing what is pressed changes nothing (the caller compares).
 */
export function detailSeeTo(current: readonly FileAudience[], to: DetailSee): readonly FileAudience[] {
  const others = current.filter((one) => one !== 'OFFICE' && one !== 'PARTNER' && one !== 'FLOOR')
  return to === 'CUSTOMER' ? ['OFFICE', ...others, 'PARTNER'] : to === 'FLOOR' ? ['OFFICE', ...others, 'FLOOR'] : ['OFFICE', ...others]
}
/** The same audiences, in any order. */
export const sameAudiences = (a: readonly FileAudience[], b: readonly FileAudience[]): boolean => a.length === b.length && a.every((one) => b.includes(one))
/**
 * Why the Floor choice waits for this file (null: it may go) — the floor wall and the share rule, said BEFORE the server refuses: a priced
 * file never goes to a floor (B-CP-014: the floor sees no price), a measurement sheet never (body data: the database refuses FLOOR on it),
 * and the floor is a site's: the read's `floorSiteId` (the site of the order's live work orders, when ONE) — none yet, or more than one,
 * holds it. Who may share at all is the window's own `who` (files.manage; the server checks the site again).
 */
export type FloorHeld = 'priced' | 'sheet' | 'noSite'
export function floorChoiceHeld(file: Pick<OrderFile, 'priced' | 'bodyData'>, siteId: string | null | undefined): FloorHeld | null {
  if (file.priced) return 'priced'
  if (file.bodyData) return 'sheet'
  return siteId ? null : 'noSite'
}
// ── end owr-s2-37a step 6

// ── owr-s2-38 step 5 (S4's find, LF2/shared-asks.md: the bulk "Who can see N…" sent no `floorSiteId` for a file that keeps FLOOR, so the
// server refused the whole act — `PUT /files/:id/visibility` asks the site whenever FLOOR is in, platform/files/rules.ts sharingProblems) ──
/**
 * The floor site a visibility change sends — the ONE rule of "Versions and details…" (one file) and "Who can see N…" (the chosen files):
 * a new visibility with FLOOR in it (kept or taken) names the order's floor site (`siteId`: the site of the order's live work orders, when
 * ONE — the read's `floorSiteId`); without FLOOR it names none. `null`: FLOOR is in but there is no ONE site — the change is held, never a
 * refused send. The floor wall stays the server's: a priced file never goes to a floor (B-CP-014), a sheet never.
 */
export function floorSiteFor(visibility: readonly FileAudience[], siteId: string | null | undefined): { readonly site: string | null } | null {
  if (!visibility.includes('FLOOR')) return { site: null }
  return siteId ? { site: siteId } : null
}
/**
 * "Who can see N…" (one file or the chosen ones): the files whose visibility the choice changes, each with its new visibility and its
 * floor site (floorSiteFor) — a file that keeps FLOOR names the order's floor site, as "Versions and details…" does. `'floorSite'`: a
 * change keeps FLOOR but the order has no ONE site — nothing is sent (the window says why).
 */
export function whoCanSeeChangesOf<T extends Pick<ActItem, 'visibility'>>(items: readonly T[], to: 'OFFICE' | 'CUSTOMER', siteId: string | null | undefined): { readonly item: T; readonly next: readonly FileAudience[]; readonly site: string | null }[] | 'floorSite' {
  const out: { item: T; next: readonly FileAudience[]; site: string | null }[] = []
  for (const item of items) {
    if (to === 'CUSTOMER' ? item.visibility.includes('PARTNER') : !item.visibility.includes('PARTNER')) continue
    const next = visibilityTo(item.visibility, to)
    const floor = floorSiteFor(next, siteId)
    if (!floor) return 'floorSite'
    out.push({ item, next, site: floor.site })
  }
  return out
}
// ── end owr-s2-38 step 5

/** Who can see: the visibility a file takes — shared with the customer (the floor or link it has stays), or taken back (the rest stays). */
export function visibilityTo(current: readonly FileAudience[], to: 'OFFICE' | 'CUSTOMER'): readonly FileAudience[] {
  const others = current.filter((one) => one !== 'OFFICE' && one !== 'PARTNER')
  return to === 'CUSTOMER' ? ['OFFICE', ...others, 'PARTNER'] : ['OFFICE', ...others]
}
// ── end F-OF-302 / F-OF-303
