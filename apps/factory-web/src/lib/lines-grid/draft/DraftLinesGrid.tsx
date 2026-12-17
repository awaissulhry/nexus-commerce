'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Tag } from '@nexus/ui/primitives'
import { Menu, Thumbnail } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { useLocale, useT } from '../../i18n/provider'
import type { OrderLinesActions, OrderLinesModel } from '../../order-lines/view/OrderLinesTable'
import { FilesCell } from '../../files-cell/view/FilesCell'
import { FilesWindow } from '../../files-cell/view/FilesWindow'
import type { DraftFile, GridRowInput } from '../../order-draft/schema'
import type { LineHold, ShipToOption, StillOpenField } from '../../order-draft/model'
import type { UploadRow } from '../../order-draft/view/files'
import { FILES_CELL_NS, type CellFile } from '../../files-cell/model'
import { productOptionsOf, PRODUCT_CELL_NS, PRODUCT_TYPES, type NewProduct, type NewProductKind, type ProductChoice, type ProductType } from '../../product-cell/model'
import { kindIconOf, ProductCell, useKindWord } from '../../product-cell/view/ProductCell'
import { NewProductWindow } from '../../product-cell/view/NewProductWindow'
import { LINES_GRID_NS, newRowKey, type CellInput, type GridRow, type LinesGridColumn, type RowWrite } from '../model'
import { plainNumber } from '../numbers'
import { createRowProducts } from './row-product'
import { type GridLayout } from '../labels'
import { gridMoney, lineTotalOf, priceCheckCounts, priceCheckOf, priceCheckWords } from '../prices'
import { LinesGrid, type LinesGridDoor } from '../view/LinesGrid'
import { PriceCheckChip } from '../view/cells'
import { DeliverWindow } from './DeliverWindow'
import { AS_ORDER, CELL_OF_FIELD, cellFilesOf, copyOfRow, draftGridLinesOf, layoutForDraft, layoutOfDraft, marksOf, materialOptionsOf, MTM_VALUE, MTM_WORDS, productFaceOfLine, refusedWordsOf, shipToWords, sizesOutOf, takeOutOf, TYPED_ADDRESS, writeDraftRows, writeWithFactoryPrices, type DraftGridLine, type DraftGridRequest, type SaveFactoryPrice, type SaveGridRows, type SizeOut } from './model'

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
  /** A row's files: add (a custom-size row's files are measurement sheets), take out, what goes up now; absent: the column only counts. */
  readonly files?: DraftGridFiles
  /**
   * A product's colours, where `styles` does not hold them yet (the office reads them one product at a time): a pasted or filled colour
   * waits for them. Only of a product of the list: the customer's own, or everybody's.
   */
  readonly readColours?: (styleId: string) => Promise<readonly { readonly id: string; readonly name: string }[]>
  /** New… in the product list; absent: no New…. */
  readonly newProduct?: DraftNewProduct
  /** The office types the factory's price in the grid (O2; its right and the price right); absent: it is only read. */
  readonly saveFactoryPrice?: SaveFactoryPrice
  /** A row's options that are no column of the grid (its choices beside the material), behind the ⋯. */
  readonly onOptions?: (lineId: string) => void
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
  /** Keys the host answers itself, for the foot's ⓘ. */
  readonly moreKeys?: readonly { readonly keys: readonly string[]; readonly does: string }[]
}

export interface DraftGridDoor extends Pick<LinesGridDoor, 'addLines' | 'goToNew' | 'settle' | 'busy'> {
  readonly goTo: (lineId: string, field: StillOpenField | null) => void
}

const lineIdOf = (line: DraftGridLine): string => line.id

/** The same value as long as its content is the same (a host's fresh array of the same rows rebuilds nothing). */
function useSame<T>(value: T): T {
  const kept = useRef(value)
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value
  return kept.current
}

/** New…: the grid's small window (the factory's kinds; what it makes is the customer's own design), or a window of the host's own. */
export type DraftNewProduct =
  | { readonly kinds: () => Promise<readonly NewProductKind[]>; readonly make: (product: NewProduct) => Promise<string> }
  | { readonly open: (typed: string) => Promise<{ readonly id: string; readonly name: string } | null> }

