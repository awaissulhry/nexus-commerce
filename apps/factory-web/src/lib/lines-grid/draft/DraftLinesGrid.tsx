'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { PEOPLE_LIMITS, personPlaceWords } from '@nexus/factory-domain/sales/portal-ordering/people'
import { Button, Tag } from '@nexus/ui/primitives'
import { Menu } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import type { ReadOrderLog } from '../../change-log/api'
import { useLocale, useT } from '../../i18n/provider'
import { FilesCell } from '../../files-cell/view/FilesCell'
import { FilesWindow } from '../../files-cell/view/FilesWindow'
import type { GridRowInput } from '../../order-draft/schema'
import type { LineHold, ShipToOption, StillOpenField } from '../../order-draft/model'
import type { UploadRow } from '../../order-draft/view/files'
import { FILES_CELL_NS, liveFiles, type CellFile } from '../../files-cell/model'
import { PRODUCT_CELL_NS } from '../../product-cell/model'
import { ProductCell } from '../../product-cell/view/ProductCell'
import { LINES_GRID_NS, newRowKey, type GridRow, type LinesGridColumn, type RowWrite } from '../model'
import { ownColumnOf, priceColumnsOf } from '../columns'
import { createRowProducts } from './row-product'
import type { DraftFiles } from './use-draft-files'
import { LineHistoryWindow } from './LineHistoryWindow'
import { type GridLayout } from '../labels'
import { askPriceActs, type PriceAsk } from '../price-ask'
import { gridMoney, lineTotalOf, priceCheckCounts, priceCheckOf } from '../prices'
import { LinesGrid, type LinesGridDoor } from '../view/LinesGrid'
import { deliverOptionsOf, useCellWindows, useProductOptions, type NewProductDoor } from '../view/cell-windows'
import { QuickField } from '../view/QuickField'
import { HiddenCell } from '../view/HiddenCell' // N22 (session 6)
import { CELL_OF_FIELD, cellFilesOf, copyOfRow, copyWayOf, draftGridLinesOf, isHiddenShipTo, layoutForDraft, layoutOfDraft, marksOf, materialOptionsOf, MTM_VALUE, MTM_WORDS, priceFromWords, productFaceOfLine, refusedWordsOf, shipToWords, shownShipTo, sizesOutOf, takeOutOf, writeDraftRows, writeWithFactoryPrices, type DraftGridLine, type DraftGridRequest, type DraftLinesActions, type DraftLinesModel, type SaveFactoryPrice, type SaveGridRows, type SizeOut } from './model'
import { sized } from '../../size'
import { paidWithVat } from '../vat-on-top'

/** What a host gives the draft's grid beyond the lines' model and actions. */
export interface DraftGridHost {
  /** The draft as read (null: no draft yet — the first write makes it). */
  readonly request: DraftGridRequest | null
  /** The batch route (`PUT …/order-requests/:id/rows`); the first write makes the draft. */
  readonly saveRows: SaveGridRows
  /** The customer's delivery addresses (Deliver to). */
  readonly addresses: readonly ShipToOption[]
  /** The office's door: the customer's name ("Race suit · Seed Racing"); the portal: null. */
  readonly customer: string | null
  /** A row's files: add (`sheets`: a custom-size row's measurements; its designs are files like any other row's), take out, what goes up now; absent: the column only counts. */
  readonly files?: DraftGridFiles
  /**
   * A product's colours, where `styles` does not hold them yet (the office reads them one product at a time): a pasted or filled colour
   * waits for them. Only of a product of the list: the customer's own, or everybody's.
   */
  readonly readColours?: (styleId: string) => Promise<readonly { readonly id: string; readonly name: string }[]>
  /** New… in the product list; absent: no New…. */
  readonly newProduct?: NewProductDoor
  /** The office, a private customer: the VAT (percent) they pay on top of our price. */
  readonly vatOnTop?: string | null
  /** The office types the factory's price in the grid (O2; its right and the price right); absent: it is only read. */
  readonly saveFactoryPrice?: SaveFactoryPrice
  /** A row's options that are no column of the grid (its choices beside the material), behind the ⋯. */
  readonly onOptions?: (lineId: string) => void
  /** "Ask for a price" in the ⋯ of a row (the customer's door, a person with the price right); absent: no entry. */
  readonly priceAsk?: PriceAsk | null
  /** The history of one line (the office: the server gives it there only); absent: no History. Give it a stable function. */
  readonly history?: (lineId: string) => ReadOrderLog
  /** What holds Send, line by line (the portal): each said on its own cell; absent: nothing does. */
  readonly holds?: readonly LineHold[]
  /** What else the bar says after its count ("the customer's message is on Overview"). */
  readonly note?: string | null
  /** The bar's "Saved 14:02" (null: nothing saved yet); absent: "Autosave on". */
  readonly saved?: string | null
  /** The grid's doors for the host: "Add lines" (a phone's foot draws it; null: not now) and "go to this line's field" (Still open). Give it a stable function. */
  readonly onDoor?: (door: DraftGridDoor | null) => void
  /** The host's foot draws "Add lines" on a phone (the New order window); else it stands under the cards. */
  readonly addLinesInFoot?: boolean
  /** The products are being read now (the list says so); absent: they are there. */
  readonly readingProducts?: boolean
  /** The product list of the first empty row opens by itself, once: a new order starts with it. */
  readonly startsOpen?: boolean
  /** A product chosen on another page: it stands on the first line, and the next question opens (once). */
  readonly startsWith?: string | null
  /** Keys the host answers itself, for the foot's ⓘ. */
  readonly moreKeys?: readonly { readonly keys: readonly string[]; readonly does: string }[]
}

