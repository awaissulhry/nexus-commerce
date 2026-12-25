import type { MediaOp, MediaSetRef } from '@nexus/shared/media-plan'
import { parseMediaFileName, versionGroups, type FileNameContext, type ParsedFileName } from '@nexus/shared/media-plan-files'

import { languageWord } from './libraryModel'
import { cardOf, setRows, valueLabel, viewAxis, viewStack, type LayerView, type MediaRead } from './model'
import { slotName, viewOf, type PlaceRef } from './places'
import type { UploadAnswer, UploadTarget } from './imagesApi'

/**
 * Images rebuild P4b — the upload dialog's logic (PLAN.md §4.6, §5.5), pure so it is tested without a browser.
 *
 * Each dropped file becomes a row: the set, position and language read from its name (every guess can be changed), and
 * what the library's duplicate check said once it was uploaded. "Place" turns the rows into plan edits: each set gets
 * its photos at their positions; files that differ only by language are versions of one photo, placed once.
 */

export type UploadStatus =
  | { kind: 'waiting' }
  | { kind: 'uploading' }
  /** Every byte has left; the server keeps it. */
  | { kind: 'saving' }
  /** A new photo in the library. */
  | { kind: 'new'; assetId: string }
  /** The same bytes are already in the library: that photo is used. */
  | { kind: 'exact'; assetId: string }
  /** It looks like a library photo: the person says if it is that one, or keeps both. */
  | { kind: 'similar'; candidate: { id: string; url: string; label: string } }
  /** `part`: how much of it had left when the line broke (0–1). */
  | { kind: 'failed'; message: string; part?: number }

export interface UploadRow {
  key: string
  fileName: string
  preview: string | null
  set: MediaSetRef
  /** 1-based; null = the end of the set. */
  position: number | null
  language: string
  swatch: boolean
  base: string
  reason: string
  /** False: the file's name does not say where it goes. */
  certain?: boolean
  status: UploadStatus
  /** For a "looks like" file: place the library photo (`use`), upload this file too (`upload`), or nobody said yet. */
  choice: 'ask' | 'use' | 'upload'
  /** Into a photo set, into the library only, or nobody knows yet: its name says nothing. */
  goes: 'set' | 'library' | 'ask'
}

/** One line of the upload window. */
export interface UploadItem extends UploadRow {
  size: number
  /** How much of it has left (0–1). */
  part: number
  /** What a channel will say about the photo ("640 px. Amazon wants 1,000 px or more …"). */
  notes: string[]
  /** The place it was dropped on; null = the place the window says. */
  at: PlaceRef | null
  /** Files that go to their slots together and by themselves, as soon as all of them are in; null = a person presses the button. */
  batch: string | null
  /** It came in before this page was opened: the browser does not have the file any more. */
  away: boolean
  /** Its place was chosen by hand: the switch "Slot" leaves it alone. */
  byHand: boolean
  /** Files that name one size, which shows the photos of its colour: added to those, or the size shows only these. */
  whole?: 'add' | 'replace'
  /** What the name said, for the way back to "By file name". */
  byName: Pick<UploadRow, 'set' | 'position' | 'swatch' | 'goes'>
}
export const named = (row: UploadRow): UploadItem['byName'] => ({ set: row.set, position: row.position, swatch: row.swatch, goes: row.goes })

/** The names each value of the picture axis goes by: its label and its dictionary code (`color:black` → "black"). */
export function fileNameContext(read: MediaRead): FileNameContext {
  const { axis } = viewAxis(read, viewStack(read, { layer: 'SHARED' }))
  const info = read.family.axes.find(a => a.code === axis)
  return {
    values: (info?.values ?? []).map(v => {
      const code = v.key.slice(v.key.indexOf(':') + 1).replace(/^text:/, '')
      return { key: v.key, label: valueLabel(read, v.key), names: [...new Set([code, v.label].filter(Boolean))] }
    }),
    skus: read.family.variants.map(v => ({ productId: v.productId, sku: v.sku, value: (axis && v.values[axis]) || null })),
  }
}

/**
 * Size charts in the five shop languages are read as the shared rule's own word: `groessentabelle_DE.png` and `guide_tailles_FR.png`
 * are for every colour and two languages of one photo, and the "de" of "guia de tallas" is not German.
 */
