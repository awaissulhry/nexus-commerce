'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Package, PackageSearch, PencilLine } from 'lucide-react'
import { Thumbnail } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../record-panels/i18n'
import { FILES_CELL_NS, type CellFile } from '../../files-cell/model'
import { FilesCell } from '../../files-cell/view/FilesCell'
import { FilesWindow } from '../../files-cell/view/FilesWindow'
import { formatDate } from '../../i18n/format'
import type { GridLayout } from '../../lines-grid/labels'
import { newRowKey, type GridRow, type LinesGridColumn, type WriteRows } from '../../lines-grid/model'
import { LinesGrid, type LinesGridDoor } from '../../lines-grid/view/LinesGrid'
import { amountDraft, amountText, ownColumn, say } from '../model'
import { wishWordsOf } from '../view/ReturnsGridCells'
import { itemOptions, itemWords, noteMissing, reasonOptions, reasonWords, sizeOptions, wishOptions, writtenRows, type CellHost, type LineColumn } from './cells'
import { NEW_LIMITS, PHOTO_ACCEPT, copiedRow, photoRefusal, photoTypeOf, withRowAfter, withoutRow, type DraftRow } from './model'
import type { NewLinesHost } from './NewReturnFrame'

/**
 * s4 (N29, design `s4-new-window`) — the rows of "New return or claim" on session 2's lines grid: WHAT (Item, Size, Reason, You want, Note) ·
 * HOW MANY (Pieces) · PHOTOS · MONEY (this side's amount, only with the price right). An item is picked from what was delivered, or the row is a
 * FREE row in the person's own words. Every typed cell goes into the draft on this device (./cells.ts); a refused one stays in its cell and says
 * why. A row's photos are dropped on its cell, or in its window.
 */

const NO_ITEMS: CellHost['items'] = []
const cellFilesOf = (row: DraftRow, preview: (id: string) => string | null, mayChange: boolean): CellFile[] =>
  row.photos.map((file) => ({ id: file.id, name: file.name, contentType: photoTypeOf(file) ?? file.type, sizeBytes: file.size, status: 'AVAILABLE', canChange: { remove: mayChange }, url: preview(file.id), thumbUrl: preview(file.id) }))

export interface NewReturnLinesProps {
  readonly host: NewLinesHost
  readonly layout: GridLayout
  readonly onLayout: (next: GridLayout) => void
}

export function NewReturnLines(props: NewReturnLinesProps): ReactElement {
  return (
    <WithMessages namespaces={[FILES_CELL_NS]}>
      <Lines {...props} />
    </WithMessages>
  )
}

