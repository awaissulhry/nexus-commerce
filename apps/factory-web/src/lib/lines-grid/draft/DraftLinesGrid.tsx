'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { WithMessages } from '../../../record-panels/i18n'
import { useLocale, useT } from '../../i18n/provider'
import type { OrderLinesActions, OrderLinesModel } from '../../order-lines/view/OrderLinesTable'
import { FilesCell } from '../../files-cell/view/FilesCell'
import { FilesWindow } from '../../files-cell/view/FilesWindow'
import type { DraftFile } from '../../order-draft/schema'
import type { UploadRow } from '../../order-draft/view/files'
import { FILES_CELL_NS, type CellFile } from '../../files-cell/model'
import { productOptionsOf, PRODUCT_CELL_NS, type NewProduct, type ProductChoice } from '../../product-cell/model'
import { ProductCell, useKindWord } from '../../product-cell/view/ProductCell'
import { NewProductWindow } from '../../product-cell/view/NewProductWindow'
import { LINES_GRID_NS, type CellInput, type GridRow, type LinesGridColumn, type RowResult, type RowWrite } from '../model'
import { layoutOfJson, START_LAYOUT, type GridLayout } from '../labels'
import { gridMoney, lineTotalOf, priceCheckCounts, priceCheckOf, priceCheckWords } from '../prices'
import { LinesGrid } from '../view/LinesGrid'
import { PriceCheckChip } from '../view/cells'
import { cellFilesOf, draftGridLinesOf, MTM_VALUE, productFaceOfLine, severalSizes, sizeOf, writeDraftRows, type DraftGridDoor, type DraftGridLine, type DraftGridRequest } from './model'

/** What a host gives the draft's grid beyond the old table's model and actions. */
export interface DraftGridHost extends DraftGridDoor {
  /** The draft as read (null: no draft yet — the first write makes it). */
  readonly request: DraftGridRequest | null
  /** A row's files: add (a custom-size row's files are measurement sheets), take out, what goes up now; absent: the column only counts. */
  readonly files?: DraftGridFiles
  /** New… in the product list: makes the customer's own design, its style id comes back (null: not made); absent: no New…. */
  readonly newProduct?: (product: NewProduct) => Promise<string | null>
}

export interface DraftGridFiles {
  readonly onAdd: (rowId: string, sheets: boolean, files: File[]) => void
  readonly onRemove?: (file: DraftFile) => void
  readonly uploads: readonly UploadRow[]
  /** Why no file may be added now (words: a preview, offline, the cap, uploads closed), else null. */
  readonly addHeld: string | null
}

const LAYOUT_KEY = (door: string) => `fw-lines-grid:${door}`

/**
 * Session 2 PR 2 (design 1 portal New order, 2 office draft) — the draft's lines on THE grid: Product (picture + name + kind, the
 * customer's designs and the factory's range, New…, Other) · Colour · Size · Pieces · Files · the customer's own columns · and, for a
 * person with the price right only (the host's `model.prices`), Brand price · Same? · Factory price · Line total. Every write goes
 * through `writeDraftRows` (the seam). Several sizes on one line (a size run, a roster) stay in the sizes window (F2 / Enter / click).
 */
export function DraftLinesGrid({ model, actions, grid }: { readonly model: OrderLinesModel; readonly actions?: OrderLinesActions; readonly grid: DraftGridHost }): ReactElement {
  return (
    <WithMessages namespaces={[LINES_GRID_NS, PRODUCT_CELL_NS, 'products', FILES_CELL_NS]}>
      <Grid model={model} actions={actions} grid={grid} />
    </WithMessages>
  )
}