export interface DraftGridFiles {
  readonly onAdd: (rowId: string, sheets: boolean, files: File[]) => void
  readonly onRemove?: (file: DraftFile) => void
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
  const fc = useT(FILES_CELL_NS)
  const kindWord = useKindWord()
  const locale = useLocale()
  const door = model.door ?? 'portal'
  const request = grid.request
  // A host builds its model anew on every render (a key typed in the Subject): the grid's rows and columns change only with their content.
  const modelRows = useSame(model.rows)
  const styles = useSame(model.styles)
  const prices = useSame(model.prices)
  const ownColumns = useSame(model.columns)
  const lines = useMemo(() => (request ? draftGridLinesOf(request, modelRows, styles) : []), [request, modelRows, styles])
  const marks = useSame(marksOf(grid.holds ?? [], lines, !!prices))
  const own = useMemo(() => ownColumns.filter((column) => !column.closed), [ownColumns])
  const addresses = useSame(grid.addresses)
  const makesNew = !!grid.newProduct
  const hasFiles = !!grid.files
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
    now.current.grid.onDoor?.(
      door && {
        addLines: door.addLines,
        goToNew: door.goToNew,
        settle: door.settle,
        busy: door.busy,
        goTo: (lineId, field) => {
          const row = now.current.lines.find((line) => line.lineId === lineId)
          if (row) door.goTo(row.id, field ? CELL_OF_FIELD[field] : 'product')
        },
      },
    )
  }, [])

  // The product in a row now (its line's, or the one just picked or pasted): its colours and offered sizes (row-product.ts).
  const [products] = useState(() => createRowProducts({ styles: () => now.current.styles, read: () => now.current.grid.readColours }))

  // ---- a row's files window (lib/files-cell): drop, paste or choose; take one out where the draft allows it ---------------------------
  const [filesFor, setFilesFor] = useState<string | null>(null)
  const filesLine = filesFor ? (lines.find((line) => line.id === filesFor) ?? null) : null
  // Why this line takes no file now, though another may (a sent order: size sheets only).
  const sheetsOnly = grid.files?.sheetsOnly ?? null
  const fileHeldOf = useCallback((line: DraftGridLine | null): string | null => (line?.sizing === 'MADE_TO_MEASURE' ? null : sheetsOnly), [sheetsOnly])

  // ---- the small windows of a list (New product, Deliver this line to…): what they made comes back to the cell ------------------------
  const [win, setWin] = useState<{ readonly kind: 'product' | 'address'; readonly typed: string; readonly busy: boolean; readonly refusal: string | null } | null>(null)
  const answer = useRef<((input: CellInput | null) => void) | null>(null)
  const closeWin = useCallback((input: CellInput | null) => {
    answer.current?.(input)
    answer.current = null
    setWin(null)
  }, [])
  const ask = useCallback((kind: 'product' | 'address', typed: string) => {
    answer.current?.(null)
    setWin({ kind, typed, busy: false, refusal: null })
    return new Promise<CellInput | null>((resolve) => {
      answer.current = resolve
    })
  }, [])
  const [kinds, setKinds] = useState<readonly NewProductKind[] | null>(null)
  const productWindow = win?.kind === 'product'
  useEffect(() => {
    const host = now.current.grid.newProduct
    if (!productWindow || kinds !== null || !host || !('kinds' in host)) return
    host
      .kinds()
      .then(setKinds)
      .catch(() => setKinds([]))
  }, [productWindow, kinds])
  const onNewProduct = useCallback(
    async (_row: GridRow<DraftGridLine>, typed: string): Promise<CellInput | null> => {
      const host = now.current.grid.newProduct
      if (!host) return null
      if ('kinds' in host) return ask('product', typed)
      const made = await host.open(typed)
      return made ? { kind: 'pick', value: made.id, label: made.name } : null
    },
    [ask],
  )
  const makeProduct = async (product: NewProduct) => {
    const host = now.current.grid.newProduct
    if (!host || !('kinds' in host)) return
    setWin((was) => (was ? { ...was, busy: true, refusal: null } : was))
    try {
      closeWin({ kind: 'pick', value: await host.make(product), label: product.name })
    } catch (error) {
      const said = error instanceof Error && error.message ? error.message : pc('new.failed')
      setWin((was) => (was ? { ...was, busy: false, refusal: said } : was))
    }
  }

  const productOptions = useMemo(() => {
    const typeOf = (word: string | null | undefined): ProductType | null => (word && (PRODUCT_TYPES as readonly string[]).includes(word) ? (word as ProductType) : null)
    const pictureOf = new Map(styles.map((style) => [style.id, style.picture ?? null]))
    const choices: ProductChoice[] = styles.map((style) => ({ id: style.id, name: style.name, code: style.code, kind: typeOf(style.productType), kindName: style.kindName ?? null, own: style.ownLabel }))
    return productOptionsOf(choices, pc, kindWord, (choice) => <Thumbnail src={pictureOf.get(choice.id) ?? null} alt="" icon={kindIconOf(choice.kind, `${choice.kindName ?? ''} ${choice.name}`)} />)
  }, [styles, pc, kindWord])
  const deliverOptions = useMemo(
    () => [{ value: AS_ORDER, label: t('deliver.asOrder') }, ...addresses.filter((address) => address.state === 'OK').map((address) => ({ value: address.id, label: address.name?.trim() || address.line, ...(address.name?.trim() ? { note: address.line } : {}), searchText: `${address.line}·${address.line.split(',')[0]}` }))],
    [addresses, t],
  )
  // The server leaves the line's address out for a reader who may not see it: the column then is not there at all.
  const delivers = lines.length === 0 || lines.some((line) => line.shipTo !== undefined)
  const byPersonWhy = useCallback((line: DraftGridLine | null) => (line?.byPerson ? t('draft.byPerson') : null), [t])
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
        edit: { kind: 'list', options: () => productOptions, words: true, ...(makesNew ? { onNew: onNewProduct, newHint: pc('list.newHint') } : {}) },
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
        edit: { kind: 'list', options: (line) => materialOptionsOf(line, offeredMaterials, now.current.lines).map((name) => ({ value: name, label: name })), words: true },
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
        text: (line) => line?.size ?? (line?.sizing === 'MADE_TO_MEASURE' ? t('draft.toMeasure') : ''),
        editText: (line) => line?.size ?? (line?.sizing === 'MADE_TO_MEASURE' ? t('draft.mtm') : ''),
        ownWords: (line) => !!line?.size && !line.offered.includes(line.size),
        nothing: '—',
        editable: (line) => !line?.byPerson,
        heldWhy: byPersonWhy,
        edit: {
          kind: 'list',
          options: (line, cells) => (products.offered(line, cells)?.sizes ?? []).map((size) => ({ value: size, label: size })),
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
        editable: (line) => !line?.byPerson,
        heldWhy: byPersonWhy,
        edit: { kind: 'number', whole: true },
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
        hiddenAtFirst: true,
        cardAt: 9,
        text: (line) => (line?.person ? [line.person.name, line.person.number].filter(Boolean).join(' · ') : ''),
        ...people,
      },
      {
        colId: 'files',
        band: 'filesDelivery',
        label: t('col.files'),
        width: 100,
        cardAt: 20,
        cardWide: true,
        text: (line) => (line ? String(cellFilesOf(line, false).filter((file) => file.name !== null).length || '') : ''),
        renderer: ({ row, column }) => <FilesCell files={cellFilesOf(row.line, false)} mayAdd={hasFiles && !model.writeHeld && fileHeldOf(row.line) === null} label={column.label} {...(hasFiles && row.line ? { onOpen: () => setFilesFor(row.line!.id) } : {})} />,
        ...(hasFiles ? { onOpen: (row: GridRow<DraftGridLine>) => row.line && setFilesFor(row.line.id) } : {}),
      },
    ]
    if (delivers)
      out.push({
        colId: 'deliver',
        band: 'filesDelivery',
        label: t('col.deliver'),
        width: 134,
        cardAt: 10,
        text: (line) => (line?.shipTo ? shipToWords(line.shipTo) : ''),
        nothing: t('deliver.asOrder'),
        edit: { kind: 'list', options: () => deliverOptions, onNew: (_row, typed) => ask('address', typed), newLabel: t('deliver.new'), newHint: t('deliver.newHint') },
        aliases: ['delivery', 'ship to', 'address', 'consegna', 'destinazione'],
      })
    for (const column of own) {
      const valueOf = (line: DraftGridLine | null) => (line ? (line.row.own[column.id] ?? null) : null)
      out.push({
        colId: `own:${column.id}`,
        band: 'yours',
        label: column.name,
        own: true,
        width: 130,
        number: column.kind === 'NUMBER',
        text: (line) => {
          const value = valueOf(line)
          if (value === null) return ''
          if (column.kind === 'YES_NO') return value === true ? t('own.yes') : t('own.no')
          return String(value)
        },
        ...(column.kind === 'NUMBER' ? { editText: (line: DraftGridLine | null) => plainNumber(String(valueOf(line) ?? '')) } : {}),
        edit: column.kind === 'NUMBER' ? { kind: 'number' } : column.kind === 'YES_NO' ? { kind: 'list', options: () => [{ value: 'yes', label: t('own.yes') }, { value: 'no', label: t('own.no') }] } : column.kind === 'CHOICE' ? { kind: 'list', options: () => column.choices.map((choice) => ({ value: choice, label: choice })) } : { kind: 'text' },
      })
    }
    if (prices) {
      const currency = prices.currency
      const byLine = (line: DraftGridLine | null) => (line ? prices.byLine[line.lineId] : undefined)
      const checkOf = (line: DraftGridLine | null) => priceCheckOf(byLine(line)?.own ?? null, byLine(line)?.list ?? null)
      // The customer types its own price; the office reads it (its route takes none).
      const mayType = door === 'portal' && prices.edit && prices.ownPrice !== false
      out.push(
        {
          colId: 'price:brand',
          band: 'price',
          label: door === 'portal' ? t('col.yourPrice') : t('col.brandPrice'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 108,
          money: true,
          number: true,
          cardAt: 5,
          text: (line) => gridMoney(byLine(line)?.own ?? null, currency, locale),
          sub: (line) => (line && line.rowsOfLine > 1 ? t(line.person ? 'price.allPeople' : 'price.allSizes', { count: line.rowsOfLine }) : null),
          nothing: '—',
          ...(mayType ? { edit: { kind: 'number' as const }, editText: (line: DraftGridLine | null) => plainNumber(byLine(line)?.own ?? '', 2), typedNumber: (value: number) => gridMoney(value, currency, locale) } : {}),
          aliases: ['price', 'unit price', 'prezzo', 'brand price'],
        },
        {
          colId: 'price:same',
          band: 'price',
          label: t('col.same'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 134,
          money: true,
          cardJoins: 'price:brand',
          text: (line) => (line ? priceCheckWords(checkOf(line), locale, t) : ''),
          renderer: ({ row }) => <PriceCheckChip check={checkOf(row.line)} words={priceCheckWords(checkOf(row.line), locale, t)} />,
        },
        {
          colId: 'price:factory',
          band: 'price',
          label: t('col.factoryPrice'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 112,
          money: true,
          number: true,
          cardAt: 6,
          text: (line) => gridMoney(byLine(line)?.list ?? null, currency, locale),
          nothing: t(door === 'portal' ? 'price.toFollow' : 'price.toSet'),
          ...(typesFactoryPrice ? { edit: { kind: 'number' as const }, editText: (line: DraftGridLine | null) => plainNumber(byLine(line)?.list ?? '', 2), typedNumber: (value: number) => gridMoney(value, currency, locale) } : {}),
          aliases: ['factory price', 'our price', 'prezzo fabbrica', 'il nostro prezzo'],
        },
        {
          colId: 'price:total',
          band: 'price',
          label: door === 'portal' ? t('col.total') : t('col.lineTotal'),
          pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
          width: 112,
          money: true,
          number: true,
          cardAt: 7,
          text: (line) => gridMoney(lineTotalOf(byLine(line)?.list ?? null, line?.pieces ?? null), currency, locale),
          nothing: '—',
        },
      )
    }
    return out
  }, [t, pc, products, productOptions, deliverOptions, delivers, offeredMaterials, byPersonWhy, people, onNewProduct, ask, own, prices, door, locale, grid.customer, makesNew, hasFiles, fileHeldOf, model.writeHeld, typesFactoryPrice])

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
  const oneOfSizes = (line: DraftGridLine) => line.lineSize !== null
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
  const rowActions = {
    ...(actions?.onCopy
      ? {
          onCopy: ({ line }: GridRow<DraftGridLine>) => {
            if (!line) return
            // A line by person is copied with its people, by the draft's own route; a sent order has none.
            if (sent && line.byPerson) gridDoor.current?.say(t('row.copyPeople'))
            else if (oneOfSizes(line) || sent) void act([copyOfRow(line, newRowKey(), { door, price: priceOf(line) })])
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
    ...(grid.onOptions ? { more: ({ line }: GridRow<DraftGridLine>) => (line ? [{ id: 'options', label: t('row.options'), onSelect: () => now.current.grid.onOptions?.(line.lineId) }] : []) } : {}),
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
      : (othersWords ?? (({ rows, empty }: { readonly rows: number; readonly empty: number }) => t(rows === empty ? 'foot.draftEmpty' : 'foot.draft', { count: rows })))
  const removed = model.removed ?? []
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
        {...(grid.saved !== undefined ? { saved: grid.saved } : {})}
        foot={foot}
        footAside={footAside}
        onDoor={onDoor}
        ownAddLines={grid.addLinesInFoot === true}
        {...(grid.moreKeys ? { moreKeys: grid.moreKeys } : {})}
        loading={request === null && model.rows.length > 0}
      />
      {filesLine && grid.files ? (
        <FilesWindow
          title={[fc('window.title', { n: filesLine.seq }), filesLine.product?.name ?? filesLine.words, filesLine.person?.name ?? filesLine.size].filter(Boolean).join(' · ')}
          files={cellFilesOf(filesLine, !!grid.files.onRemove && !model.writeHeld && fileHeldOf(filesLine) === null)}
          uploads={grid.files.uploads.filter((upload) => upload.lineId === filesLine.lineId)}
          door={{
            ...(model.writeHeld ? {} : { onFiles: (list: File[]) => grid.files?.onAdd(filesLine.lineId, filesLine.sizing === 'MADE_TO_MEASURE', list) }),
            ...(grid.files.onRemove && !model.writeHeld && fileHeldOf(filesLine) === null
              ? {
                  onRemove: (file: CellFile) => {
                    const draftFile = filesLine.files.find((entry) => entry.id === file.id)
                    if (draftFile) grid.files?.onRemove?.(draftFile)
                  },
                }
              : {}),
          }}
          addHeld={model.writeHeld ?? fileHeldOf(filesLine) ?? grid.files.addHeld}
          filesInOrder={request ? [...(request.files?.logos ?? []), ...(request.files?.references ?? []), ...(request.files?.sheets ?? [])].length : 0}
          {...(filesLine.sizing === 'MADE_TO_MEASURE' ? { note: fc('window.sheets') } : {})}
          onClose={() => setFilesFor(null)}
        />
      ) : null}
      {productWindow ? <NewProductWindow startName={win.typed} kinds={kinds} busy={win.busy} refusal={win.refusal} onCancel={() => closeWin(null)} onAdd={(product) => void makeProduct(product)} /> : null}
      {win?.kind === 'address' ? <DeliverWindow start={win.typed} onCancel={() => closeWin(null)} onUse={(address) => closeWin({ kind: 'pick', value: TYPED_ADDRESS, label: shipToWords(address), data: address })} /> : null}
    </>
  )
}
