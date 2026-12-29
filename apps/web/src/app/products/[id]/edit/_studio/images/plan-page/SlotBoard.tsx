'use client'

import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Link2, MoreHorizontal, Plus, RotateCcw, Upload, X } from 'lucide-react'
import type { MediaSetRef } from '@nexus/shared/media-plan'

import { Menu, ProgressBar, type MenuItemDef } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { chooseFiles } from './chooseFiles'
import { COLUMNS, photoLabel, photoOf, type Board, type BoardRow, type BoardTile } from './board'
import { clipWords, isVideo, sizeUnknown, tooSmall } from './libraryModel'
import { CHANNEL_LABEL, valueLabel, type MediaRead } from './model'
import { Photo, Press } from './Press'
import { slotName } from './places'
import { nameInRow } from './shortNames'
import s from './mediaPage.module.css'
import touch from './finger.module.css'

/** Photos on their way to a slot: dragged, or picked with the keyboard or a finger. */
export interface Carry { ids: string[]; from: MediaSetRef | null; label: string }
export const DRAG_TYPE = 'application/x-nexus-photos'
export interface Coming { row: MediaSetRef; index: number; part: number; name: string }

export interface SlotBoardProps {
  read: MediaRead
  board: Board
  /** The row of one SKU that is open under "Show all SKUs". */
  sku: BoardRow | null
  allSkus: boolean
  narrow: boolean
  carry: Carry | null
  /** Files that are on their way to a slot. */
  coming: readonly Coming[]
  onCarry(next: Carry | null): void
  onAllSkus(open: boolean): void
  onSku(productId: string | null): void
  onOpen(assetId: string): void
  onPut(row: BoardRow, index: number, carry: Carry, copy: boolean): void
  onRemove(row: BoardRow, tile: BoardTile): void
  onReset(row: BoardRow): void
  onFiles(row: BoardRow, index: number, files: File[]): void
  onSwatch(value: string, drop: { ids?: string[]; files?: File[] }): void
  menuOf(row: BoardRow, tile: BoardTile): MenuItemDef[]
  swatchMenu(value: string): MenuItemDef[]
  /** Drags hold the live refresh back until they end. */
  onDragging(on: boolean): void
}

/** What a drag brings, or null when it is not for a slot. */
export function carried(event: DragEvent): Carry | null {
  try { const carry = JSON.parse(event.dataTransfer.getData(DRAG_TYPE)) as Carry; return Array.isArray(carry.ids) && carry.ids.length ? carry : null } catch { return null }
}
const takes = (event: DragEvent) => event.dataTransfer.types.includes(DRAG_TYPE) || event.dataTransfer.types.includes('Files')

/**
 * The slots of one place (2026-12-24): a row for Common, each colour, the sizes and Safety. A photo goes where it is dropped — a
 * library photo, a photo of another slot, or a file from the computer. By keyboard: arrows go from slot to slot, Enter opens,
 * Space picks a photo up and puts it down, M opens its menu, Delete takes it out. By touch: the round button, or a photo and
 * then a slot.
 */