const CHART = /gr(?:oe|o|ö)(?:ss|ß)entabelle|ma(?:ss|ß)tabelle|guide[ _-]?(?:des[ _-]?)?tailles|tableau[ _-]?(?:des[ _-]?)?tailles|gu[ií]a[ _-]?(?:de[ _-]?)?tallas|tabla[ _-]?(?:de[ _-]?)?tallas/i

export function rowFromFile(key: string, fileName: string, preview: string | null, context: FileNameContext): UploadRow {
  const parsed: ParsedFileName = parseMediaFileName(fileName.normalize('NFC').replace(CHART, 'sizechart'), context)
  return { key, fileName, preview, ...parsed, status: { kind: 'waiting' }, choice: 'ask', goes: parsed.certain ? 'set' : 'ask' }
}

/** What the server kept of a file, as the window's status. */
export function statusOf(answer: Pick<UploadAnswer, 'state' | 'photo' | 'looksLike' | 'message'>): UploadStatus {
  if (answer.state === 'READY' && answer.photo) return { kind: 'new', assetId: answer.photo.id }
  if (answer.state === 'SAME' && answer.photo) return { kind: 'exact', assetId: answer.photo.id }
  if (answer.state === 'LOOKS_ALIKE' && answer.looksLike) return { kind: 'similar', candidate: answer.looksLike }
  if (answer.state === 'SAVING') return { kind: 'saving' }
  return { kind: 'failed', message: answer.message ?? 'The file could not be saved. Try again.' }
}

/** A file that came in before and still waits: at the slot where it was dropped, else where its name says. */
export function itemFromAnswer(answer: UploadAnswer, context: FileNameContext, placeOf: (target: UploadTarget) => PlaceRef | null): UploadItem {
  const row = rowFromFile(answer.id, answer.fileName, answer.photo?.url ?? answer.looksLike?.url ?? null, context), target = answer.target
  return { ...row, ...(target?.set ? { set: target.set, position: target.position ?? null, goes: 'set' as const, certain: true, swatch: !!target.swatch } : {}), ...(target?.language ? { language: target.language } : {}),
    status: statusOf(answer), size: answer.fileSize, part: 1, notes: answer.notes, at: target?.set ? placeOf(target) : null, batch: null, away: true, byHand: false, byName: named(row) }
}

export const isMoving = (row: Pick<UploadRow, 'status'>) => row.status.kind === 'waiting' || row.status.kind === 'uploading' || row.status.kind === 'saving'
/** It waits for a word of the person: which place, is it that photo, or try again. */
export const needsWord = (row: Pick<UploadRow, 'status' | 'choice' | 'goes'>) => row.goes === 'ask' || row.status.kind === 'failed' || (row.status.kind === 'similar' && row.choice === 'ask')

/** The window's order: what stopped, what needs a look, what is on its way, what waits, what is ready. */
export function uploadOrder(items: readonly UploadItem[]): UploadItem[] {
  const rank = (i: UploadItem) => i.status.kind === 'failed' ? 0 : needsWord(i) || i.notes.length ? 1 : i.status.kind === 'uploading' || i.status.kind === 'saving' ? 2 : i.status.kind === 'waiting' ? 3 : 4
  return items.map((item, i) => ({ item, i })).sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i).map(x => x.item)
}

/** The files of a batch once none of them is on its way any more: they go to their slots in one step. */
export function settledBatches(items: readonly UploadItem[]): UploadItem[][] {
  return [...new Set(items.map(i => i.batch).filter((b): b is string => !!b))].map(batch => items.filter(i => i.batch === batch)).filter(list => !list.some(isMoving))
}

