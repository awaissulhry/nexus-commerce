'use client'

import { PageMark } from '@/app/_shared/PageMark'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ArrowLeft, ArrowRight, Columns2, CopyPlus, Download, FileArchive, Hand, Images, Maximize2, MoreHorizontal, Redo2, Star, Trash2, Undo2, Upload, X } from 'lucide-react'
import type { MediaOp, MediaSetRef } from '@nexus/shared/media-plan'

import { Banner, Drawer, FileDropzone, Listbox, Menu, useNarrow, useToast, type MenuItemDef } from '@/design-system/components'
import { AliasMark, Button, SegmentedControl, ToolbarButton, ToolbarDivider } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'

import { MASTER_SCOPE } from '../../types'
import { useStudioScope } from '../../contracts'
import { useScopeGate } from '../../ScopeGate'
import { LifestyleGenerator } from '../ai/LifestyleGenerator'
import { DamPicker } from '../dam/DamPicker'
import { BelowBoard, type BelowTab } from './BelowBoard'
import { BringInWindow } from './BringInWindow'
import { boardOf, capital, axisWord, familyWords, holds, insertOps, liveOps, moveOps, ownFirst, photoLabel, photoOf, rowView, skuRow, type BoardRow, type BoardTile } from './board'
import { chooseFiles } from './chooseFiles'
import { CompareWindow } from './CompareWindow'
import { bringIn } from './imagesApi'
import { EVERYTHING, findPhotos, libraryFacts, type LibraryQuery } from './libraryModel'
import { LibraryRoom } from './LibraryRoom'
import { CHANNEL_LABEL, copyFromOps, followAllOps, valueLabel, viewAddress, viewAxis, viewStack, type LayerView, type MediaRead } from './model'
import { PhotoLibrary, type AddTarget } from './PhotoLibrary'
import { PhotoWindow } from './PhotoWindow'
import { setPhotoPublish } from './photoPublish'
import { PickPhotoWindow, type PickAsk } from './PickPhotoWindow'
import { PlaceList, PlaceNote } from './PlaceList'
import { placeNote, readsOnOpen } from './placeNote'
import { placeId, placeLayouts, placeLines, saleRows, samePlace, viewOf, type PlaceLine, type PlaceRef } from './places'
import { PublishWindow } from './PublishWindow'
import { SamePhotoDialog } from './SamePhotoDialog'
import { runWords } from './sent'
import { withShortNames } from './shortNames'
import { SlotBoard, type Carry, type Coming } from './SlotBoard'
import { sortFiles } from './uploadFiles'
import { fileNameContext, isMoving } from './uploadModel'
import { uploadStoreOf, useUploads } from './uploadStore'
import { UploadWindow } from './UploadWindow'
import type { MediaPlanState } from './useMediaPlan'
import { usePhotoActions, type Said } from './usePhotoActions'
import { usePlaceChoice } from './usePlaceChoice'
import { usePlaces } from './usePlaces'
import { usePlacing } from './usePlacing'
import { usePublish } from './usePublish'
import { useZip } from './useZip'
import { VideosWindow } from './VideosWindow'
import { ZipWindow } from './ZipWindow'
import page from './planPage.module.css'
import s from './mediaPage.module.css'
import touch from './finger.module.css'

type Win = 'upload' | 'publish' | 'compare' | 'bring' | 'scene' | 'nexus' | 'videos' | null
/** Below this width the library opens in a drawer; below the second one the page is the phone's. */
const WIDE = 1120, NARROW = 780
/** One edit holds at most 50 steps (the server's limit). */
const STEPS = 50

/** Places this window read by itself already: once is enough, also after another tab. */
const readOnce = new Set<string>()
const LOOKS = 1500

function useWidth(narrowScreen: boolean) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setWidth(el.getBoundingClientRect().width)
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const known = width ?? (narrowScreen ? 0 : WIDE)
  return [ref, known < NARROW, known >= WIDE] as const
}

/**
 * Studio › Images (2026-12-24): one page for all photos of a product and all places that show them. Left the places, in the
 * middle the slots of the chosen place with what is on sale beneath, right the library. Everything is computed from one read of
 * the family, so another place stands at once; every edit is shown at once, saved by itself, and has an Undo.
 */