function Grid({ model, actions, grid }: { readonly model: OrderLinesModel; readonly actions?: OrderLinesActions; readonly grid: DraftGridHost }): ReactElement {
  const t = useT(LINES_GRID_NS)
  const pc = useT(PRODUCT_CELL_NS)
  const kindWord = useKindWord()
  const locale = useLocale()
  const door = model.door ?? 'portal'
  const request = grid.request
  const lines = useMemo(() => (request ? draftGridLinesOf(request, model.rows, model.styles) : []), [request, model.rows, model.styles])
  const linesRef = useRef(lines)
  linesRef.current = lines
  const requestRef = useRef(request)
  requestRef.current = request
  const gridRef = useRef(grid)
  gridRef.current = grid
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  const prices = model.prices
  const own = useMemo(() => model.columns.filter((column) => !column.closed), [model.columns])

  // The person's columns (shown, order, names): kept in this browser per door.
  const [layout, setLayout] = useState<GridLayout>(START_LAYOUT)
  useEffect(() => {
    try {
      setLayout(layoutOfJson(window.localStorage.getItem(LAYOUT_KEY(door))))
    } catch {
      setLayout(START_LAYOUT)
    }
  }, [door])
  const saveLayout = (next: GridLayout) => {
    setLayout(next)
    try {
      window.localStorage.setItem(LAYOUT_KEY(door), JSON.stringify(next))
    } catch {
      // a browser that keeps nothing: the layout lasts this visit
    }
  }

  // A row's files window (lib/files-cell): drop, paste or choose; take one out where the draft allows it.
  const [filesFor, setFilesFor] = useState<string | null>(null)
  const filesLine = filesFor ? (lines.find((line) => line.id === filesFor) ?? null) : null
  const fc = useT(FILES_CELL_NS)

  // New…: the small window; what it made comes back to the cell.
  const [newFor, setNewFor] = useState<{ readonly typed: string; readonly busy: boolean; readonly refusal: string | null } | null>(null)
  const answer = useRef<((input: CellInput | null) => void) | null>(null)
  const closeNew = (input: CellInput | null) => {
    answer.current?.(input)
    answer.current = null
    setNewFor(null)
  }
  const onNew = useCallback((_row: GridRow<DraftGridLine>, typed: string) => {
    answer.current?.(null)
    setNewFor({ typed, busy: false, refusal: null })
    return new Promise<CellInput | null>((resolve) => {
      answer.current = resolve
    })
  }, [])
  const addNew = async (product: NewProduct) => {
    const make = gridRef.current.newProduct
    if (!make) return
    setNewFor((now) => (now ? { ...now, busy: true, refusal: null } : now))
    const styleId = await make(product).catch(() => null)
    if (styleId) closeNew({ kind: 'pick', value: styleId, label: product.name })
    else setNewFor((now) => (now ? { ...now, busy: false, refusal: pc('new.failed') } : now))
  }

  const productOptions = useMemo(() => {
    const choices: ProductChoice[] = model.styles.map((style) => ({ id: style.id, name: style.name, code: style.code, kind: null, own: style.ownLabel }))
    return productOptionsOf(choices, pc, kindWord)
  }, [model.styles, pc, kindWord])

  const columns = useMemo<LinesGridColumn<DraftGridLine>[]>(() => {
    const out: LinesGridColumn<DraftGridLine>[] = [
      {
        colId: 'product',
        band: 'what',
        label: t('col.product'),
        pinned: 'left',
        width: 260,
        alwaysShown: true,
        text: (line) => line?.product?.name ?? line?.words ?? '',
        renderer: ({ row }) => <ProductCell face={productFaceOfLine(row.line)} />,
        editable: (line) => !line?.catalogue,
        heldWhy: (line) => (line?.catalogue ? t('draft.catalogueProduct') : null),
        edit: { kind: 'list', options: () => productOptions, words: true, ...(grid.newProduct ? { onNew, newHint: pc('list.newHint') } : {}) },
        aliases: ['model', 'style', 'article', 'item', 'modello', 'articolo', 'prodotto'],
      },
      {
        colId: 'colour',
        band: 'what',
        label: t('col.colour'),
        width: 160,
        text: (line) => line?.row.material.words ?? line?.colourText ?? '',
        ownWords: (line) => !!line && !line.catalogue && line.row.material.how === 'NONE' && !!line.colourText,
        editable: (line) => !line || !line.catalogue || line.row.material.how !== 'NONE',
        heldWhy: (line) => (line?.catalogue && line.row.material.how === 'NONE' ? t('draft.noColours') : null),
        edit: { kind: 'list', options: (line) => (line?.row.material.options ?? []).map((option) => ({ value: option.value, label: option.words })), words: true },
        aliases: ['color', 'material', 'leather', 'colore', 'materiale', 'pelle'],
      },
      {
        colId: 'size',
        band: 'howMany',
        label: t('col.size'),
        width: 128,
        text: (line) => {
          if (!line) return ''
          if (line.byPerson) return t('draft.people', { count: line.row.sizes.people })
          if (line.sizes.length > 1) return line.row.sizes.run ?? ''
          if (line.sizing === 'MADE_TO_MEASURE' && line.sizes.length === 0) return t('draft.mtm')
          return sizeOf(line) ?? ''
        },
        ownWords: (line) => !!line && !line.catalogue && sizeOf(line) !== null,
        editable: (line) => !severalSizes(line),
        heldWhy: (line) => (severalSizes(line) ? t('draft.severalSizesHint') : null),
        edit: { kind: 'list', options: (line) => (line?.catalogue ? line.offered.map((size) => ({ value: size, label: size })) : [{ value: MTM_VALUE, label: t('draft.mtm') }]), words: true },
        ...(actions?.onSizes ? { onOpen: (row: GridRow<DraftGridLine>) => row.line && actions.onSizes?.(row.line.id) } : {}),
        aliases: ['sizes', 'taglia', 'taglie'],
      },
      {
        colId: 'pieces',
        band: 'howMany',
        label: t('col.pieces'),
        width: 96,
        number: true,
        text: (line) => (line?.pieces ? String(line.pieces) : ''),
        editable: (line) => !severalSizes(line),
        heldWhy: (line) => (severalSizes(line) ? t('draft.severalSizesHint') : null),
        edit: { kind: 'number' },
        ...(actions?.onSizes ? { onOpen: (row: GridRow<DraftGridLine>) => row.line && actions.onSizes?.(row.line.id) } : {}),
        aliases: ['qty', 'quantity', 'pcs', 'pezzi', 'quantità', 'q.tà'],
      },
      {
        colId: 'files',
        band: 'filesDelivery',
        label: t('col.files'),
        width: 112,
        text: (line) => (line ? String(cellFilesOf(line, false).filter((file) => file.name !== null).length || '') : ''),
        renderer: ({ row, column }) => <FilesCell files={cellFilesOf(row.line, false)} mayAdd={!!grid.files && !model.writeHeld} label={column.label} {...(grid.files && row.line ? { onOpen: () => setFilesFor(row.line!.id) } : {})} />,
        ...(grid.files ? { onOpen: (row: GridRow<DraftGridLine>) => row.line && setFilesFor(row.line.id) } : {}),
      },
    ]
    for (const column of own) {
      const id = `own:${column.id}`
      const valueOf = (line: DraftGridLine | null) => (line ? (line.row.own[column.id] ?? null) : null)
      out.push({
        colId: id,
        band: 'yours',
        label: column.name,
        own: true,
        width: 150,
        number: column.kind === 'NUMBER',
        text: (line) => {
          const value = valueOf(line)
          if (value === null) return ''
          if (column.kind === 'YES_NO') return value === true ? t('own.yes') : t('own.no')
          return String(value)
        },
        edit: column.kind === 'NUMBER' ? { kind: 'number' } : column.kind === 'YES_NO' ? { kind: 'list', options: () => [{ value: 'yes', label: t('own.yes') }, { value: 'no', label: t('own.no') }] } : column.kind === 'CHOICE' ? { kind: 'list', options: () => column.choices.map((choice) => ({ value: choice, label: choice })) } : { kind: 'text' },
      })
    }
    if (prices) {
      const currency = prices.currency
      const byLine = (line: DraftGridLine | null) => (line ? prices.byLine[line.id] : undefined)
      const mayType = prices.edit && prices.ownPrice !== false && !!actions?.onPrice
      out.push(
        {
          colId: 'price:brand',
          band: 'price',
          label: door === 'portal' ? t('col.yourPrice') : t('col.brandPrice'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 118,
          money: true,
          number: true,
          text: (line) => gridMoney(byLine(line)?.own ?? null, currency, locale),
          ...(mayType ? { edit: { kind: 'number' as const }, editText: (line: DraftGridLine | null) => byLine(line)?.own ?? '', typedNumber: (value: number) => gridMoney(value, currency, locale) } : {}),
          aliases: ['price', 'unit price', 'prezzo', 'brand price'],
        },
        {
          colId: 'price:same',
          band: 'price',
          label: t('col.same'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 128,
          money: true,
          text: (line) => (line ? priceCheckWords(priceCheckOf(byLine(line)?.own ?? null, byLine(line)?.list ?? null), locale, t) : ''),
          renderer: ({ row }) => {
            const check = priceCheckOf(byLine(row.line)?.own ?? null, byLine(row.line)?.list ?? null)
            return <PriceCheckChip check={check} words={priceCheckWords(check, locale, t)} />
          },
        },
        {
          colId: 'price:factory',
          band: 'price',
          label: t('col.factoryPrice'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 118,
          money: true,
          number: true,
          text: (line) => gridMoney(byLine(line)?.list ?? null, currency, locale),
        },
        {
          colId: 'price:total',
          band: 'price',
          label: t('col.lineTotal'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 124,
          money: true,
          number: true,
          text: (line) => gridMoney(lineTotalOf(byLine(line)?.list ?? null, line?.pieces ?? null), currency, locale),
        },
      )
    }
    return out
  }, [t, pc, productOptions, grid.newProduct, grid.files, onNew, actions, own, prices, door, locale, model.writeHeld])

  const onWrite = useCallback(
    (writes: readonly RowWrite[], onRow?: (result: RowResult) => void) =>
      writeDraftRows(writes, {
        ...(onRow ? { onRow } : {}),
        lines: linesRef.current,
        customIds: () => new Set((requestRef.current?.customLines ?? []).map((line) => line.id)),
        // The host's own-value and price writes: its grid door's, else the old table's actions (the same calls).
        door: { ...gridRef.current, onOwnValue: gridRef.current.onOwnValue ?? actionsRef.current?.onOwnValue, onPrice: gridRef.current.onPrice ?? actionsRef.current?.onPrice },
        own,
        words: (key, params) => t(key, params),
      }),
    [own, t],
  )

  const counts = prices ? priceCheckCounts(lines.map((line) => priceCheckOf(prices.byLine[line.id]?.own ?? null, prices.byLine[line.id]?.list ?? null))) : null
  const foot = counts && (counts.differ > 0 || counts.noBrand > 0) ? t('foot.prices', { differ: counts.differ, noBrand: counts.noBrand }) : null
  const mayWrite = model.mode === 'draft'

  return (
    <>
      <LinesGrid<DraftGridLine>
        name={t('name')}
        lines={lines}
        idOf={(line) => line.id}
        columns={columns}
        prices={prices !== null}
        {...(mayWrite ? { onWrite } : {})}
        heldWhy={model.writeHeld}
        actions={{
          ...(actions?.onCopy ? { onCopy: (row: GridRow<DraftGridLine>) => row.line && actions.onCopy?.(row.line.id) } : {}),
          ...(actions?.onTakeOut ? { onTakeOut: (row: GridRow<DraftGridLine>) => row.line && actions.onTakeOut?.(row.line.id) } : {}),
        }}
        layout={layout}
        onLayout={saveLayout}
        {...(actions?.onColumns ? { onAddColumn: actions.onColumns } : {})}
        emptyRows={mayWrite}
        foot={foot}
        loading={request === null && model.rows.length > 0}
      />
      {filesLine && grid.files ? (
        <FilesWindow
          title={fc('window.title', { n: filesLine.seq })}
          files={cellFilesOf(filesLine, !!grid.files.onRemove && !model.writeHeld)}
          uploads={grid.files.uploads.filter((upload) => upload.lineId === filesLine.id)}
          door={{
            ...(model.writeHeld ? {} : { onFiles: (list: File[]) => grid.files?.onAdd(filesLine.id, filesLine.sizing === 'MADE_TO_MEASURE', list) }),
            ...(grid.files.onRemove && !model.writeHeld ? { onRemove: (file: CellFile) => { const draftFile = filesLine.files.find((entry) => entry.id === file.id); if (draftFile) grid.files?.onRemove?.(draftFile) } } : {}),
          }}
          addHeld={model.writeHeld ?? grid.files.addHeld}
          filesInOrder={request ? [...(request.files?.logos ?? []), ...(request.files?.references ?? []), ...(request.files?.sheets ?? [])].length : 0}
          {...(filesLine.sizing === 'MADE_TO_MEASURE' ? { note: fc('window.sheets') } : {})}
          onClose={() => setFilesFor(null)}
        />
      ) : null}
      {newFor ? <NewProductWindow startName={newFor.typed} pictures={false} busy={newFor.busy} refusal={newFor.refusal} onCancel={() => closeNew(null)} onAdd={(product) => void addNew(product)} /> : null}
    </>
  )
}