export interface DraftGridDoor extends Pick<LinesGridDoor, 'addLines' | 'goToNew' | 'openNew' | 'settle' | 'busy'> {
  readonly goTo: (lineId: string, field: StillOpenField | null) => void
}

/** The short way of a customer's order: what is said after the product, in this order. */
const QUICK: readonly string[] = ['product', 'material', 'colour', 'size', 'pieces', 'files']
/** One garment for one person. */
const isToMeasure = (line: DraftGridLine | null): boolean => line?.sizing === 'MADE_TO_MEASURE'
/** The product's own leathers, when it has any: nothing else is offered for it. */
const ownLeathers = (names: readonly string[] | null): readonly string[] | null => (names && names.length > 0 ? names : null)
/** The materials in the order they are offered, so a button never moves when it is pressed; "Other" is the way to one's own words, no material. */
const inTheirOrder = (names: readonly string[], offered: readonly string[], other: string): readonly string[] => {
  const place = (name: string) => {
    const at = offered.findIndex((entry) => entry.toLowerCase() === name.toLowerCase())
    return at < 0 ? offered.length : at
  }
  return names.filter((name) => name !== other).sort((a, b) => place(a) - place(b))
}
// Made to measure: how many people, typed in its one row ("3" = Person 1 to 3, named later). In rows of their own, they change in their window.
const countsPeople = (line: DraftGridLine | null): boolean => line?.sizing === 'MADE_TO_MEASURE' && line.rowsOfLine === 1
const lineIdOf = (line: DraftGridLine): string => line.id
const noPictures = (files: readonly CellFile[]): CellFile[] => [...files]

/** The same value as long as its content is the same (a host's fresh array of the same rows rebuilds nothing). */
function useSame<T>(value: T): T {
  const kept = useRef(value)
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value
  return kept.current
}

export interface DraftGridFiles {
  readonly onAdd: (rowId: string, sheets: boolean, files: File[]) => void
  /** Small pictures, View and Download, and what may be done with each file (use-draft-files.ts); absent: the files are only counted. */
  readonly each?: DraftFiles
  readonly uploads: readonly UploadRow[]
  /** Why no file may be added now (words: a preview, offline, the cap, uploads closed), else null. */
  readonly addHeld: string | null
  /** A sent order (the office): a made-to-measure line's size sheets are still added and taken out, no other file; `words`: why not. */
  readonly sheetsOnly?: string | null
}

/**
 * Session 2 PR 2 (design 1 portal New order, 2 office draft) — the draft's lines on THE grid. WHAT: Product (the customer's designs, the
 * factory's range, New…, Other) · Material · Colour. HOW MANY: Size (one per row) · Pieces · Note · Person. FILES & DELIVERY: Files ·
 * Deliver to. YOURS: the customer's own columns. PRICE, for a person with the price right only (`model.prices`): Your / Brand price ·
 * Same? · Factory price · Total. Every write goes through `writeDraftRows` (the batch route); a refusal stands in the row's cell. The
 * columns' order, names and what is hidden are kept on the draft (`lineLayout`), so both doors read the same.
 */
export function DraftLinesGrid({ model, actions, grid }: { readonly model: DraftLinesModel; readonly actions?: DraftLinesActions; readonly grid: DraftGridHost }): ReactElement {
  return (
    <WithMessages namespaces={[LINES_GRID_NS, PRODUCT_CELL_NS, 'products', FILES_CELL_NS]}>
      <Grid model={model} actions={actions} grid={grid} />
    </WithMessages>
  )
}