/** From this many files of one size on, a person says once if they are added or are the whole row of that size. */
export const WHOLE_FROM = 3
/** The size a file names, when that size shows the photos of its colour until now; dropped by hand or not, it keeps them. */
const joinsColour = (item: Pick<UploadItem, 'set' | 'goes' | 'swatch' | 'whole'>, rows: ReturnType<typeof setRows>) => item.goes === 'set' && !item.swatch && item.set.startsWith('sku:') && item.whole !== 'replace' && rows.find(r => r.ref === item.set)?.source === null
/** A photo of one size goes behind the photos of its colour: the number in its name is no slot there. */
export function behindColour(read: MediaRead, view: LayerView, items: readonly UploadItem[]): UploadItem[] {
  const rows = setRows(read, view, { skus: true })
  return items.map(item => !item.byHand && joinsColour(item, rows) ? { ...item, position: null } : item)
}
/** The sizes of a press that must first take the photos of their colour as their own. */
export function sizesThatJoin(read: MediaRead, view: LayerView, items: readonly UploadItem[]): string[] {
  const rows = setRows(read, view, { skus: true })
  return [...new Set(items.filter(item => joinsColour(item, rows)).map(item => item.set.slice(4)))]
}
/** Sizes with a whole set of files (`WHOLE_FROM`): the window asks "add or replace" once for all of them. */
export function wholeSizes(read: MediaRead, place: PlaceRef, items: readonly UploadItem[]): { items: UploadItem[]; skus: string[]; answer: UploadItem['whole'] } {
  const named = items.filter(item => !item.byHand && !item.batch && item.status.kind !== 'failed' && joinsColour({ ...item, whole: undefined }, setRows(read, uploadView(item, place), { skus: true })))
  const sets = [...new Set(named.map(item => item.set))].filter(set => named.filter(item => item.set === set).length >= WHOLE_FROM), found = named.filter(item => sets.includes(item.set))
  return { items: found, skus: sets.map(set => rowName(read, set)), answer: found.every(item => item.whole) ? found[0]?.whole : undefined }
}

/** The library photo a row places, once its upload answered; null while waiting or when it failed. */
export function placedAsset(row: UploadRow): string | null {
  const s = row.status
  if (s.kind === 'new' || s.kind === 'exact') return s.assetId
  if (s.kind === 'similar' && row.choice === 'use') return s.candidate.id
  return null
}

/** Rows that are language versions of one photo (same set and name apart from the language), by row key. */
export function versionRows(rows: readonly UploadRow[]): string[][] {
  return [...versionGroups(rows.map(r => ({ id: r.key, parsed: { set: r.set, position: r.position, language: r.language, swatch: r.swatch, base: r.base, reason: r.reason } }))).values()]
}

/** The version of a group that is placed: the main language, else the first file. */
function placedVersion(group: readonly UploadRow[], mainLanguage: string) {
  return group.find(r => r.language === mainLanguage) ?? group[0]
}

export interface Placement { ops: MediaOp[]; sets: Array<{ ref: MediaSetRef; label: string; count: number }>; skipped: string[] }

/**
 * The plan edits that put the rows in their sets on one layer. A photo already in its set is skipped (named in
 * `skipped`), never refused; a swatch file sets its value's swatch. Positions are honoured in order; the rest go to the
 * end, in file order.
 */
export function placementOps(read: MediaRead, view: LayerView, rows: readonly UploadRow[]): Placement {
  const current = new Map(setRows(read, view, { skus: true }).map(r => [r.ref, r]))
  // The duplicate check may answer with another SKU's copy of a picture: the plan gets its library card, and any copy
  // or language version counts as the photo already there.
  const card = cardOf(read)
  const group = new Map(read.library.map(a => [a.id, a.versionGroupId ?? a.id]))
  const photo = (id: string) => group.get(card(id)) ?? card(id)
  const asset = (row: UploadRow) => card(placedAsset(row)!)
  const ready = rows.filter(r => r.goes === 'set' && placedAsset(r))
  const versions = versionRows(ready)
  const dropped = new Set(versions.flatMap(g => { const keep = placedVersion(ready.filter(r => g.includes(r.key)), read.mainLanguage); return g.filter(k => k !== keep.key) }))
  const ops: MediaOp[] = []
  const skipped: string[] = []
  const bySet = new Map<MediaSetRef, UploadRow[]>()
  for (const row of ready) {
    if (dropped.has(row.key)) continue
    if (row.swatch && row.set.startsWith('value:')) { ops.push({ op: 'swatch', value: row.set.slice('value:'.length), assetId: asset(row) }); continue }
    bySet.set(row.set, [...(bySet.get(row.set) ?? []), row])
  }
  const sets: Placement['sets'] = []
  for (const [ref, list] of bySet) {
    const have = new Set((current.get(ref)?.items ?? []).map(photo))
    const fresh = list.filter(r => { const id = asset(r); if (have.has(photo(id))) { skipped.push(r.fileName); return false } have.add(photo(id)); return true })
    if (!fresh.length) continue
    const placedAt = [...fresh.filter(r => r.position !== null).sort((a, b) => a.position! - b.position!), ...fresh.filter(r => r.position === null)]
    let length = current.get(ref)?.items.length ?? 0
    const atEnd: string[] = []
    for (const row of placedAt) {
      const id = asset(row)
      if (row.position === null || row.position - 1 >= length) atEnd.push(id)
      else { ops.push({ op: 'insert', set: ref, assetIds: [id], index: row.position - 1 }); length++ }
    }
    if (atEnd.length) ops.push({ op: 'insert', set: ref, assetIds: atEnd })
    sets.push({ ref, label: current.get(ref)?.label ?? ref, count: fresh.length })
  }
  return { ops, sets, skipped }
}