export function SlotBoard(props: SlotBoardProps) {
  const { read, board, sku, allSkus, narrow, carry, coming, onCarry } = props
  const root = useRef<HTMLDivElement>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [say, setSay] = useState('')
  const after = useRef<{ row: string; id: string } | null>(null)
  const rows = [board.common, ...board.values, ...(sku ? [sku] : []), ...(board.safety ? [board.safety] : [])]
  const rowOf = (ref: string) => rows.find(r => r.ref === ref)

  // The focus stays on the photo that was moved, wherever it stands now.
  useLayoutEffect(() => {
    const wanted = after.current
    if (!wanted) return
    after.current = null
    const cell = root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(wanted.row)}"] [data-photo="${CSS.escape(wanted.id)}"] [data-cell]`)
    if (cell) { setFocus(cell.dataset.cell!); cell.focus() }
  })

  const cells = () => [...root.current?.querySelectorAll<HTMLElement>('[data-cell]') ?? []]
  const go = (cell: HTMLElement | undefined) => { if (cell) { setFocus(cell.dataset.cell!); cell.focus() } }
  const put = (row: BoardRow, index: number, copy = false) => {
    if (!carry) return
    if (row.held) { setSay(row.held); return }
    after.current = { row: row.ref, id: carry.ids[0] }
    props.onPut(row, index, carry, copy)
    setSay(`${carry.label} is in ${row.label}, slot ${slotName(index)}.`)
    onCarry(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]')
    if (event.key === 'Escape' && carry) { event.preventDefault(); onCarry(null); setSay('Nothing was moved.'); return }
    if (!cell) return
    const row = rowOf(cell.dataset.cell!.slice(0, cell.dataset.cell!.lastIndexOf('|'))), at = Number(cell.dataset.cell!.slice(cell.dataset.cell!.lastIndexOf('|') + 1))
    if (!row) return
    const tile = row.tiles[at] as BoardTile | undefined, key = event.key
    if (key.startsWith('Arrow') && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1
      if (event.altKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        // Alt + arrow: the photo itself goes one slot on.
        if (tile && tile.index !== null && !row.held && tile.index + step >= 0 && tile.index + step < row.own) { after.current = { row: row.ref, id: tile.id }; props.onPut(row, tile.index + step, { ids: [tile.id], from: row.ref, label: photoLabel(read, tile.shown) }, false) }
        return
      }
      const all = cells(), mine = all.filter(c => c.closest('[data-row]') === cell.closest('[data-row]'))
      if (key === 'ArrowLeft' || key === 'ArrowRight') { go(mine[mine.indexOf(cell) + step]); return }
      const box = cell.getBoundingClientRect(), beyond = all.map(c => ({ c, b: c.getBoundingClientRect() })).filter(x => step > 0 ? x.b.top > box.top + box.height / 2 : x.b.bottom < box.bottom - box.height / 2)
      const line = beyond.reduce((best, x) => step > 0 ? Math.min(best, x.b.top) : Math.max(best, x.b.top), step > 0 ? Infinity : -Infinity)
      go(beyond.filter(x => Math.abs(x.b.top - line) < 24).sort((a, b) => Math.abs(a.b.left - box.left) - Math.abs(b.b.left - box.left))[0]?.c)
      return
    }
    if (carry && (key === ' ' || key === 'Enter')) { event.preventDefault(); put(row, Math.min(at, carry.from === row.ref ? row.own - 1 : row.own), event.altKey); return }
    if (!tile || tile.index === null) return
    if (key === ' ' && !row.held) { event.preventDefault(); const label = photoLabel(read, tile.shown); onCarry({ ids: [tile.id], from: row.ref, label }); setSay(`${label} is picked up. Go to a slot with the arrows, press Space to put it there, Escape to stop.`) }
    else if ((key === 'Delete' || key === 'Backspace') && !row.held) {
      event.preventDefault()
      const next = row.tiles[at + 1] ?? row.tiles[at - 1]
      if (next) after.current = { row: row.ref, id: next.id }
      props.onRemove(row, tile)
      setSay(`${photoLabel(read, tile.shown)} is out of ${row.label}.`)
    }
  }

  const keys = rows.flatMap(row => [...row.tiles.keys()].map(i => `${row.ref}|${i}`)), current = focus && (keys.includes(focus) || focus.endsWith(`|${rowOf(focus.slice(0, focus.lastIndexOf('|')))?.tiles.length}`)) ? focus : keys[0] ?? `${board.common.ref}|0`
  const rowCells = (row: BoardRow, options: { from?: number; small?: boolean; fill?: number } = {}) => {
    const { from = 0, small, fill = COLUMNS } = options
    const waiting = coming.filter(c => c.row === row.ref)
    const free = row.held ? 0 : Math.max(0, Math.min(Number.isFinite(row.capacity) ? row.capacity : Infinity, Math.max(fill - from, row.tiles.length + 1)) - row.tiles.length - waiting.length)
    // The Common row ends at the last column; its own button takes one more photo.
    const seats = from > 0 && from + row.tiles.length + waiting.length >= COLUMNS ? 0 : narrow || from > 0 || !Number.isFinite(row.capacity) ? Math.min(free, 1) : free
    return <>
      {row.tiles.map((tile, i) => <Slot key={tile.id} row={row} index={tile.index ?? row.own} board={props} label={`${row.label}, slot ${tile.slot ?? 'none'}`}>
        <Tile {...props} row={row} tile={tile} cell={`${row.ref}|${i}`} tabbed={current === `${row.ref}|${i}`} small={small} far={from + i >= COLUMNS || !tile.slot}
          onFocus={() => setFocus(`${row.ref}|${i}`)} onPutHere={copy => put(row, tile.index ?? row.own, copy)} />
      </Slot>)}
      {waiting.map((c, i) => <div key={`coming:${i}`} className={s.coming} role="status" aria-label={`${c.name} is on its way`}><ProgressBar ariaLabel={c.name} value={c.part * 100} height={4} />{Math.round(c.part * 100)} %</div>)}
      {Array.from({ length: seats }, (_, i) => {
        const at = row.tiles.length + i, name = row.kind === 'safety' ? `PS${at + 1}` : slotName(from + at)
        return <Slot key={`free:${i}`} row={row} index={row.own} board={props} label={`${row.label}, slot ${name}`}>
          <Press data-cell={`${row.ref}|${at}`} tabIndex={current === `${row.ref}|${at}` ? 0 : -1} onFocus={() => setFocus(`${row.ref}|${at}`)}
            aria-label={carry ? `Put ${carry.label} in ${row.label}, slot ${name}` : `Upload a photo to ${row.label}, slot ${name}`}
            onClick={() => { if (carry) put(row, row.own); else void chooseFiles({ multiple: true }).then(files => { if (files.length) props.onFiles(row, row.own, files) }) }}>
            <span className={s.empty} data-small={small || undefined}><Plus size={16} aria-hidden /><span>{carry ? 'Put here' : 'Upload'}</span></span>
          </Press>
        </Slot>
      })}
    </>
  }
  const swatchOf = (row: BoardRow) => row.kind === 'value' ? board.swatches.find(x => x.value === row.value) ?? null : null
  const channel = board.channel, axisWord = board.axis?.word ?? 'size', every = `every ${axisWord}`
  const start = board.values.length ? board.commonStart : 0, inline = start >= 4
  const commonNote = !board.values.length ? { title: 'Every buyer sees these photos, in this order.', text: '' }
    : channel === 'EBAY' ? { title: 'These photos are for the whole listing.', text: `The first one is the photo in the search. Who picks a ${axisWord} sees the photos of that ${axisWord}.` }
    : channel === 'SHOPIFY' || channel === 'ETSY' ? board.commonStart ? null : { title: 'These photos stand first in the shop.', text: `The photos of each ${axisWord} come after them.` } : null
  const note = commonNote ?? { title: `One photo here goes to ${every}.`, text: `It comes after the ${axisWord}’s own photos. Put a photo in one time, not in each row.` }
  const own = board.skus.filter(x => x.own), sized = own.length === 1 ? own[0] : null
  const sizes = read.family.axes.some(a => a.code === 'size') && board.axis?.code !== 'size'

  return <div ref={root} className={s.board} role="group" aria-label="Photo slots" data-carrying={carry ? true : undefined} onKeyDown={onKeyDown}>
    <span className="nds-vh" role="status">{say}</span>
    {!narrow && <div className={s.boardTop} aria-hidden><span>Photos for</span><div className={s.cells}>{Array.from({ length: COLUMNS }, (_, i) => <span key={i}>{slotName(i)}</span>)}</div></div>}

    <Row row={board.common} board={props} data-common>
      <RowHead row={board.common} onReset={props.onReset} />
      <div className={s.cells}>
        {inline ? <div className={s.rowNote} style={{ gridColumn: narrow ? undefined : `span ${start}` }}>
          <b>{note.title}</b><span>{note.text}</span>
          {!board.common.held && <Button className={touch.finger} size="xs" variant="secondary" onClick={() => void chooseFiles({ multiple: true }).then(files => { if (files.length) props.onFiles(board.common, board.common.own, files) })}><Upload size={12} aria-hidden />Upload to Common</Button>}
        </div> : <p className={s.rowNote} data-wide><b>{note.title}</b>{note.text}</p>}
        {rowCells(board.common, { from: inline ? start : 0 })}
      </div>
    </Row>

    {board.values.map(row => <Row key={row.ref} row={row} board={props}>
      <RowHead row={row} onReset={props.onReset} swatch={swatchOf(row) && <Swatch {...props} label={row.label} value={row.value!} assetId={swatchOf(row)!.assetId} />} />
      <div className={s.cells}>{rowCells(row)}</div>
    </Row>)}

    {board.skus.length > 0 && (channel === 'EBAY' || channel === 'ETSY' ? own.length > 0 && <div className={s.row} data-short>
      <RowTitle name={sizes ? 'Sizes' : 'Single SKUs'} lines={[`${own.length} of ${board.skus.length} SKUs`, 'with own photos']} />
      <div className={s.cells}><p className={s.rowNote} data-wide><b>{CHANNEL_LABEL[channel]} shows photos per {axisWord}.</b>The photos of one SKU go to Amazon and Shopify.</p></div>
    </div> : <div className={s.row} data-short>
      <RowTitle name={sizes ? 'Sizes' : 'Single SKUs'} lines={[own.length ? `${own.length} of ${board.skus.length} SKUs` : `${board.skus.length} SKUs`, own.length === 1 ? 'has its own photo' : own.length ? 'have their own photos' : `as their ${axisWord}`]} />
      <div className={s.cells}>
        {allSkus ? <>
          <div className={s.sizes}>
            {board.skus.map(x => <Press key={x.productId} aria-pressed={sku?.ref === `sku:${x.productId}`} aria-label={`Photos of ${x.label}${x.own ? ', its own' : ''}`} onClick={() => props.onSku(sku?.ref === `sku:${x.productId}` ? null : x.productId)}>
              <span className={s.sizeCell} data-own={x.own || undefined} data-current={sku?.ref === `sku:${x.productId}` || undefined}><span><Photo photo={x.photo ? photoOf(read, x.photo) : null} px={96} /></span><span>{x.label}</span></span>
            </Press>)}
          </div>
          <div className={s.sizesFoot}><span>{sku ? `Below: the photos of ${sku.label}.` : 'Press one to change the photos of that SKU only.'}</span><Button className={touch.finger} size="xs" variant="quiet" onClick={() => { props.onSku(null); props.onAllSkus(false) }}>Close</Button></div>
        </> : <>
          <div className={s.rowNote} style={{ gridColumn: narrow ? undefined : `span ${sized?.differs.length === 1 ? Math.min(5, Math.max(4, sized.differs[0].index)) : COLUMNS}` }}>
            <b>{sized ? sized.differs.length === 1 ? `${sized.label} shows its own photo in slot ${slotName(sized.differs[0].index)}.` : `${sized.label} has its own photos.` : own.length ? `${own.map(x => x.label).slice(0, 4).join(', ')}${own.length > 4 ? ` and ${own.length - 4} more` : ''} have their own photos.` : `Every SKU shows the photos of its ${axisWord}.`}</b>
            <span>{own.length ? `The other ${board.skus.length - own.length} SKUs show the photos of their ${axisWord}.` : 'One SKU can have a photo of its own, for example how a big size fits.'}</span>
            <Button className={touch.finger} size="xs" variant="secondary" onClick={() => props.onAllSkus(true)}>Show all {board.skus.length} SKUs</Button>
          </div>
          {sized?.differs.length === 1 && <div style={{ gridColumn: narrow || sized.differs[0].index < 5 ? undefined : sized.differs[0].index + 1 }}>
            <div className={s.tile} data-small>
              <Press aria-label={`Open ${photoLabel(read, sized.differs[0].tile.shown)}, slot ${slotName(sized.differs[0].index)} of ${sized.label}`} onClick={() => props.onOpen(sized.differs[0].tile.shown)}>
                <span className={s.tileShot}><Photo photo={photoOf(read, sized.differs[0].tile.shown)} px={120} /><span className={s.lang}>{sized.short}</span></span>
              </Press>
              <span className={s.tileName}><b>{slotName(sized.differs[0].index)}</b>{photoLabel(read, sized.differs[0].tile.shown)}</span>
            </div>
          </div>}
        </>}
      </div>
    </div>)}
    {sku && allSkus && <Row row={sku} board={props} data-short>
      <RowHead row={sku} onReset={props.onReset} />
      <div className={s.cells}>{rowCells(sku)}</div>
    </Row>}

    {board.safety ? <Row row={board.safety} board={props} data-short>
      <RowHead row={board.safety} onReset={props.onReset} words={board.safety.line} />
      <div className={s.cells}>
        {rowCells(board.safety, { small: true, fill: board.safety.capacity })}
        <div className={s.rowNote} style={{ gridColumn: narrow ? undefined : 'span 3' }}><b>{board.safety.own} of {board.safety.capacity} slots</b><span>They get their own ZIP. Amazon’s limit: 100 MB.</span></div>
      </div>
    </Row> : <div className={s.row} data-short>
      <RowTitle name="Safety" lines={['Labels, warnings']} />
      <div className={s.cells}><p className={s.rowNote} data-wide><b>{channel ? CHANNEL_LABEL[channel] : 'This place'} has no safety slots.</b>These photos go to Amazon only.</p></div>
    </div>}
  </div>
}