function Grid({ model, actions, grid }: { readonly model: DraftLinesModel; readonly actions?: DraftLinesActions; readonly grid: DraftGridHost }): ReactElement {
  const t = useT(LINES_GRID_NS)
  const pc = useT(PRODUCT_CELL_NS)
  const fc = useT(FILES_CELL_NS)
  const locale = useLocale()
  const door = model.door
  const request = grid.request
  // A host builds its model anew on every render (a key typed in the Subject): the grid's columns change only with their content.
  const styles = useSame(model.styles)
  const prices = useSame(model.prices)
  const ownColumns = useSame(model.columns)
  const lines = useMemo(() => (request ? draftGridLinesOf(request, styles, locale) : []), [request, styles, locale])
  const marks = useSame(marksOf(grid.holds ?? [], lines, !!prices))
  const own = useMemo(() => ownColumns.filter((column) => !column.closed), [ownColumns])
  const addresses = useSame(grid.addresses)
  const makesNew = !!grid.newProduct
  // The host's own window asks a size list too.
  const newAsks = grid.newProduct && 'open' in grid.newProduct ? 'list.newHintSizes' : 'list.newHint'
  const hasFiles = !!grid.files
  // "Add" is not offered where no file can come now (the window behind the cell says why).
  const takesFiles = hasFiles && grid.files?.addHeld === null
  const offeredMaterials = useMemo(() => (request?.materials ?? []).map((material) => material.name), [request?.materials])

  // ---- the columns' layout: the draft's own (both doors read it); what is chosen before there is a draft goes with the first write ----
  const kept = useMemo(() => layoutOfDraft(request?.lineLayout), [request?.lineLayout])
  const [chosen, setChosen] = useState<GridLayout | null>(null)
  const layout = chosen ?? kept

  // What the writes read: the newest of everything (they run one after the other, outside a render).
  const now = useRef({ lines, request, grid, actions, own, chosen, offeredMaterials, styles })
  now.current = { lines, request, grid, actions, own, chosen, offeredMaterials, styles }
  // The office changes a SENT order's lines as a draft's: each cell saves at once, the customer sees it.
  const mayWrite = model.mode === 'draft' || model.sentAdds === true
  // The customer's own draft is typed the short way; the office's grid stays as it is.
  const quick = door === 'portal' && model.mode === 'draft' && model.writeHeld === null
  const typesFactoryPrice = mayWrite && door === 'office' && !!grid.saveFactoryPrice
  const save = useCallback<SaveGridRows>(async (rows, lineLayout) => {
    const waits = now.current.request === null && now.current.chosen !== null && lineLayout === undefined
    const answer = await now.current.grid.saveRows(rows, waits ? layoutForDraft(now.current.chosen!) : lineLayout)
    if (answer && (waits || lineLayout !== undefined)) setChosen(null)
    return answer
  }, [])
  const onLayout = (next: GridLayout) => {
    setChosen(next)
    if (request) void save([], layoutForDraft(next))
  }

  // Still open names a line and a field of it: the first row of that line, its cell.
  const gridDoor = useRef<LinesGridDoor | null>(null)
  const onDoor = useCallback((door: LinesGridDoor | null) => {
    gridDoor.current = door
    setReady(door !== null)
    now.current.grid.onDoor?.(
      door && {
        addLines: door.addLines,
        goToNew: door.goToNew,
        openNew: door.openNew,
        settle: door.settle,
        busy: door.busy,
        goTo: (lineId, field) => {
          const row = now.current.lines.find((line) => line.lineId === lineId)
          if (row) door.goTo(row.id, field ? CELL_OF_FIELD[field] : 'product')
        },
      },
    )
  }, [])

  // A new order starts with its product list open: once, when the list is here and the row is there to take it.
  const [ready, setReady] = useState(false)
  const started = useRef(false)
  useEffect(() => {
    // The list opens at once and fills itself; a product chosen elsewhere waits for its name.
    if (!(grid.startsOpen || grid.startsWith) || started.current || !ready || (grid.startsWith && grid.readingProducts)) return
    started.current = true
    const product = grid.startsWith ? styles.find((style) => style.id === grid.startsWith) : undefined
    if (product) return gridDoor.current?.openNew({ kind: 'pick', value: product.id, label: product.name })
    // Whoever types already (a subject, a message) is not interrupted.
    const field = document.activeElement
    if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== '') return
    gridDoor.current?.openNew()
  }, [grid.startsOpen, grid.startsWith, grid.readingProducts, ready, styles])

  // The product in a row now (its line's, or the one just picked or pasted): its colours and offered sizes (row-product.ts).
  const [products] = useState(() => createRowProducts({ styles: () => now.current.styles, read: () => now.current.grid.readColours }))

  // ---- a row's files window (lib/files-cell): drop, paste or choose; take one out where the draft allows it ---------------------------
  const [filesFor, setFilesFor] = useState<string | null>(null)
  const filesLine = filesFor ? (lines.find((line) => line.id === filesFor) ?? null) : null
  const withPictures = grid.files?.each?.withPictures ?? noPictures
  // Why this line takes no file now, though another may (a sent order: size sheets only).
  const sheetsOnly = grid.files?.sheetsOnly ?? null
  const fileHeldOf = useCallback((line: DraftGridLine | null): string | null => (line?.sizing === 'MADE_TO_MEASURE' ? null : sheetsOnly), [sheetsOnly])

  // ---- the lists of a cell, and their small windows (New product, Deliver this line to…) ------------------------------------------------
  const windows = useCellWindows(grid.newProduct)
  const { onNewProduct, onNewAddress } = windows
  const productOptions = useProductOptions(styles)
  const deliverOptions = useMemo(() => deliverOptionsOf(addresses, t('deliver.asOrder')), [addresses, t])
  // The server leaves the line's address out for a reader who may not see it: the column then is not there at all.
  const delivers = lines.length === 0 || lines.some((line) => line.shipTo !== undefined)
  const byPersonWhy = useCallback((line: DraftGridLine | null) => (line?.byPerson ? t('draft.byPerson') : null), [t])
  const personCell = useCallback((person: NonNullable<DraftGridLine['person']>) => person.name.trim() || personPlaceWords(person.place)[locale], [locale])
  const severalPeople = lines.some((line) => (line.person !== null && line.rowsOfLine > 1) || line.peopleHidden !== null)
  const opensPeople = !!actions?.onSizes
  const people = useMemo(() => (opensPeople ? { onOpen: (row: GridRow<DraftGridLine>) => (row.line?.byPerson ? now.current.actions?.onSizes?.(row.line.lineId) : undefined) } : {}), [opensPeople])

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
        renderer: ({ row }) => <ProductCell face={productFaceOfLine(row.line)} owner={grid.customer} />,
        edit: { kind: 'list', options: () => productOptions, loading: () => now.current.grid.readingProducts === true, words: true, ...(makesNew ? { onNew: onNewProduct, newHint: pc(newAsks) } : {}) },
        aliases: ['model', 'style', 'article', 'item', 'modello', 'articolo', 'prodotto'],
      },
      {
        colId: 'material',
        band: 'what',
        label: t('col.material'),
        width: 130,
        cardAt: 3,
        text: (line) => line?.material ?? '',
        ownWords: (line) => !!line?.material && offeredMaterials.length > 0 && !offeredMaterials.some((name) => name.toLowerCase() === line.material!.toLowerCase()),
        nothing: '—',
        edit: { kind: 'list', options: (line, cells) => (ownLeathers(products.leathers(line, cells)) ?? inTheirOrder(materialOptionsOf(line, offeredMaterials, now.current.lines), offeredMaterials, t('draft.otherMaterial'))).map((name) => ({ value: name, label: name })), words: true },
        aliases: ['leather', 'fabric', 'materiale', 'pelle', 'tessuto'],
      },
      {
        colId: 'colour',
        band: 'what',
        label: t('col.colour'),
        width: 108,
        cardAt: 4,
        text: (line) => line?.colour?.name ?? line?.colourText ?? '',
        ownWords: (line) => !!line && !line.colour && !!line.colourText,
        nothing: '—',
        edit: { kind: 'list', options: (line, cells) => products.colours(line, cells).map((colour) => ({ value: colour.id, label: colour.name })), ready: products.ready, words: true },
        aliases: ['color', 'colore'],
      },
      {
        colId: 'size',
        band: 'howMany',
        label: t('col.size'),
        width: 124,
        cardAt: 1,
        text: (line) => sized(line?.size) ?? (line?.sizing === 'MADE_TO_MEASURE' ? t('draft.toMeasure') : ''),
        editText: (line) => line?.size ?? (line?.sizing === 'MADE_TO_MEASURE' ? t('draft.mtm') : ''),
        ownWords: (line) => !!line?.size && !line.offered.includes(line.size),
        nothing: '—',
        editable: (line) => !line?.byPerson || line.peopleOpen,
        heldWhy: byPersonWhy,
        edit: {
          kind: 'list',
          options: (line, cells) => (products.offered(line, cells)?.sizes ?? []).map((size) => ({ value: size, label: sized(size) })),
          words: true,
          chips: {
            title: (line, cells) => {
              const product = products.offered(line, cells)
              return product ? t('size.title', { product: product.name }) : t('size.titleNone')
            },
            more: () => [{ value: MTM_VALUE, label: t('draft.mtm'), sub: t('size.mtmHint'), searchText: MTM_WORDS }],
            ownWords: t('size.own'),
            ownWordsHint: t('size.ownHint'),
            foot: t('size.foot'),
          },
        },
        ...people,
        aliases: ['sizes', 'taglia', 'taglie'],
      },
      {
        colId: 'pieces',
        band: 'howMany',
        label: t('col.pieces'),
        width: 78,
        number: true,
        cardAt: 2,
        text: (line) => (line?.pieces ? String(line.pieces) : ''),
        editable: (line) => !line?.byPerson || countsPeople(line),
        heldWhy: byPersonWhy,
        // One suit for one person, until somebody says more.
        edit: { kind: 'number', whole: true, first: (_line, cells) => (cells.size?.kind === 'pick' && cells.size.value === MTM_VALUE ? 1 : null) },
        ...people,
        aliases: ['qty', 'quantity', 'pcs', 'pezzi', 'quantità', 'q.tà'],
      },
      {
        colId: 'note',
        band: 'howMany',
        label: t('col.note'),
        width: 120,
        cardAt: 8,
        text: (line) => line?.note ?? '',
        edit: { kind: 'text' },
        aliases: ['notes', 'remark', 'nota', 'note riga'],
      },
      {
        colId: 'person',
        band: 'howMany',
        label: t('col.person'),
        width: 130,
        // Rows of several people look the same without their names.
        hiddenAtFirst: !severalPeople,
        cardAt: 9,
        text: (line) => (line?.person ? [personCell(line.person), line.person.number].filter(Boolean).join(' · ') : line?.peopleHidden ? t('draft.people', { count: line.peopleHidden }) : ''),
        ...people,
      },
      {
        colId: 'files',
        band: 'filesDelivery',
        label: t('col.files'),
        width: 100,
        cardAt: 20,
        cardWide: true,
        // The picture of a suit is what the factory makes: it is asked at once.
        quickWhen: isToMeasure,
        text: (line) => (line ? String(liveFiles(cellFilesOf(line, false)).length || '') : ''),
        renderer: ({ row, column }) => <FilesCell files={withPictures(cellFilesOf(row.line, false))} mayAdd={takesFiles && mayWrite && !model.writeHeld && fileHeldOf(row.line) === null} label={column.label} {...(hasFiles && row.line ? { onOpen: () => setFilesFor(row.line!.id) } : {})} />,
        ...(hasFiles ? { onOpen: (row: GridRow<DraftGridLine>) => row.line && setFilesFor(row.line.id) } : {}),
      },
    ]
    if (delivers) {
      // N22 (session 6): a line's own address the brand does not share with this reader — a lock and "Hidden by …", never edited there.
      const hidden = (line: DraftGridLine | null): line is DraftGridLine => !!line && isHiddenShipTo(line.shipTo)
      const hiddenWords = door === 'portal' ? t('deliver.hiddenByAdmin') : t('deliver.hiddenByCustomer')
      out.push({
        colId: 'deliver',
        band: 'filesDelivery',
        label: t('col.deliver'),
        width: 134,
        cardAt: 10,
        text: (line) => {
          const shipTo = shownShipTo(line?.shipTo)
          return shipTo ? shipToWords(shipTo) : ''
        },
        nothing: t('deliver.asOrder'),
        editable: (line) => !hidden(line),
        heldWhy: (line) => (hidden(line) ? hiddenWords : null),
        renderer: ({ row: { line } }) => (hidden(line) ? <HiddenCell words={hiddenWords} /> : undefined),
        edit: { kind: 'list', options: () => deliverOptions, onNew: onNewAddress, newLabel: t('deliver.new'), newHint: t('deliver.newHint') },
        aliases: ['delivery', 'ship to', 'address', 'consegna', 'destinazione'],
      })
    }
    for (const column of own) out.push(ownColumnOf<DraftGridLine>(column, t, locale, (line) => (line ? (line.ownValues[column.id] ?? null) : null)))
    if (prices) {
      const byLine = (line: DraftGridLine) => prices.byLine[line.lineId]
      const ourPriceWords = (line: DraftGridLine): string | null => {
        const paid = paidWithVat(byLine(line)?.list, now.current.grid.vatOnTop, prices.currency, locale)
        return [priceFromWords(byLine(line), t), paid ? t('price.withVat', { price: paid }) : null].filter((words) => words !== null).join(' · ') || null
      }
      out.push(
        ...priceColumnsOf<DraftGridLine>({
          door,
          currency: prices.currency,
          locale,
          t,
          brand: (line) => byLine(line)?.own ?? null,
          factory: (line) => byLine(line)?.list ?? null,
          // The office reads where our price comes from, before the Confirm takes it.
          ...(door === 'office' ? { factorySub: ourPriceWords, factoryHint: ourPriceWords } : {}),
          pieces: (line) => line.pieces,
          brandSub: (line) => (line.rowsOfLine > 1 ? t(line.person ? 'price.allPeople' : 'price.allSizes', { count: line.rowsOfLine }) : null),
          // The customer types its own price; the office reads it (its route takes none), and types the factory's.
          typesBrand: door === 'portal' && prices.edit,
          typesFactory: typesFactoryPrice,
        }),
      )
    }
    return out
  }, [t, pc, products, productOptions, deliverOptions, delivers, offeredMaterials, byPersonWhy, personCell, people, severalPeople, onNewProduct, onNewAddress, own, prices, door, locale, grid.customer, makesNew, newAsks, hasFiles, takesFiles, withPictures, mayWrite, fileHeldOf, model.writeHeld, typesFactoryPrice])

  const onWrite = useCallback(
    (writes: readonly RowWrite[]) => {
      // The line each row was saved as: a new row's price goes on it in the same write.
      const made = new Map<string, string>()
      const saveHere: SaveGridRows = async (rows, lineLayout) => {
        const verdicts = await save(rows, lineLayout)
        for (const verdict of verdicts ?? []) if (verdict.ok) made.set(verdict.key, verdict.lineId)
        return verdicts
      }
      const saveRows = (rows: readonly RowWrite[]) => writeDraftRows(rows, { door, own: now.current.own, materials: now.current.offeredMaterials, otherMaterial: t('draft.otherMaterial'), lines: now.current.lines, save: saveHere, locale, words: (key, params) => t(key, params) })
      const price = now.current.grid.saveFactoryPrice
      return price ? writeWithFactoryPrices(writes, { save: saveRows, lineOf: (key) => made.get(key) ?? now.current.lines.find((line) => line.id === key)?.lineId ?? null, price, words: (key) => t(key) }) : saveRows(writes)
    },
    [door, save, locale, t],
  )

  // ---- ⋯: Copy row (⌘D: "the next size") and Take out (kept: "Taken out", Put it back) -------------------------------------------------
  const priceOf = (line: DraftGridLine) => prices?.byLine[line.lineId]?.own ?? null
  /** A row act through the batch route: what it is refused for is said in the grid's bar (its row may be new, or gone). The rows it did. */
  const act = async (rows: readonly GridRowInput[]): Promise<string[]> => {
    const verdicts = await save(rows)
    const refused = refusedWordsOf(verdicts, locale, t('draft.notSaved'))
    if (refused !== null) gridDoor.current?.say(refused)
    return (verdicts ?? []).flatMap((verdict) => (verdict.ok ? [verdict.key] : []))
  }
  const [sizesOut, setSizesOut] = useState<readonly SizeOut[]>([])
  const linesOf = (rows: readonly GridRow<DraftGridLine>[]) => rows.flatMap((row) => (row.line ? [row.line] : []))
  const sent = model.mode === 'sent'
  const takeOut = (picked: readonly DraftGridLine[]) => {
    const out = takeOutOf(picked)
    // A sent order keeps one line (the server's rule): said here, with the way on, before anything goes.
    if (sent && out.lines.length >= new Set(lines.map((line) => line.lineId)).size) return gridDoor.current?.say(t('row.lastLine'))
    // The sizes in ONE write, then each whole line (kept: "Taken out · Put it back").
    if (out.sizes.length > 0) void act(out.sizes).then((saved) => setSizesOut((before) => [...before, ...sizesOutOf(picked, saved, newRowKey, { door, priceOf })]))
    for (const lineId of out.lines) actions?.onTakeOut?.(lineId)
  }
  const [historyFor, setHistoryFor] = useState<{ readonly lineId: string; readonly line: string } | null>(null)
  const rowActions = {
    ...(actions?.onCopy
      ? {
          onCopy: ({ line }: GridRow<DraftGridLine>) => {
            if (!line) return
            // The draft's own route copies a line without its people; a sent order has none, so people who are filled in stay with theirs.
            // FR-7 (R2 #18): a person's row of a roster goes as the row — its size with it, never the person (copyWayOf).
            const way = copyWayOf(line, sent)
            if (way === 'people') gridDoor.current?.say(t('row.copyPeople'))
            else if (way === 'row') void act([copyOfRow(line, newRowKey(), { door, price: priceOf(line) })])
            else actions.onCopy?.(line.lineId)
          },
        }
      : {}),
    ...(actions?.onTakeOut
      ? {
          onTakeOut: (row: GridRow<DraftGridLine>) => takeOut(linesOf([row])),
          onTakeOutMany: (rows: readonly GridRow<DraftGridLine>[]) => takeOut(linesOf(rows)),
          takeOutCount: (rows: readonly GridRow<DraftGridLine>[]) => takeOutOf(linesOf(rows)).rows,
          takeOutWords: ({ line }: GridRow<DraftGridLine>) => (line?.person && line.rowsOfLine > 1 ? t('row.takeOutPeople', { count: line.rowsOfLine }) : null),
        }
      : {}),
    ...(grid.history ? { onHistory: ({ line }: GridRow<DraftGridLine>) => line && setHistoryFor({ lineId: line.lineId, line: [line.seq, line.product?.name ?? line.words].filter(Boolean).join(' · ') }) } : {}),
    ...(grid.onOptions || grid.priceAsk || (opensPeople && lines.some((line) => line.byPerson))
      ? {
          more: ({ line }: GridRow<DraftGridLine>) => [
            ...(line && opensPeople && line.byPerson ? [{ id: 'people', label: t('row.people'), onSelect: () => now.current.actions?.onSizes?.(line.lineId) }] : []),
            ...(line && grid.onOptions ? [{ id: 'options', label: t('row.options'), onSelect: () => now.current.grid.onOptions?.(line.lineId) }] : []),
            ...askPriceActs(line, grid.priceAsk, t, (words, tone) => (tone === 'note' ? gridDoor.current?.note(words) : gridDoor.current?.say(words))),
          ],
        }
      : {}),
  }

  // ---- the short way on a phone: for whom a suit is, and one more like the last line --------------------------------------------------------
  const quickAside = ({ line }: GridRow<DraftGridLine>): ReactNode => {
    if (!line || !isToMeasure(line)) return null
    const { lineId } = line
    // One person is asked here. Of several nobody named, the row becomes one row each with the first name: their window asks them all.
    const one = line.person ?? (line.unnamed.length === 1 ? { id: line.unnamed[0]!, name: '', place: 1 } : null)
    if (!one && line.unnamed.length === 0) return null
    const label = line.person && line.rowsOfLine > 1 ? t('quick.whoOf', { place: line.person.place, count: line.rowsOfLine }) : t(one ? 'quick.who' : 'quick.whoAll')
    return (
      <div className="fw-lg-quickrow" data-col="who">
        <span className="fw-lg-quicklabel">{label}</span>
        {one && actions?.onPersonName ? (
          <QuickField value={one.name} label={label} placeholder={t('quick.whoHint')} maxLength={PEOPLE_LIMITS.name} onSave={(name, over) => {
            // A colleague wrote another name meanwhile: said once; typed again, this one goes.
            if (over !== null) return gridDoor.current?.say(t(over.trim() === '' ? 'save.meanwhile.emptied.again' : 'save.meanwhile.written.again', { now: over.trim() }))
            if (name.trim() !== '') now.current.actions?.onPersonName?.(lineId, one.id, name.trim())
          }} />
        ) : one ? (
          <span>{one.name.trim() || personPlaceWords(one.place)[locale]}</span>
        ) : null}
        <span className="fw-lg-quickwho">
          <span className="fw-lg-quiet">{t('quick.whoWhy')}</span>
          {opensPeople ? (
            <Button size="sm" variant="secondary" onClick={() => now.current.actions?.onSizes?.(lineId)}>
              {t(one ? 'quick.measures' : 'row.people')}
            </Button>
          ) : null}
        </span>
      </div>
    )
  }
  const quickLike = {
    words: ({ line }: GridRow<DraftGridLine>) => t(isToMeasure(line) ? 'quick.anotherLike' : 'quick.anotherSize'),
    // The same product, material and colour as a line of its own: its size and its pieces are asked, never repeated.
    run: ({ line }: GridRow<DraftGridLine>) => {
      if (!line) return
      const { size: _size, pieces: _pieces, ...same } = copyOfRow(line, newRowKey(), { door, price: priceOf(line) })
      void act([isToMeasure(line) ? { ...same, pieces: 1 } : same])
    },
  }

  // ---- the bar and the foot ---------------------------------------------------------------------------------------------------------------
  const pieces = lines.reduce((sum, line) => sum + (line.pieces ?? 0), 0)
  const totals = prices ? lines.map((line) => lineTotalOf(prices.byLine[line.lineId]?.list ?? null, line.pieces)).filter((total): total is number => total !== null) : []
  const lineCount = new Set(lines.map((line) => line.lineId)).size
  const count = lines.length === 0 ? (mayWrite ? t('bar.none') : null) : [t('bar.lines', { count: lineCount }), t('bar.pieces', { count: pieces }), ...(prices && totals.length > 0 ? [gridMoney(totals.reduce((sum, total) => sum + total, 0), prices.currency, locale)] : [])].join(' · ')
  const checks = door === 'office' && prices ? priceCheckCounts(lines.map((line) => priceCheckOf(prices.byLine[line.lineId]?.own ?? null, prices.byLine[line.lineId]?.list ?? null))) : null
  const barAside = checks && checks.differ > 0 ? <Tag tone="warning">{grid.customer ? t('bar.differ', { count: checks.differ, brand: grid.customer }) : t('bar.differNone', { count: checks.differ })}</Tag> : null
  const others = lines.filter((line) => !line.product && line.words).length
  const othersWords = door === 'office' && others > 0 ? t('foot.others', { count: others }) : null
  const foot = !mayWrite
    ? undefined
    : sent
      ? [t('foot.sent', { count: lines.length }), othersWords].filter(Boolean).join(' · ')
      : (othersWords ?? (({ rows, empty, phone }: { readonly rows: number; readonly empty: number; readonly phone: boolean }) => (phone ? t('foot.rowsEmpty', { count: rows }) : t(rows === empty ? 'foot.draftEmpty' : 'foot.draft', { count: rows }))))
  const removed = model.removed
  const putBack = (id: string, line: string, onSelect: () => void) => ({ id, label: t('removed.putBack', { line }), disabled: model.writeHeld !== null, onSelect })
  const linesBack = actions?.onPutBack ? removed.map((line) => putBack(line.id, line.words || t('removed.line', { n: line.seq }), () => actions.onPutBack?.(line.id))) : []
  // A size of a line that is still here. Only this page remembers it, so it is never in the count of the lines the draft keeps.
  const sizesBack = sizesOut.filter((size) => lines.some((line) => line.lineId === size.lineId)).map((size) => putBack(size.row.key, size.words, () => void act([size.row]).then((saved) => setSizesOut((before) => before.filter((entry) => !saved.includes(entry.row.key))))))
  const footAside =
    linesBack.length + sizesBack.length > 0 ? (
      <>
        {linesBack.length > 0 ? <Menu label={t('removed.title', { count: linesBack.length })} items={linesBack} /> : null}
        {sizesBack.length > 0 ? <Menu label={t('removed.justNow')} items={sizesBack} /> : null}
      </>
    ) : null

  return (
    <>
      <LinesGrid<DraftGridLine>
        name={t('name')}
        title={t('name')}
        count={[count, grid.note].filter(Boolean).join(' · ') || null}
        barAside={barAside}
        lines={lines}
        idOf={lineIdOf}
        columns={columns}
        prices={prices !== null}
        {...(mayWrite ? { onWrite } : {})}
        heldWhy={model.writeHeld}
        actions={rowActions}
        marks={marks}
        layout={layout}
        {...(mayWrite && !model.writeHeld ? { onLayout } : {})}
        {...(actions?.onColumns ? { onAddColumn: actions.onColumns } : {})}
        emptyRows={mayWrite}
        {...(quick ? { quick: QUICK, quickAside, quickLike } : {})}
        {...(grid.saved !== undefined ? { saved: grid.saved } : {})}
        foot={foot}
        footAside={footAside}
        onDoor={onDoor}
        ownAddLines={grid.addLinesInFoot === true}
        {...(grid.moreKeys ? { moreKeys: grid.moreKeys } : {})}
      />
      {filesLine && grid.files ? (
        <FilesWindow
          title={[fc('window.title', { n: filesLine.seq }), filesLine.product?.name ?? filesLine.words, filesLine.person ? personCell(filesLine.person) : sized(filesLine.size)].filter(Boolean).join(' · ')}
          files={cellFilesOf(filesLine, mayWrite && !model.writeHeld && fileHeldOf(filesLine) === null)}
          uploads={[...grid.files.uploads, ...(grid.files.each?.going ?? [])].filter((upload) => upload.lineId === filesLine.lineId)}
          door={{
            ...grid.files.each?.door,
            ...(!mayWrite || model.writeHeld || (filesLine.sizing === 'MADE_TO_MEASURE' && sheetsOnly !== null) ? {} : { onFiles: (list: File[]) => grid.files?.onAdd(filesLine.lineId, false, list) }),
          }}
          {...(filesLine.sizing === 'MADE_TO_MEASURE' && mayWrite && !model.writeHeld ? { onMeasures: (list: File[]) => grid.files?.onAdd(filesLine.lineId, true, list) } : {})}
          addHeld={model.writeHeld ?? fileHeldOf(filesLine) ?? grid.files.addHeld}
          filesInOrder={request ? [...(request.files?.logos ?? []), ...(request.files?.references ?? []), ...(request.files?.sheets ?? [])].length : 0}
          onClose={() => setFilesFor(null)}
        />
      ) : null}
      {historyFor && grid.history ? <LineHistoryWindow lineId={historyFor.lineId} title={t('row.historyOf', { line: historyFor.line })} log={grid.history} onClose={() => setHistoryFor(null)} /> : null}
      {windows.window}
    </>
  )
}