function Lines({ host, layout, onLayout }: NewReturnLinesProps): ReactElement {
  const { door, desk, seesPrices, t, locale, held, ordersHeld } = host
  const { draft, delivered, reasons } = desk
  const items = delivered.state === 'ready' ? delivered.items : NO_ITEMS
  const [photosOf, setPhotosOf] = useState<string | null>(null)

  // What the cells and the writes read: the newest of everything.
  const cells = useMemo<CellHost>(() => ({ door, t, locale, items, reasons }), [door, t, locale, items, reasons])
  const now = useRef({ host, cells })
  now.current = { host, cells }

  // A paste may come before what was delivered is read: its words wait for it (a failed read: they become the person's own words).
  const reading = delivered.state === 'reading'
  const waiting = useRef<(() => void)[]>([])
  useEffect(() => {
    if (!reading) waiting.current.splice(0).forEach((go) => go())
  }, [reading])
  useEffect(() => () => waiting.current.splice(0).forEach((go) => go()), [])
  const deliveredRead = useCallback(() => (now.current.host.desk.delivered.state === 'reading' ? new Promise<void>((resolve) => void waiting.current.push(resolve)) : null), [])

  const columns = useMemo<LinesGridColumn<DraftRow>[]>(() => {
    const id = (column: LineColumn) => column
    const needed = t('new.cell.needed')
    const list: LinesGridColumn<DraftRow>[] = [
      {
        colId: id('item'),
        band: 'what',
        label: t('col.item'),
        pinned: 'left',
        width: 260,
        alwaysShown: true,
        text: (row) => (row?.item ? itemWords(row.item) : ''),
        nothing: needed,
        renderer: ({ row }) => <ItemCell row={row.line!} host={now.current.host} needed={needed} />,
        edit: { kind: 'list', options: (row) => itemOptions(now.current.host.desk.draft.rows, row?.key ?? null, now.current.cells), ready: deliveredRead, words: true, otherLabel: t('item.free') },
        aliases: ['product', 'model', 'style', 'article', 'prodotto', 'modello', 'articolo'],
      },
      {
        colId: id('size'),
        band: 'what',
        label: t('new.cell.size'),
        width: 84,
        cardAt: 1,
        text: (row) => (row?.item?.kind === 'SOLD' ? (row.item.item.size ?? '') : ''),
        nothing: '—',
        // One size was delivered, or the words of a free row say it: nothing to choose here.
        editable: (row) => sizeOptions(row, items).length > 1,
        heldWhy: (row) => (row?.item?.kind === 'FREE' ? t('new.cell.sizeInWords') : row?.item ? null : t('new.needs.item')),
        edit: { kind: 'list', options: (row) => sizeOptions(row, now.current.cells.items) },
        fromText: (text) => ({ kind: 'words', text }),
        aliases: ['taglia'],
      },
      {
        colId: id('reason'),
        band: 'what',
        label: t('col.reason'),
        width: 132,
        cardAt: 3,
        text: (row) => reasonWords(row, cells),
        nothing: needed,
        edit: { kind: 'list', options: () => reasonOptions(now.current.cells), ready: deliveredRead, noneLabel: t('refused.reasons') },
        aliases: ['motivo'],
      },
      {
        colId: id('wish'),
        band: 'what',
        label: t(`col.wish.${door}`),
        width: 132,
        cardAt: 4,
        text: (row) => (row ? wishWordsOf(row.wish, t) : ''),
        edit: { kind: 'list', options: () => wishOptions(now.current.cells) },
        aliases: ['wish', 'solution', 'soluzione'],
      },
      {
        colId: id('note'),
        band: 'what',
        label: t('new.cell.note'),
        width: 190,
        cardAt: 6,
        cardWide: true,
        text: (row) => row?.note ?? '',
        sub: (row) => (noteMissing(row, reasons) ? t('new.cell.noteNeeded') : null),
        edit: { kind: 'text' },
        aliases: ['notes', 'remark', 'nota'],
      },
      {
        colId: id('pieces'),
        band: 'howMany',
        label: t('col.pieces'),
        width: 92,
        number: true,
        cardAt: 2,
        text: (row) => (row?.pieces == null ? '' : String(row.pieces)),
        sub: (row) => (row?.item?.kind === 'SOLD' && row.item.item.canReturn > 0 ? t('new.cell.of', { count: row.item.item.canReturn }) : null),
        nothing: needed,
        edit: { kind: 'number', whole: true },
        aliases: ['qty', 'quantity', 'pcs', 'pezzi', 'quantità', 'q.tà'],
      },
      {
        colId: id('photos'),
        band: 'filesDelivery',
        label: t('col.photos'),
        width: 120,
        cardAt: 20,
        cardWide: true,
        text: (row) => (row && row.photos.length > 0 ? String(row.photos.length) : ''),
        renderer: ({ row, column }) => <PhotosCell row={row.line!} label={column.label} host={now.current.host} onOpen={() => setPhotosOf(row.key)} />,
        onOpen: (row) => setPhotosOf(row.key),
      },
    ]
    if (!seesPrices) return list
    return [
      ...list,
      {
        colId: id('amount'),
        band: 'price',
        label: t(`col.${ownColumn(door)}${door === 'portal' ? '.portal' : ''}`),
        width: 116,
        money: true,
        number: true,
        cardAt: 5,
        text: (row) => (row?.amount == null ? '' : amountText(row.amount, null, locale)),
        editText: (row) => amountDraft(row?.amount ?? null),
        typedNumber: (value) => amountText(Math.round(value * 100), null, locale),
        nothing: '—',
        edit: { kind: 'number' },
        aliases: ['amount', 'importo'],
      },
    ]
  }, [t, locale, door, seesPrices, items, reasons, cells, deliveredRead])

  const onWrite = useCallback<WriteRows>(async (writes) => {
    const { host: at, cells: with_ } = now.current
    let results: Awaited<ReturnType<WriteRows>> = writes.map(({ key }) => ({ key, ok: false, cell: null, words: at.held ?? at.t('refused.failed') }))
    at.desk.edit((before) => {
      const written = writtenRows(before, writes, with_)
      results = written.results
      return written.draft
    })
    return results
  }, [])

  const change = useCallback((to: Parameters<typeof desk.edit>[0]) => now.current.host.desk.edit(to), [])
  const actions = {
    onCopy: ({ line }: GridRow<DraftRow>) => line && change((before) => (before.rows.length < NEW_LIMITS.rows ? withRowAfter(before, line.key, copiedRow(line, newRowKey())) : before)),
    onTakeOut: ({ key }: GridRow<DraftRow>) => change((before) => withoutRow(before, key)),
    onTakeOutMany: (rows: readonly GridRow<DraftRow>[]) => change((before) => rows.reduce((left, { key }) => withoutRow(left, key), before)),
  }

  // The rows the server refused: the keyboard goes to the first one's cell (the window says why).
  const grid = useRef<LinesGridDoor | null>(null)
  const { onDoor: give } = host
  const onDoor = useCallback(
    (next: LinesGridDoor | null) => {
      grid.current = next
      give(next)
    },
    [give],
  )
  const { marked } = desk
  useEffect(() => {
    const [first] = marked
    if (first) grid.current?.goTo(first[0], first[1])
  }, [marked])

  const pieces = draft.rows.reduce((sum, row) => sum + (row.pieces ?? 0), 0)
  const photosAt = photosOf === null ? -1 : draft.rows.findIndex((row) => row.key === photosOf)
  const photosRow = draft.rows[photosAt]
  return (
    <>
      <LinesGrid
        name={t('new.window.linesLabel')}
        lines={draft.rows}
        idOf={keyOf}
        columns={columns}
        prices={seesPrices}
        onWrite={onWrite}
        heldWhy={held ?? ordersHeld}
        actions={held === null ? actions : undefined}
        layout={layout}
        onLayout={onLayout}
        title={t('new.window.rowsWord')}
        count={draft.rows.length === 0 ? undefined : `${t('new.window.rows', { count: draft.rows.length })} · ${t('new.window.pieces', { count: pieces })}`}
        barAside={
          <>
            <Button size="sm" variant="secondary" heldReason={held ?? ordersHeld} onClick={host.onAddFromOrders}>
              <PackageSearch size={14} aria-hidden /> {t('new.window.fromOrders')}
            </Button>
            {delivered.state === 'failed' && (
              <span className="fw-rgr-field-say" role="alert">
                {t('new.pick.failed')}{' '}
                <Button size="sm" variant="link" onClick={desk.readAgain}>
                  {t('new.pick.again')}
                </Button>
              </span>
            )}
          </>
        }
        saved={null}
        foot={({ rows }) => t('new.window.rowsFoot', { count: rows })}
        onDoor={onDoor}
        ownAddLines
        moreKeys={[{ keys: ['⌘', 'Enter'], does: t(`new.window.sendNone.${door}`) }]}
        ownWords={{ bands: { filesDelivery: t('col.photos'), price: t('strip.money') }, addLines: t('new.window.addRows'), columnsTitle: t('customise.title'), columnsKept: t('new.window.columnsKept') }}
      />
      {photosRow && (
        <FilesWindow
          title={t('new.window.photosOf', { row: photosAt + 1 })}
          files={cellFilesOf(photosRow, desk.preview, held === null)}
          uploads={[]}
          door={{ onFiles: (files) => host.onPhotos(photosRow.key, files), onRemove: (file) => desk.dropPhoto(file.id) }}
          addHeld={held}
          filesInOrder={photosRow.photos.length}
          rules={{
            accept: PHOTO_ACCEPT,
            hint: t('new.window.photoRules', { max: NEW_LIMITS.photos }),
            refusalOf: (file, at) => {
              const refusal = photoRefusal(file, at)
              return refusal && t(`new.${refusal.key}`, refusal.params)
            },
          }}
          onClose={() => setPhotosOf(null)}
        />
      )}
    </>
  )
}