export function MediaPlanPage({ read: raw, plan }: { read: MediaRead; plan: MediaPlanState }) {
  const { marketplaces, setTab } = useStudioScope(), gate = useScopeGate(), { toast } = useToast()
  const canEdit = usePermission('products.images.edit'), canPublish = usePermission('products.publish')
  const editHeld = canEdit ? null : 'Your role can look at photos, but not change them.'
  const read = useMemo(() => withShortNames(raw), [raw]), rootId = read.rootId
  const [box, narrow, wide] = useWidth(useNarrow())

  // ── The places ──
  const languagesOf = useCallback((channel: string, market: string) => marketplaces.find(m => m.channel === channel && m.code === market)?.languages ?? [], [marketplaces])
  const layouts = useMemo(() => placeLayouts(read, languagesOf), [read, languagesOf]), facts = useMemo(() => libraryFacts(read, layouts), [read, layouts])
  const { here, missing, pick } = usePlaceChoice(read)
  const saved = useMemo(() => JSON.stringify([read.layers.map(l => [l.key, l.revision]), read.library.map(a => [a.id, a.versionGroupId, a.languageTag])]), [read])
  const places = usePlaces(rootId, here, saved)
  const lines = useMemo(() => placeLines(read, places.places, layouts), [read, places.places, layouts])
  const line = lines.find(l => l.id === placeId(here)) ?? lines[0], at = layouts.get(line.id) ?? null, place = places.of(line.at), view: LayerView = viewOf(line.at), d = line.d
  const board = useMemo(() => {
    const made = boardOf(read, at, place), hold = (row: BoardRow): BoardRow => editHeld ? { ...row, held: row.held ?? editHeld, reset: null } : row
    return { ...made, common: hold(made.common), values: made.values.map(hold), safety: made.safety && hold(made.safety) }
  }, [read, at, place, editHeld])

  // ── What is open ──
  const [win, setWin] = useState<Win>(null), [photoId, setPhotoId] = useState<string | null>(null), [pickAsk, setPickAsk] = useState<PickAsk | null>(null), [pair, setPair] = useState<{ a: string; b: string; kind?: 'same' | 'versions' } | null>(null)
  const [tab, setBelow] = useState<BelowTab>('live'), [allSkus, setAllSkus] = useState(false), [openSku, setOpenSku] = useState<string | null>(null), [drawer, setDrawer] = useState(false), [room, setRoom] = useState(false)
  const [query, setQuery] = useState<LibraryQuery>(EVERYTHING), [pickedRaw, setPicked] = useState<string[]>([]), [target, setTarget] = useState('')
  const [carry, setCarry] = useState<Carry | null>(null), [dropping, setDropping] = useState(false), [left, setLeft] = useState<string[]>([]), [uploadPlace, setUploadPlace] = useState<PlaceRef>(line.at)
  const picked = useMemo(() => pickedRaw.filter(id => read.library.some(a => a.id === id)), [pickedRaw, read.library])
  useEffect(() => { setCarry(null); setOpenSku(null) }, [line.id])
  const sku = useMemo(() => { const row = openSku ? skuRow(read, at, board, openSku, place) : null; return row && editHeld ? { ...row, held: editHeld, reset: null } : row }, [read, at, board, openSku, place, editHeld])
  const rows = useMemo(() => [board.common, ...board.values, ...(sku ? [sku] : []), ...(board.safety ? [board.safety] : [])], [board, sku])
  const colourOf = (row: BoardRow | null) => row?.kind === 'sku' ? board.values.find(v => v.value === row.value) ?? board.common : null

  // ── Edits ──
  const [said, setSaid] = useState<Said | null>(null), inWindow = useRef<((next: Said) => void) | null>(null)
  inWindow.current = photoId ? next => setSaid(next.undo ? { text: next.text, undo: () => { setSaid({ text: 'It is as before.' }); next.undo!() } } : next) : null
  const actions = usePhotoActions(read, facts, plan, inWindow), { edit, say } = actions
  // The window closes: its last Undo goes on as the message of the page.
  useEffect(() => { if (photoId || !said) return; if (said.undo) say(said.text, said.undo); setSaid(null) }, [photoId, said, say])
  const forHere = line.d ? ` for ${line.title}` : ''
  const there = (label: string, row: BoardRow) => toast(`${label} is in ${row.label} already.`, 'info')
  const putPhotos = (row: BoardRow, index: number, carried: Carry, copy: boolean) => {
    if (row.held) { toast(row.held, 'info'); return }
    const from = carried.from && !copy ? rows.find(r => r.ref === carried.from) ?? null : null
    if (from && (from.kind === 'safety') !== (row.kind === 'safety') && line.at.market) {
      // The two rows belong to two layers (all markets, this market): in there, then out here.
      const { ops } = insertOps(read, row, carried.ids, index, colourOf(row))
      if (!ops.length) { there(carried.label, row); return }
      void edit(rowView(line.at, row), ops, `Move ${carried.label} to ${row.label}`).then(ok => { if (ok) void edit(rowView(line.at, from), [...ownFirst(from, colourOf(from)), { op: 'remove', set: from.ref, assetId: carried.ids[0] }], `Take ${carried.label} out of ${from.label}`) })
      return
    }
    if (from) {
      const ops = moveOps(read, from, carried.ids[0], row, index, { from: colourOf(from), to: colourOf(row) })
      if (ops.length) void edit(rowView(line.at, row), ops, from.ref === row.ref ? `Move ${carried.label}` : `Move ${carried.label} to ${row.label}`, from.ref === row.ref ? `${carried.label} is in its new slot${forHere}.` : `${carried.label} is in ${row.label}${forHere}.`)
      else if (from.ref !== row.ref) there(carried.label, row)
      return
    }
    const { ops, added } = insertOps(read, row, carried.ids, index, colourOf(row))
    if (!ops.length) { there(carried.label, row); return }
    void edit(rowView(line.at, row), ops, `Add ${added.length === 1 ? photoLabel(read, added[0]) : `${added.length} photos`} to ${row.label}`, `${added.length === 1 ? `${photoLabel(read, added[0])} is` : `${added.length} photos are`} in ${row.label}${forHere}.`)
  }
  const takeOut = (row: BoardRow, tile: BoardTile) => void edit(rowView(line.at, row), [...ownFirst(row, colourOf(row)), { op: 'remove', set: row.ref, assetId: tile.id }], `Take ${photoLabel(read, tile.shown)} out of ${row.label}`, `${photoLabel(read, tile.shown)} is out of the slot. It stays in the library.`)
  const reset = (row: BoardRow) => { if (row.reset) void edit(row.reset.view, [{ op: 'follow', set: row.ref }], `Reset ${row.label}`, row.kind === 'sku' ? `${row.label} shows the photos of its colour again.` : `${row.label} shows ${row.reset.text.includes('all Amazon') ? 'the photos of all markets' : 'the shared photos'} again${forHere}.`) }
  const setSwatch = (value: string, id: string | null) => void edit(view, [{ op: 'swatch', value, assetId: id ?? (d ? null : undefined) }], `Swatch of ${valueLabel(read, value)}`, id ? `${photoLabel(read, id)} is the swatch of ${valueLabel(read, value)}${forHere}.` : `${valueLabel(read, value)} has no swatch now${forHere}.`)

  /** Another place that can hold the same photo: Shared, a listing, or an Amazon market with photos of its own. */
  const holders = lines.filter(l => !samePlace(l.at, line.at) && (!l.d || l.d.targetable) && (!l.at.market || l.summary?.ownPhotos))
  const holderName = (l: PlaceLine) => !l.d ? 'Shared photos' : l.channel === 'AMAZON' ? `Amazon${l.at.market ? ` ${l.at.market}` : ', all markets'}` : l.title.replace(' · ', ' ')
  const menuOf = (row: BoardRow, tile: BoardTile): MenuItemDef[] => {
    const label = photoLabel(read, tile.shown), index = tile.index!, move = (to: number) => putPhotos(row, to, { ids: [tile.id], from: row.ref, label }, false)
    const also = (id: string, ref: MediaSetRef, name: string, words: string, ref_: PlaceRef): MenuItemDef => { const held = holds(read, ref_, ref, tile.id), on = held !== null
      return { id, label: words, checked: on, onSelect: () => void edit(viewOf(ref_), on ? [{ op: 'remove', set: ref, assetId: held }] : [{ op: 'insert', set: ref, assetIds: [tile.id] }], `${on ? 'Take' : 'Put'} ${label} ${on ? 'out of' : 'in'} ${name}`, `${label} is ${on ? 'out of' : 'also in'} ${name}.`) } }
    return [
      { id: 'h', heading: true, label: `${label} · ${row.label} ${tile.slot ?? ''}`.trim() },
      { id: 'open', label: 'Open the photo', icon: <Maximize2 size={14} aria-hidden />, onSelect: () => setPhotoId(photoOf(read, tile.shown)?.id ?? null) },
      ...(row.held ? [] : [
        ...(index > 0 ? [{ id: 'main', label: row.kind === 'value' || row.kind === 'sku' ? 'Make it the MAIN photo' : 'Make it the first one', icon: <Star size={14} aria-hidden />, onSelect: () => move(0) }] : []),
        // With a mouse a photo is dragged; by touch the menu moves it.
        ...(narrow ? [...(index > 0 ? [{ id: 'left', label: 'Move left', icon: <ArrowLeft size={14} aria-hidden />, onSelect: () => move(index - 1) }] : []), ...(index < row.own - 1 ? [{ id: 'right', label: 'Move right', icon: <ArrowRight size={14} aria-hidden />, onSelect: () => move(index + 1) }] : []),
          { id: 'carry', label: 'Move to another slot', icon: <Hand size={14} aria-hidden />, onSelect: () => setCarry({ ids: [tile.id], from: row.ref, label }) }] : []),
        ...(row.kind === 'safety' || row.kind === 'sku' ? [] : [{ id: 's1', separator: true }, { id: 'h1', heading: true, label: 'Also use in …' },
          ...[board.common, ...board.values].filter(r => r.ref !== row.ref).map(r => also(`here:${r.ref}`, r.ref, `${r.label}${forHere}`, r.kind === 'common' ? `Common: every ${board.axis?.word ?? 'size'}` : r.label, line.at)),
          ...holders.map(l => also(`there:${l.id}`, row.ref, `${row.label} for ${l.title}`, `${row.label} · ${holderName(l)}`, l.at))]),
        { id: 's2', separator: true }, { id: 'out', label: 'Take it out of the slot', icon: <X size={14} aria-hidden />, onSelect: () => takeOut(row, tile) }]),
    ]
  }

  // ── Uploads ──
  const store = useMemo(() => uploadStoreOf(rootId), [rootId]), items = useUploads(store), context = useMemo(() => fileNameContext(read), [read])
  store.languageOf = id => photoOf(read, id)?.languageTag ?? 'zxx'
  useEffect(() => { void store.restore(context) }, [store, context])
  const openUpload = useCallback((where: PlaceRef = line.at) => { setUploadPlace(where); setWin('upload'); setDrawer(false) }, [line.at])
  const take = useCallback((files: readonly File[]) => { const sorted = sortFiles(files); if (sorted.left.length) setLeft(list => [...list, ...sorted.left]); return sorted }, [])
  const addFiles = useCallback((files: File[]) => { const { take: good } = take(files); if (good.length) store.add(good, context) }, [context, store, take])
  /** Files on a slot: they go into it by themselves, nobody presses anything more. */
  const filesTo = (row: BoardRow, index: number, files: File[]) => {
    if (row.held) { toast(row.held, 'info'); return }
    const { take: good, left: out } = take(files)
    if (out.length) openUpload()
    if (good.length) store.add(good, context, { at: line.at, set: row.ref, position: index + 1, batch: crypto.randomUUID(), target: { address: viewAddress(read, rowView(line.at, row)), set: row.ref, position: index + 1 } })
  }
  const filesToLibrary = (files: File[]) => { const { take: good, left: out } = take(files); if (out.length) openUpload(); if (good.length) store.add(good, context, { goes: 'library', batch: crypto.randomUUID() }) }
  const placing = usePlacing({ read, plan, store, items, place: uploadPlace, layouts, onLook: () => openUpload(uploadPlace), say: actions.say, refuse: actions.refuse, steps: STEPS })
  const swatchFiles = (value: string, files: File[]) => { const { take: good } = take(files); if (good[0]) store.add([good[0]], context, { at: line.at, set: `value:${value}`, swatch: true, batch: crypto.randomUUID(), target: { address: viewAddress(read, view), set: `value:${value}`, swatch: true } }) }
  const coming = useMemo((): Coming[] => items.filter(i => i.batch && i.goes === 'set' && !i.swatch && isMoving(i) && samePlace(i.at ?? uploadPlace, line.at)).map(i => ({ row: i.set, index: (i.position ?? 1) - 1, part: i.part, name: i.fileName })), [items, line.at, uploadPlace])
  const moving = items.filter(isMoving).length, stopped = items.filter(i => i.status.kind === 'failed').length, waiting = items.filter(i => !i.batch && i.status.kind !== 'failed').length

  // ── Publish, ZIP ──
  const publishing = usePublish(rootId, run => { const said = runWords(run); toast(said.text, said.tone, { duration: 9000 }); places.refresh() })
  const publishHeld = canPublish ? null : 'Your role cannot publish. Ask an owner of this business to do it.', sending = publishing.open
  const publishWords = sending ? `Sending ${sending.total - sending.counts.WAITING - sending.counts.SENDING} of ${sending.total}` : places.places?.canPublish ? `Publish photos · ${places.places.canPublish}` : 'Publish photos'
  useEffect(() => { setPhotoPublish({ words: publishWords, open: () => { setPhotoId(null); setRoom(false); setWin('publish') } }) }, [publishWords])
  useEffect(() => () => setPhotoPublish(null), [])
  const amazon = d?.channel === 'AMAZON' ? d : read.destinations.find(x => x.channel === 'AMAZON' && x.targetable && x.markets.length) ?? null
  const zip = useZip({ read, amazon, here: line.at, saved, say: actions.say, refuse: actions.refuse })
  const readNow = (where: PlaceLine) => void places.readAgain(where.at).catch((e: Error) => actions.refuse(e.message))
  // Opened and never read: Nexus looks once what buyers see here. A failure stands on the page; it is not said twice.
  const { readAgain } = places, opens = readsOnOpen(line, place), openId = `${rootId}|${line.id}`, openAt = useRef(line.at)
  openAt.current = line.at
  useEffect(() => {
    if (!opens || readOnce.has(openId)) return
    const timer = window.setTimeout(() => { readOnce.add(openId); void readAgain(openAt.current).catch(() => undefined) }, LOOKS)
    return () => window.clearTimeout(timer)
  }, [opens, openId, readAgain])
  const act = (what: 'zip' | 'publish' | 'read') => { if (what === 'publish') setWin('publish'); else if (what === 'read') readNow(line); else zip.open(line.at.market) }

  // ── Library ──
  const targets = useMemo((): AddTarget[] => [...rows.filter(r => !r.held).map(r => ({ value: r.ref as string, label: r.label })), ...(editHeld ? [] : board.swatches.map(x => ({ value: `swatch:${x.value}`, label: `${valueLabel(read, x.value)} swatch`, one: true })))], [rows, board.swatches, read, editHeld])
  const into = targets.some(t => t.value === target) ? target : board.values.find(v => !v.held)?.ref ?? targets[0]?.value ?? ''
  const addTo = (to: AddTarget, idsToAdd: string[]) => {
    if (to.value.startsWith('swatch:')) setSwatch(to.value.slice(7), idsToAdd[0])
    else { const row = rows.find(r => r.ref === to.value); if (row) putPhotos(row, row.own, { ids: idsToAdd, from: null, label: idsToAdd.length === 1 ? photoLabel(read, idsToAdd[0]) : `${idsToAdd.length} photos` }, false) }
    setPicked([]); setDrawer(false)
  }
  const removePhotos = (list: string[]) => { if (editHeld) { toast(editHeld, 'info'); return } setPicked(p => p.filter(id => !list.includes(id))); setPhotoId(id => id && list.includes(id) ? null : id); void actions.remove(list) }
  const replacePhoto = (id: string) => {
    const from = read.library.find(a => a.id === id)
    if (!from) return
    if (editHeld) { toast(editHeld, 'info'); return }
    setPhotoId(null); setDrawer(false)
    setPickAsk({ title: `Replace ${from.label} everywhere`, subtitle: 'Choose the new photo. It goes into every slot of the old one.', not: id, onPick: to => actions.replace(from, to), onFile: (file, progress) => actions.replaceWithFile(from, file, progress) })
  }
  const swatchMenu = (value: string): MenuItemDef[] => {
    const now = board.swatches.find(x => x.value === value)?.assetId ?? null, name = valueLabel(read, value), one = picked.length === 1 ? picked[0] : null
    return [{ id: 'h', heading: true, label: `Swatch of ${name}` }, ...(now ? [{ id: 'open', label: 'Open the photo', icon: <Maximize2 size={14} aria-hidden />, onSelect: () => setPhotoId(now) }] : []),
      ...(editHeld ? [] : [...(one ? [{ id: 'one', label: `Use ${photoLabel(read, one)}`, onSelect: () => setSwatch(value, one) }] : []),
        { id: 'pick', label: 'Choose it from the library', icon: <Images size={14} aria-hidden />, onSelect: () => setPickAsk({ title: `Swatch of ${name}`, subtitle: 'The small round photo a buyer presses to choose this one.', files: false, onPick: async photo => setSwatch(value, photo.id) }) },
        { id: 'file', label: 'Upload a swatch', icon: <Upload size={14} aria-hidden />, onSelect: () => void chooseFiles().then(files => { if (files[0]) swatchFiles(value, files) }) },
        ...(now ? [{ id: 's', separator: true }, { id: 'out', label: 'Take it out', icon: <Trash2 size={14} aria-hidden />, onSelect: () => setSwatch(value, null) }] : [])])]
  }
  const library = <PhotoLibrary read={read} facts={facts} query={query} onQuery={setQuery} picked={picked} onPicked={setPicked} targets={targets} target={into} onTarget={setTarget} onAdd={addTo}
    onCarry={wide ? undefined : ids => { setCarry({ ids, from: null, label: ids.length === 1 ? photoLabel(read, ids[0]) : `${ids.length} photos` }); setPicked([]); setDrawer(false) }}
    onOpen={id => setPhotoId(id)} onReplace={replacePhoto} onDelete={removePhotos} onPair={(a, b) => { setDrawer(false); setPair({ a, b }) }} onFiles={filesToLibrary} onManage={() => { setDrawer(false); setRoom(true) }} onDragging={plan.hold} />
  const step = (by: 1 | -1) => { const list = findPhotos(read, facts, query), i = list.findIndex(a => a.id === photoId), next = list[i + by]; if (next) setPhotoId(next.id) }

  // ── Copy, reset, bring in ──
  const run = async (target_: LayerView, ops: MediaOp[], label: string, text: string) => { for (let i = 0; i < ops.length; i += STEPS) if (!(await edit(target_, ops.slice(i, i + STEPS), label, text))) return false; return true }
  const resetOps = d ? followAllOps(read, view) : []
  const copyMenu: MenuItemDef[] = d && !editHeld ? [{ id: 'h', heading: true, label: `Copy photos to ${line.title} from` },
    ...lines.filter(l => l.d?.targetable && !l.at.market && !samePlace(l.at, line.at)).map(l => ({ id: l.id, label: l.title, icon: l.mark !== null ? <AliasMark position={l.mark} /> : undefined, onSelect: () => {
      const ops = copyFromOps(read, l.d!, { layer: 'LISTING', destination: d.key, ...(line.at.market ? { market: line.at.market } : {}) }).filter(op => !line.at.market || !('set' in op) || op.set !== 'safety')
      if (ops.length) void run(view, ops, `Copy photos from ${l.title}`, `${line.title} shows the photos of ${l.title}.`); else toast(`${line.title} shows the photos of ${l.title} already.`, 'info') } })),
    { id: 's', separator: true }, { id: 'reset', label: line.at.market ? 'Reset all rows: as all markets' : 'Reset all rows: as Shared', disabled: !resetOps.length, description: resetOps.length ? undefined : 'No row of this place was changed.', onSelect: () => void run(view, resetOps, `Reset ${line.title}`, `${line.title} shows ${line.at.market ? 'the photos of all markets' : 'the shared photos'} again.`) }]
    : [{ id: 'none', label: editHeld ? 'Copy photos' : 'Pick a place first', disabled: true, description: editHeld ?? 'The Shared photos are the ones every place starts from.' }]
  const bringHeld = editHeld ?? (!d ? 'Pick a place first: each one shows its own photos to buyers.' : !d.targetable ? d.refusal : line.channel === 'ETSY' ? 'Nexus does not read the photos of Etsy yet.' : line.state?.tone === 'draft' ? `Nothing is on ${CHANNEL_LABEL[d.channel]} yet.` : null)
  const startBring = () => { if (!place?.live.readAt) { toast('Nexus reads the photos first. Press it again when they are here.', 'info'); setBelow('live'); readNow(line) } else setWin('bring') }
  const bring = async (use: boolean) => {
    const answer = await bringIn(rootId, line.at)
    const fresh = await plan.reload(true) ?? raw
    const missed = answer.failed.length ? ` ${answer.failed.length} could not be read.` : '', brought = `${answer.added.length ? `${answer.added.length} new photo${answer.added.length === 1 ? ' is' : 's are'} in the library.` : 'Your library had all of them.'}${missed}`
    if (!use) { actions.say(brought); return }
    // A row without the missing photo would take it off the channel with the next publish: the row stays as it is.
    if (answer.failed.length) { toast(`${answer.failed.length} photo${answer.failed.length === 1 ? '' : 's'} on sale could not be read, so no row was changed. ${answer.added.length ? `${answer.added.length} new photo${answer.added.length === 1 ? ' is' : 's are'} in the library. ` : ''}Press "Bring in live photos" again in a minute.`, 'danger'); return }
    const now = placeLayouts(fresh, languagesOf).get(line.id)
    if (now && place) await run(view, liveOps(now, place, url => answer.photos[url] ?? null, viewAxis(fresh, viewStack(fresh, view)).axis), `Bring in the photos of ${line.title}`, `${line.title} has the photos that are on sale. ${brought}`)
  }

  // ── Keys and drops for the whole page ──
  const keys = useRef<(event: globalThis.KeyboardEvent) => void>(() => undefined)
  keys.current = event => {
    const on = event.target instanceof HTMLElement ? event.target : null
    if (event.defaultPrevented || on?.closest('input, textarea, select, [contenteditable="true"], [role="listbox"], [role="menu"]') || document.querySelector('[aria-modal="true"]')) return
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) plan.redo(); else plan.undo() }
    else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); plan.redo() }
    else if (event.key.toLowerCase() === 'u' && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); openUpload() }
  }
  useEffect(() => { const listen = (event: globalThis.KeyboardEvent) => keys.current(event); document.addEventListener('keydown', listen); return () => document.removeEventListener('keydown', listen) }, [])
  // The frame goes when the files stop moving over the page: a drag that ends elsewhere tells the page nothing.
  const dropTimer = useRef<number | null>(null)
  useEffect(() => () => { if (dropTimer.current) window.clearTimeout(dropTimer.current) }, [])
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
  const onDragOver = (event: DragEvent) => { if (!hasFiles(event)) return; event.preventDefault(); if (!dropping) setDropping(true); if (dropTimer.current) window.clearTimeout(dropTimer.current); dropTimer.current = window.setTimeout(() => setDropping(false), 300) }
  const onDrop = (event: DragEvent) => { if (!hasFiles(event) || event.defaultPrevented) return; event.preventDefault(); setDropping(false); openUpload(); addFiles([...event.dataTransfer.files]) }

  // ── The parts of the page ──
  // On a place the choice is for that place only; the Shared photos have their own.
  const axis = viewAxis(read, viewStack(read, view)), axisView: LayerView = view
  const varyBy = read.family.axes.length > 0 && <span className={s.vary}><span>Photos vary by</span><Listbox size="sm" width="auto" ariaLabel="Photos vary by" disabled={!!editHeld} value={axis.axis ?? ''}
    onChange={value => void edit(axisView, [{ op: 'axis', axis: value || null }], 'Photos vary by', value ? `Photos vary by ${axisWord(read.family.axes.find(a => a.code === value)!)}${d ? forHere : ' on every place that follows Shared'}.` : `Every ${axis.info ? axisWord(axis.info) : 'size'} shows the same photos${d ? forHere : ' on every place that follows Shared'}.`)}
    options={[...read.family.axes.map(a => ({ value: a.code, label: capital(axisWord(a)) })), { value: '', label: 'Nothing: same photos' }]} /></span>
  const undo = <span className={s.undo}>
    <ToolbarButton className={touch.finger} icon={<Undo2 size={15} />} label={plan.undoLabel ? `Undo: ${plan.undoLabel}` : 'Undo'} shortcut="Ctrl+Z" disabled={!plan.canUndo} onClick={plan.undo} />
    <ToolbarButton className={touch.finger} icon={<Redo2 size={15} />} label={plan.redoLabel ? `Redo: ${plan.redoLabel}` : 'Redo'} shortcut="Ctrl+Shift+Z" disabled={!plan.canRedo} onClick={plan.redo} />
  </span>
  const more = <>
    <Button size="sm" variant="secondary" heldReason={lines.length < 3 ? 'There is only one place to look at.' : null} onClick={() => setWin('compare')}><Columns2 size={14} aria-hidden />Compare</Button>
    {amazon && <Button size="sm" variant="secondary" onClick={() => zip.open(line.at.market)}><FileArchive size={14} aria-hidden />Export ZIP{zip.about ? ` · ${zip.about}` : ''}</Button>}
  </>
  // A phone: what is not needed every day stands behind one button, so the photos come first.
  const phoneMenu: MenuItemDef[] = [
    { id: 'compare', label: 'Compare the places', icon: <Columns2 size={14} aria-hidden />, disabled: lines.length < 3, description: lines.length < 3 ? 'There is only one place to look at.' : undefined, onSelect: () => setWin('compare') },
    ...(amazon ? [{ id: 'zip', label: `Export ZIP for Amazon${zip.about ? ` · ${zip.about}` : ''}`, icon: <FileArchive size={14} aria-hidden />, onSelect: () => zip.open(line.at.market) }] : []),
    { id: 'bring', label: 'Bring in live photos', icon: <Download size={14} aria-hidden />, disabled: !!bringHeld, description: bringHeld ?? undefined, onSelect: startBring },
    { id: 'before-copy', separator: true },
    ...(d && !editHeld ? copyMenu : [{ id: 'copy', label: 'Copy photos from a place', icon: <CopyPlus size={14} aria-hidden />, disabled: true, description: editHeld ?? 'Pick a place first: every place starts from the Shared photos.' }]),
  ]
  const uploadLabel = moving ? `Upload · ${items.length - moving} of ${items.length}` : waiting + stopped ? `Upload · ${waiting + stopped}` : 'Upload'
  const apart = d ? [] : lines.filter(l => l.d?.targetable && !l.at.market && read.layers.some(layer => layer.key === l.d!.key)).map(l => l.title)
  const note = placeNote(line, place, places.error, apart), choice = lines.map(l => ({ value: l.id, label: l.title, trailing: l.state?.words, ...(l.mark !== null ? { leading: <AliasMark position={l.mark} /> } : {}) }))
  const pickLine = (id: string) => { const next = lines.find(l => l.id === id); if (next) pick(next) }
  const market = d?.channel === 'AMAZON' && d.markets.length ? line.at.market ?? (d.markets.includes(zip.market ?? '') ? zip.market! : d.markets[0]) : null
  // A phone shows the photos first: only what went wrong stands above them.
  const phoneNote = narrow && (note.strong || note.text) ? <p className={s.phoneNote}>{note.strong && <b>{note.strong} </b>}{note.text}</p> : null, noteFirst = note.pill?.tone === 'danger'
  const alerts = d?.targetable && !d.accountActive ? <Banner tone="warning" title="This account is paused">You can set its photos. Connect the account again to publish them.</Banner> : null
  const uploads = [
    narrow && moving > 0 && win !== 'upload' && <Banner key="moving" tone="info" title={`${items.length - moving} of ${items.length} photo${items.length === 1 ? ' is' : 's are'} in`} action={<Button className={touch.finger} size="sm" variant="secondary" onClick={() => openUpload()}>Look</Button>}>The upload goes on by itself.</Banner>,
    stopped > 0 && !moving && win !== 'upload' && <Banner key="stopped" tone="warning" title={`${stopped} photo${stopped === 1 ? '' : 's'} did not come in`} action={<Button className={touch.finger} size="sm" variant="secondary" onClick={() => openUpload()}>Look</Button>}>The upload window says why. You can try again there, or leave {stopped === 1 ? 'it' : 'them'} out.</Banner>,
    waiting > 0 && !moving && win !== 'upload' && <Banner key="waiting" tone="info" title={`${waiting} photo${waiting === 1 ? '' : 's'} came in and wait${waiting === 1 ? 's' : ''} for a place`} action={<Button className={touch.finger} size="sm" variant="secondary" onClick={() => openUpload()}>Choose a place</Button>}>They are in the library already.</Banner>,
  ]
  // What just happened stands at the foot of the board: above it, it would push the slots away from under the pointer.
  const news = [
    plan.writeError && <Banner key="write" tone="danger" title="Not saved" onDismiss={plan.clearWriteError} action={plan.writeError.retry ? <Button className={touch.finger} size="sm" variant="secondary" onClick={plan.writeError.retry}>Try again</Button> : undefined}>{plan.writeError.message}</Banner>,
    plan.notice && <Banner key="notice" tone="warning" onDismiss={plan.clearNotice}>{plan.notice}</Banner>,
    ...(narrow ? [] : uploads),
    carry && !room && <div key="carry" className={s.carry} role="region" aria-label="Moving a photo"><Hand size={15} aria-hidden /><span><b>{carry.label}</b> · press a slot</span><Button size="sm" variant="secondary" touch={narrow} onClick={() => setCarry(null)}>Stop</Button></div>,
  ].filter(Boolean)
  const foot = news.length > 0 && <div className={s.news}><PageMark is="foot-bar" />{news}</div>, told = narrow && !room && uploads.some(Boolean)

  const opened = photoId ? read.library.find(a => a.id === photoId) ?? null : null
  const windows = <>
    <UploadWindow read={read} lines={lines} board={uploadBoard(read, layouts, uploadPlace)} store={store} items={items} open={win === 'upload'} onClose={() => setWin(null)} place={uploadPlace} onPlace={setUploadPlace} onFiles={addFiles} left={left} onLeft={() => setLeft([])} onPut={() => { placing.put(items.filter(i => !i.batch)); setWin(null) }} />
    <PhotoWindow read={read} facts={facts} lines={lines} layouts={layouts} places={places} photo={opened} said={said} held={editHeld} onClose={() => setPhotoId(null)} onOpen={setPhotoId} onStep={step} onDelete={photo => removePhotos([photo.id])} onReplace={photo => replacePhoto(photo.id)}
      onChange={async (photo, change, everywhere) => { const made = await actions.change(photo, change, everywhere); await plan.reload(true); setPhotoId(made) }} onAlt={actions.alt} onLost={message => toast(message, 'danger')} onLanguage={actions.language} onEdit={actions.editPhoto} onVersionFile={actions.version}
      onVersionPick={photo => { setPhotoId(null); setPickAsk({ title: `Another language of ${photo.label}`, subtitle: 'Choose the photo that is the same picture with other words.', not: photo.id, files: false, onPick: async other => setPair({ a: photo.id, b: other.id, kind: 'versions' }) }) }}
      onLeaveVersions={photo => void actions.leaveVersions(photo)} onSeparate={(id, label) => void actions.separate(id, label)} onLookalike={(a, b, kind) => { setPhotoId(null); setPair({ a, b, kind }) }} onDistinct={actions.distinct} onScene={() => { setPhotoId(null); setWin('scene') }} onToLibrary={photo => void actions.toLibrary(photo)} />
    <PublishWindow read={read} lines={lines} layouts={layouts} places={places} publishing={publishing} open={win === 'publish'} onClose={() => setWin(null)} held={publishHeld} onZip={l => { setWin(null); zip.open(l.at.market) }} onReadAgain={readNow} onError={actions.refuse} />
    <ZipWindow read={read} ask={zip.ask} onAsk={zip.setAsk} onClose={zip.close} job={zip.job} onDownload={zip.download} />
    <CompareWindow read={read} lines={lines} layouts={layouts} board={board} open={win === 'compare'} start="shared" onClose={() => setWin(null)} onPick={l => { pick(l); setWin(null) }} />
    {d && at && <BringInWindow line={line} place={place} rows={place ? saleRows(read, place, at) : []} open={win === 'bring'} onClose={() => setWin(null)} onBring={bring} />}
    <PickPhotoWindow read={read} facts={facts} ask={pickAsk} onClose={() => setPickAsk(null)} />
    <SamePhotoDialog read={read} pair={pair} onClose={() => setPair(null)} onSame={actions.same} onVersions={actions.versions} onDistinct={actions.distinct} />
    <LifestyleGenerator open={win === 'scene'} productId={rootId} productName={read.name} onClose={() => setWin(null)} onGenerated={() => { void plan.reload(true); actions.say('The scene is in the library.') }} write={(_subject, work) => work()} />
    <DamPicker open={win === 'nexus'} productId={rootId} brand={null} productType={null} onClose={() => { setWin(null); void plan.reload(true) }} onImported={() => { void plan.reload(true); actions.say('The photo is in the library.') }} write={(_subject, work) => work()} />
    {win === 'videos' && <VideosWindow productId={rootId} onClose={() => { setWin(null); void plan.reload(true) }} />}
    {(!wide || room) && <Drawer open={drawer && !room} onClose={() => setDrawer(false)} title={`Library · ${read.library.length}`} width="min(390px, 100vw)"><div className={s.libPhone}>{library}</div></Drawer>}
  </>

  if (room) return <div ref={box} className={page.page} data-scrolls-with-head=""><div className={s.shell} data-narrow={narrow || undefined} onDragOver={onDragOver} onDrop={event => { if (!hasFiles(event)) return; event.preventDefault(); setDropping(false); filesToLibrary([...event.dataTransfer.files]) }}>
    <LibraryRoom read={read} facts={facts} lines={lines} held={editHeld} narrow={narrow} onBack={ids => { setRoom(false); if (ids) { setPicked(ids); if (!wide) setDrawer(true) } }} onOpen={setPhotoId} onDelete={removePhotos} onReplace={replacePhoto} onPair={(a, b) => setPair({ a, b })} onFiles={filesToLibrary} onNexus={() => setWin('nexus')} onScene={() => setWin('scene')} onVideos={() => setWin('videos')} news={foot} />
  </div>{windows}</div>

  return <div ref={box} className={page.page} data-scrolls-with-head="" tabIndex={-1} data-dropping={dropping || undefined} onDragOver={onDragOver} onDrop={onDrop}>
    <div className={s.shell} data-narrow={narrow || undefined}>
      {narrow ? <div className={s.phoneTop} role="toolbar" aria-label="Photo tools">
        <div><Listbox size="md" width="100%" className={s.bigPick} ariaLabel="Place" value={line.id} onChange={pickLine} options={choice} /><PlaceNote short note={note} onAct={act} /></div>
        {/* No count on Upload here: four controls fill the row, and the banner below says how many wait or are on their way. */}
        <div><Button size="sm" variant="secondary" touch onClick={() => setDrawer(true)}><Images size={14} aria-hidden />Library · {read.library.length}</Button><Button size="sm" variant="secondary" touch heldReason={editHeld} onClick={() => openUpload()} aria-label={uploadLabel}><Upload size={14} aria-hidden />Upload</Button>{undo}</div>
      </div> : <div className={s.tools} role="toolbar" aria-label="Photo tools">
        <h2 className={s.toolsTitle}>Media</h2><span className={s.toolsSub}>{familyWords(read)}</span>{varyBy}<span className={s.grow} />{undo}<ToolbarDivider />{more}
        {!wide && <Button className={touch.finger} size="sm" variant="secondary" onClick={() => setDrawer(true)}><Images size={14} aria-hidden />Library · {read.library.length}</Button>}
        <Button className={touch.finger} size="sm" variant="tonal" heldReason={editHeld} onClick={() => openUpload()}><Upload size={14} aria-hidden />{uploadLabel}</Button>
      </div>}
      {/* A phone has no room for a foot that stays: there the uploads speak above the board, and scroll away. */}
      {(alerts || told) && <div className={s.banners}>{alerts}{told && uploads}</div>}
      <div className={s.columns} data-library={wide ? undefined : 'drawer'}>
        {!narrow && <PlaceList read={read} lines={lines} active={missing ? '' : line.id} onPick={pick} copyMenu={copyMenu} onBringIn={startBring} bringInHeld={bringHeld} failed={places.places ? null : places.error} onRetry={places.refresh} />}
        <section className={s.middle} aria-label={`Photos of ${line.title}`}>
          {missing ? <div className={s.banners}>{gate ?? <Banner tone="neutral" title="This product is not listed there">Photos are set for each listing. Pick one of the places, or list the product first.</Banner>}</div> : <>
            {!narrow && <div className={s.placeHead}>
              <h2 title={d ? `${line.title} · ${d.accountLabel ?? ''}` : undefined}>{line.title}</h2>
              {market && <SegmentedControl size="sm" ariaLabel="Photos for" value={line.at.market ? 'one' : 'all'} onChange={v => pickLine(placeId({ key: d!.key, market: v === 'all' ? null : market }))} options={[{ value: 'all', label: 'All markets' }, { value: 'one', label: `Only ${market}` }]} />}
              <PlaceNote note={note} onAct={act} />
            </div>}
            {noteFirst && phoneNote}
            {!read.library.length && !editHeld && <div className={s.banners}><FileDropzone multiple onFiles={files => { openUpload(); addFiles(files) }} hint="Drop all photos of this product here. Names like “black_1.jpg” find their slots by themselves." /></div>}
            <SlotBoard read={read} board={board} sku={sku} allSkus={allSkus} narrow={narrow} carry={carry} coming={coming} onCarry={setCarry} onAllSkus={setAllSkus} onSku={setOpenSku} onOpen={setPhotoId} onPut={putPhotos} onRemove={takeOut} onReset={reset} onFiles={filesTo} menuOf={menuOf} swatchMenu={swatchMenu} onDragging={plan.hold}
              onSwatch={(value, drop) => { if (editHeld) toast(editHeld, 'info'); else if (drop.files) swatchFiles(value, drop.files); else if (drop.ids) setSwatch(value, drop.ids[0]) }} />
            {!noteFirst && phoneNote}
            {narrow && <div className={s.phoneMore}>{varyBy}<Menu items={phoneMenu} touch align="right" label={<><MoreHorizontal size={15} aria-hidden />More</>} triggerProps={{ className: `nds-btn sm ${touch.finger}`, 'aria-label': 'More for these photos' }} /></div>}
            <BelowBoard narrow={narrow} read={read} line={line} board={board} at={at} place={place} failure={places.failure(line.at)} tab={tab} onTab={setBelow} publishing={publishing} onOpen={id => setPhotoId(photoOf(read, id)?.id ?? null)} onReadAgain={() => readNow(line)}
              onRetry={(runId, lineIds) => { if (publishHeld) { toast(publishHeld, 'info'); return } void publishing.retry(runId, lineIds).then(() => setWin('publish'), (e: Error) => actions.refuse(e.message)) }}
              onShopify={next => setTab(next, 'SHOPIFY')} onSheet={() => setTab('sheet', d?.channel ?? MASTER_SCOPE)} />
          </>}
          {foot}
        </section>
        {wide && <aside className={s.library} aria-label="Library" onDragOver={event => { if (hasFiles(event)) { event.preventDefault() } }} onDrop={event => { if (!hasFiles(event)) return; event.preventDefault(); event.stopPropagation(); setDropping(false); filesToLibrary([...event.dataTransfer.files]) }}>{library}</aside>}
      </div>
    </div>
    {windows}
  </div>
}

/** The rows of the place the upload window writes to. */
const uploadBoard = (read: MediaRead, layouts: ReturnType<typeof placeLayouts>, place: PlaceRef) => boardOf(read, layouts.get(placeId(place)) ?? null, null)