/** One row takes a drop everywhere: beside its slots the photos go to the end. */
function Row({ row, board, children, ...rest }: { row: BoardRow; board: SlotBoardProps; children: ReactNode; 'data-common'?: boolean; 'data-short'?: boolean }) {
  const [over, setOver] = useState(false)
  return <div className={s.row} data-row={row.ref} data-over={over || undefined} {...rest}
    onDragOver={event => { if (!takes(event) || row.held) return; event.preventDefault(); setOver(event.target instanceof Element && !event.target.closest('[data-slot]')) }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
    onDrop={event => { setOver(false); drop(event, row, row.own, board) }}>{children}</div>
}
function drop(event: DragEvent, row: BoardRow, index: number, board: SlotBoardProps) {
  if (!takes(event) || row.held) return
  event.preventDefault(); event.stopPropagation()
  board.onDragging(false)
  if (event.dataTransfer.files.length) { board.onFiles(row, index, [...event.dataTransfer.files]); return }
  const carry = carried(event)
  if (carry) board.onPut(row, index, carry, event.altKey)
}
function Slot({ row, index, label, board, children }: { row: BoardRow; index: number; label: string; board: SlotBoardProps; children: ReactNode }) {
  const [over, setOver] = useState(false)
  return <div className={s.slot} data-slot={label} data-over={over || undefined}
    onDragOver={event => { if (!takes(event) || row.held) return; event.preventDefault(); if (!over) setOver(true) }} onDragLeave={() => setOver(false)}
    onDrop={event => { setOver(false); drop(event, row, index, board) }}>{children}</div>
}

function RowTitle({ name, lines }: { name: string; lines: string[] }) {
  return <div className={s.rowHead}><span className={s.rowName}><span>{name}</span></span>{lines.map(line => <span key={line} className={s.rowLine}>{line}</span>)}</div>
}
function RowHead({ row, onReset, swatch, words }: { row: BoardRow; onReset(row: BoardRow): void; swatch?: ReactNode; words?: string }) {
  const slots = row.count.endsWith(' slots')
  return <div className={s.rowHead}>
    <span className={s.rowName}>{swatch}<span title={row.label}>{row.label}</span></span>
    <span className={s.rowLine} data-sizes={row.kind === 'value' || undefined} title={row.line}>{row.line}</span>
    {row.kind !== 'common' && !words && <span className={s.rowLine}>{slots ? row.count.slice(0, -6) : row.count}{slots && <span className={s.slotsWord}> slots</span>}</span>}
    {row.mark ? <>
      <Tag tone="info">{row.mark}</Tag>
      {row.reset && <Button className={touch.finger} size="xs" variant="quiet" title={row.reset.text} aria-label={`${row.label}: ${row.reset.text}`} onClick={() => onReset(row)}><RotateCcw size={12} aria-hidden />Reset</Button>}
    </> : row.from && <span className={s.rowLine}>{row.from}</span>}
  </div>
}

/** The small round picture of a colour (Amazon's swatch): press it for its photo, drop a photo on it to change it. */
function Swatch({ read, value, assetId, label, swatchMenu, onSwatch, onDragging }: SlotBoardProps & { value: string; assetId: string | null; label: string }) {
  const [over, setOver] = useState(false)
  return <span data-over={over || undefined} onDragOver={event => { if (takes(event)) { event.preventDefault(); event.stopPropagation(); setOver(true) } }} onDragLeave={() => setOver(false)}
    onDrop={event => { event.preventDefault(); event.stopPropagation(); setOver(false); onDragging(false); const files = [...event.dataTransfer.files], carry = carried(event); if (files.length) onSwatch(value, { files }); else if (carry) onSwatch(value, { ids: carry.ids }) }}>
    <Menu items={swatchMenu(value)} label={assetId ? <Photo photo={photoOf(read, assetId)} px={40} /> : <Plus size={10} aria-hidden />}
      triggerProps={{ className: s.swatch, title: assetId ? `Swatch of ${label}` : `${label} has no swatch photo`, 'aria-label': `Swatch of ${valueLabel(read, value)}`, ...(assetId ? {} : { 'data-empty': true }) } as object} />
  </span>
}

function Tile({ read, row, tile, cell, tabbed, small, far, narrow, carry, onOpen, onRemove, menuOf, onDragging, onFocus, onPutHere }: SlotBoardProps & { row: BoardRow; tile: BoardTile; cell: string; tabbed: boolean; small?: boolean; far: boolean; onFocus(): void; onPutHere(copy: boolean): void }) {
  const [menu, setMenu] = useState(false)
  const photo = photoOf(read, tile.shown), label = photo?.label ?? 'A deleted photo', mine = tile.index !== null, isNew = tile.sale?.match === 'DIFFERENT'
  const warn = !photo ? 'Deleted' : isVideo(photo) ? clipWords(photo.durationSec) : sizeUnknown(photo) ? null : tooSmall(photo) ? `${Math.max(photo.width!, photo.height!)} px` : null
  const canMove = mine && !row.held
  return <div className={s.tile} data-photo={tile.id} data-menu={menu || undefined} data-new={isNew || undefined} data-linked={!mine || undefined} data-small={small || undefined} data-far={far || undefined} data-gone={!photo || undefined} data-carried={(carry?.from === row.ref && carry.ids.includes(tile.id)) || undefined}
    onKeyDown={event => { if (mine && !menu && !carry && event.key.toLowerCase() === 'm' && !event.metaKey && !event.ctrlKey) { event.preventDefault(); setMenu(true) } }}>
    <Press data-cell={cell} tabIndex={tabbed ? 0 : -1} onFocus={onFocus} title={photo?.fullName ?? label}
      aria-label={carry ? `Put ${carry.label} here, before ${label}` : `Open ${label}, slot ${tile.slot ?? 'none'}${mine ? '' : ', a common photo'}${isNew ? ', new: buyers do not see it yet' : ''}`}
      draggable={canMove} onDragStart={event => { event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ ids: [tile.id], from: row.ref, label } satisfies Carry)); event.dataTransfer.effectAllowed = 'copyMove'; onDragging(true) }} onDragEnd={() => onDragging(false)}
      onClick={event => { if (carry) onPutHere(event.altKey); else if (photo) onOpen(photo.id) }}>
      <span className={s.tileShot}>
        <Photo photo={photo} />
        {tile.language && <span className={s.lang} data-other={!tile.exact || undefined} title={tile.exact ? undefined : 'No version in the language of this place yet'}>{tile.language.toUpperCase()}</span>}
        {/* The dashed frame says "a common photo" too: the mark leaves the foot of the picture to a warning. */}
        {!mine && !warn && tile.slot && <span className={s.linked} aria-hidden><Link2 size={11} /></span>}
        {isNew && <span className={s.newMark}>New</span>}
        {(warn || !tile.slot) && <span className={s.warn}>{tile.slot ? warn : tile.why ?? 'No slot'}</span>}
      </span>
    </Press>
    {canMove && <span className={s.tileX}><Press block={false} tabIndex={-1} aria-label={`Take ${label} out of slot ${tile.slot ?? ''} of ${row.label}`} onClick={() => onRemove(row, tile)}><span className={s.round}><X size={12} aria-hidden /></span></Press></span>}
    {mine && <Menu className={s.tileMenu} touch={narrow} open={menu} onOpenChange={setMenu} items={menu ? menuOf(row, tile) : []} label={<MoreHorizontal size={13} aria-hidden />}
      triggerProps={{ className: s.tileDots, tabIndex: narrow ? 0 : -1, 'aria-label': `More for ${label}, ${row.label} ${tile.slot ?? ''}`, title: 'Move · Also use in … (M)' }} />}
    <span className={s.tileName}>{tile.slot && <b>{tile.slot}</b>}{nameInRow(label, row.value && valueLabel(read, row.value))}</span>
  </div>
}