/**
 * What the library write needs: each new photo's language, and the groups of language versions. A photo that was
 * already in the library is never re-labelled; when it is one of the versions, the new files join it (and its group).
 */
export function libraryUpdate(rows: readonly UploadRow[]) {
  const ready = rows.filter(r => r.goes !== 'ask' && (r.status.kind === 'new' || r.status.kind === 'exact'))
  const id = (r: UploadRow) => placedAsset(r)!
  const groups = versionRows(ready).map(keys => {
    const members = keys.map(k => ready.find(r => r.key === k)!)
    const fresh = [...new Set(members.filter(r => r.status.kind === 'new').map(id))]
    const existing = members.find(r => r.status.kind === 'exact')
    return { ids: fresh, join: existing ? id(existing) : null }
  }).filter(g => g.ids.length > (g.join ? 0 : 1))
  return { languages: ready.filter(r => r.status.kind === 'new').map(r => ({ id: id(r), languageTag: r.language })), groups }
}

/** The layer a file goes to: safety photos are one set for all Amazon markets, whatever market the window says. */
export function uploadView(item: Pick<UploadItem, 'set' | 'at'>, place: PlaceRef): LayerView {
  const at = item.at ?? place
  return viewOf(item.set === 'safety' ? { ...at, market: null } : at)
}

/** Where each file will stand (0 = MAIN) once all of them are placed: a set has no holes, so slot 7 of three photos is slot 3. */
export function plannedSlots(read: MediaRead, place: PlaceRef, items: readonly UploadItem[]): Map<string, number> {
  const out = new Map<string, number>(), groups = new Map<string, UploadItem[]>()
  for (const item of items) if (item.goes === 'set' && !item.swatch) { const key = `${JSON.stringify(uploadView(item, place))}|${item.set}`; groups.set(key, [...(groups.get(key) ?? []), item]) }
  for (const group of groups.values()) {
    const view = uploadView(group[0], place), rows = setRows(read, view, { skus: true }), list = behindColour(read, view, group)
    const axis = viewAxis(read, viewStack(read, view)).axis, colour = axis && list[0].set.startsWith('sku:') && group.some(item => joinsColour(item, rows)) ? read.family.variants.find(v => v.productId === list[0].set.slice(4))?.values[axis] : null
    let length = (colour ? rows.find(r => r.ref === `value:${colour}`) : rows.find(r => r.ref === list[0].set))?.items.length ?? 0
    const versions = versionRows(list), first = (key: string) => { const group = versions.find(g => g.includes(key)); return group ? placedVersion(list.filter(r => group.includes(r.key)), read.mainLanguage).key : key }
    const heads = list.filter(r => first(r.key) === r.key)
    for (const row of [...heads.filter(r => r.position !== null).sort((a, b) => a.position! - b.position!), ...heads.filter(r => r.position === null)]) {
      const index = row.position === null ? length : Math.min(row.position - 1, length)
      for (const [key, at] of out) if (at >= index && list.some(r => r.key === key)) out.set(key, at + (row.position !== null && row.position - 1 < length ? 1 : 0))
      out.set(row.key, index); length++
    }
    for (const row of list) if (!out.has(row.key)) out.set(row.key, out.get(first(row.key))!)
  }
  return out
}

/** "Black · 7", "Common · 2 · German", "Safety · PS6", "Black · swatch", "Library only". */
export function goesWords(read: MediaRead, item: UploadItem, slot: number | undefined): string {
  if (item.goes === 'ask') return ''
  if (item.goes === 'library') return 'Library only'
  return [rowName(read, item.set), item.swatch ? 'swatch' : slot === undefined ? null : item.set === 'safety' ? `PS${slot + 1}` : slotName(slot), item.language === 'zxx' ? null : languageWord(item.language)].filter(Boolean).join(' · ')
}
/** A row's name for a person. */
export function rowName(read: MediaRead, ref: MediaSetRef): string {
  return ref === 'common' ? 'Common' : ref === 'safety' ? 'Safety' : ref.startsWith('value:') ? valueLabel(read, ref.slice(6)) : read.family.variants.find(v => v.productId === ref.slice(4))?.sku ?? 'One SKU'
}