const keyOf = (row: DraftRow): string => row.key

/** The item with the row's first photo: the delivered one and its order, or "Free row" and the person's own words. */
function ItemCell({ row, host, needed }: { readonly row: DraftRow; readonly host: NewLinesHost; readonly needed: string }): ReactElement {
  const { door, desk, t, locale } = host
  const { item } = row
  const first = row.photos[0]
  const picture = <Thumbnail src={first ? desk.preview(first.id) : null} alt="" hoverPreview={false} icon={item?.kind === 'SOLD' ? Package : PencilLine} />
  if (item === null)
    return (
      <span className="fw-rgr-pcell">
        {picture}
        <span className="fw-prs-muted">{needed}</span>
      </span>
    )
  return (
    <span className="fw-rgr-pcell">
      {picture}
      <span className="fw-rgr-two">
        <span className="fw-prs-ell">
          {item.kind === 'FREE' && <span className="fw-rgr-free">{t('item.free')} </span>}
          {itemWords(item)}
        </span>
        <span className="fw-rgr-sub">
          {item.kind === 'FREE'
            ? t(`item.freeWords.${door}`)
            : [item.item.order && say(item.item.order.label, locale), item.item.deliveredOn && t('new.pick.delivered', { date: formatDate(item.item.deliveredOn, { locale }) })].filter(Boolean).join(' · ')}
        </span>
      </span>
    </span>
  )
}

/** The row's photos: a click opens their window, a drop on the cell adds them to this row. */
function PhotosCell({ row, label, host, onOpen }: { readonly row: DraftRow; readonly label: string; readonly host: NewLinesHost; readonly onOpen: () => void }): ReactElement {
  const [over, setOver] = useState(false)
  const free = host.held === null
  return (
    <span
      className={over ? 'fw-rgr-new-photos is-drop' : 'fw-rgr-new-photos'}
      onDragOver={(event) => {
        if (!free || !Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        if (!free || event.dataTransfer.files.length === 0) return
        event.preventDefault()
        host.onPhotos(row.key, Array.from(event.dataTransfer.files))
      }}
    >
      <FilesCell files={cellFilesOf(row, host.desk.preview, free)} mayAdd={free} label={label} onOpen={onOpen} />
    </span>
  )
}
