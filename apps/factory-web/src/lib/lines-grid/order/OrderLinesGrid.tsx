'use client'

import { useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { gridRowWords } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { WithMessages } from '../../../record-panels/i18n'
import type { CellFile } from '../../files-cell/model'
import { FILES_CELL_NS } from '../../files-cell/model'
import { FilesCell } from '../../files-cell/view/FilesCell'
import { useLocale, useT } from '../../i18n/provider'
import type { ShipToOption } from '../../order-draft/model'
import type { ModelStyle } from '../../order-lines/model'
import type { OwnColumn, OwnValue } from '../../order-lines/schema'
import { PRODUCT_CELL_NS } from '../../product-cell/model'
import { ProductCell } from '../../product-cell/view/ProductCell'
import { plainWords } from '../choices'
import { ownColumnOf, priceColumnsOf } from '../columns'
import { isHiddenShipTo, MTM_VALUE, MTM_WORDS } from '../draft/model'
import { createRowProducts, type RowColour, type RowProductLine } from '../draft/row-product'
import type { GridLayout } from '../labels'
import { LINES_GRID_NS, type CellChange, type CellMark, type GridListOption, type GridRow, type GridRowActions, type KeepPrice, type LinesGridColumn, type WriteRows } from '../model'
import { gridMoney, priceCheckOf, stateFaceOf, type StateVerb } from '../prices'
import { deliverOptionsOf, useCellWindows, useProductOptions, type NewProductDoor } from '../view/cell-windows'
import { StateChip } from '../view/cells'
import { HiddenCell } from '../view/HiddenCell' // N22 (session 6)
import { LinesGrid, type LinesGridDoor } from '../view/LinesGrid'
import { changeOf, nowWordsOf, ownWordsOf, productFaceOfRow, toneOf, type OrderCell } from './cells'
import { isOrderLine } from './model'
import { isNewKey, isTypedOut, type TypedLine } from './typed'
import { sized } from '../../size'

/** The prices of the order's lines by line id, and by row id where a size has its own: only for a reader with the price right (the money wall: else there is no price column). */
export interface OrderGridPrices {
  readonly currency: string
  readonly byLine: Readonly<Record<string, { readonly brand: string | null; readonly factory: string | null }>>
  readonly typesBrand: boolean
  readonly typesFactory: boolean
  /** Under the factory price: where it comes from ("agreed", "this order only"). */
  readonly source?: (row: TypedLine) => string | null
  /** The tick beside a typed factory price ("Keep as the agreed price for Seed Racing"); null: this row has none. */
  readonly keepOf?: (row: TypedLine) => KeepPrice | null
}

/** What a new line's product is made in: the first names of its Material list. `only`: the one it takes when none is typed; null: none. */
export interface RowMaterials {
  readonly options: readonly { readonly id: string; readonly name: string; /** A second word where two have one name. */ readonly code?: string }[]
  readonly only: string | null
}

/** A door's Lines tab of a confirmed order, as the grid needs it. */
export interface OrderGridHost {
  readonly door: 'office' | 'portal'
  /** Opens the picture of a line of the order large (`from` gets the focus back); null: this one has none to open. */
  readonly pictureOf?: (row: TypedLine) => ((from: HTMLElement | null) => void) | null
  /** The office's door: the customer's name; the portal: null. */
  readonly customer: string | null
  /** The order's lines and the new lines asked, with what is typed on them (`rowsWithTyped`). */
  readonly rows: readonly TypedLine[]
  readonly own: readonly OwnColumn[]
  readonly ownValueOf: (row: TypedLine, columnId: string) => OwnValue['value']
  readonly prices: OrderGridPrices | null
  /** The products of this customer's list (the brand wall: its own designs and everybody's range). */
  readonly styles: readonly ModelStyle[]
  readonly materials: readonly string[]
  readonly addresses: readonly ShipToOption[]
  /** What a new line's product is made in; null: not known (its own words only). A line of the order has its material in words. */
  readonly materialsOf?: (row: TypedLine) => RowMaterials | null
  /** What a line may become: its product's colours and sizes; null: not known (its own words only). */
  readonly offerOf: (row: TypedLine) => { readonly colours: readonly RowColour[]; readonly sizes: readonly string[] } | null
  readonly readColours?: (styleId: string) => Promise<readonly RowColour[]>
  readonly newProduct?: NewProductDoor
  /** A line of the order may say "made to measure" for its size: its product is made so. Absent: it may not. */
  readonly mayMeasure?: (row: TypedLine) => boolean
  /** Why this cell of this row takes no change now, in words with the way on; null: it does. */
  readonly heldOf: (row: TypedLine, cell: string) => string | null
  /** Absent: this reader only reads the lines. */
  readonly onWrite?: WriteRows
  /** What the server said of a cell when it was asked or saved, in words on it. */
  readonly marks?: readonly CellMark[]
  /** Why nothing may be typed now (offline, a preview), else null. */
  readonly heldWhy: string | null
  /** New lines may be typed under the rows. */
  readonly newRows: boolean
  readonly files: {
    /** A row's files; null: only how many there are. */
    readonly of: (row: TypedLine) => readonly CellFile[] | null
    readonly mayAdd: (row: TypedLine) => boolean
    readonly onOpen: (row: TypedLine) => void
  }
  /** Who refused it, and why; what its new line still needs. */
  readonly hintOf: (row: TypedLine) => string | null
  /** What there is to know of a cell before it is typed in (pieces are cut or sent already; a rule that asks for a reason). */
  readonly cellHintOf?: (row: TypedLine, cell: string) => string | null
  /** A second, quiet line under a cell's words ("3 to make" under the pieces of a line closed with fewer); null: none. */
  readonly cellSubOf?: (row: TypedLine, cell: 'pieces' | 'note') => string | null
  /** Confirm… / Answer… / See… / Ask again, beside the state of a row. */
  readonly onVerb?: (row: TypedLine, verb: StateVerb) => void
  readonly actions: GridRowActions<TypedLine>
  /** "Put it back", for rows typed to 0 pieces here; absent: nothing is taken out here. */
  readonly onPutBack?: (rows: readonly TypedLine[]) => void
  readonly layout: GridLayout
  readonly onLayout?: (next: GridLayout) => void
  readonly onAddColumn?: () => void
  readonly count: string | null
  readonly barAside?: ReactNode
  /** The host's own acts of the bar, before Columns. */
  readonly barActs?: ReactNode
  readonly foot: ReactNode
  readonly footAside?: ReactNode
  readonly onDoor?: (door: LinesGridDoor | null) => void
  readonly loading?: boolean
}

const idOf = (row: TypedLine): string => row.id

/**
 * Session 2 PR 4 (O1, N10; design 3 portal, 4 office) — a CONFIRMED order's lines on THE grid, both doors: Status first, then the draft's
 * own columns, so the sheet reads the same before and after Confirm. What the customer asks stands in its cell, amber; what the office typed,
 * blue, with "was …"; the new lines asked are amber rows; a refused one stays, struck. The host keeps what is typed and sends it ("Review and
 * ask…", "Review and save…"): the grid writes nothing itself.
 */
export function OrderLinesGrid(host: OrderGridHost): ReactElement {
  return (
    <WithMessages namespaces={[LINES_GRID_NS, PRODUCT_CELL_NS, 'products', FILES_CELL_NS]}>
      <Grid {...host} />
    </WithMessages>
  )
}

function Grid(host: OrderGridHost): ReactElement {
  const t = useT(LINES_GRID_NS)
  const pc = useT(PRODUCT_CELL_NS)
  const locale = useLocale()
  const { door, rows, styles, prices, own, materials, addresses } = host
  const now = useRef(host)
  now.current = host
  const [products] = useState(() => createRowProducts({ styles: () => now.current.styles, read: () => now.current.readColours }))
  const asProduct = (row: TypedLine | null): RowProductLine | null => (row ? productLineOf(row, now.current.offerOf(row), now.current.styles) : null)
  const windows = useCellWindows(host.newProduct)
  const { onNewProduct, onNewAddress } = windows
  const productOptions = useProductOptions(styles)
  const deliverOptions = useMemo(() => deliverOptionsOf(addresses, t('deliver.asOrder')), [addresses, t])
  const makesNew = !!host.newProduct
  // The host's own window asks a size list too.
  const newAsks = host.newProduct && 'open' in host.newProduct ? 'list.newHintSizes' : 'list.newHint'
  // A reader who may not see where a line goes is told of none: the column is not there at all.
  const delivers = rows.length === 0 || rows.some((row) => row.shipTo !== undefined)
  const byPerson = rows.some((row) => row.person !== null)

  const columns = useMemo<LinesGridColumn<TypedLine>[]>(() => {
    const cell = (id: OrderCell) => ({
      colId: id,
      text: (row: TypedLine | null) => (row ? ownWordsOf(row, id, t) : ''),
      editText: (row: TypedLine | null) => (row ? nowWordsOf(row, id, door, t) : ''),
      change: (row: TypedLine) => changeOf(row, id, door, t),
      editable: (row: TypedLine | null) => row === null || now.current.heldOf(row, id) === null,
      heldWhy: (row: TypedLine | null) => (row ? now.current.heldOf(row, id) : null),
      ...(host.cellHintOf ? { hint: (row: TypedLine) => now.current.cellHintOf?.(row, id) ?? null } : {}),
      ...(id === 'pieces' || id === 'note' ? { sub: (row: TypedLine | null) => (row ? (now.current.cellSubOf?.(row, id) ?? null) : null) } : {}),
    })
    const out: LinesGridColumn<TypedLine>[] = [
      {
        colId: 'status',
        band: 'state',
        label: t('col.status'),
        pinned: 'left',
        width: door === 'office' ? 172 : 148,
        text: (row) => (row ? t(`state.${row.state}`) : ''),
        renderer: ({ row: { line } }) => {
          if (!line) return null
          const verb = stateFaceOf(line.state, door).verb
          return <StateChip state={line.state} door={door} words={t(`state.${line.state}`)} {...(verb && now.current.onVerb ? { onVerb: () => now.current.onVerb?.(line, verb), verbWords: t(`state.verb.${verb}`) } : {})} />
        },
        hint: (row) => now.current.hintOf(row),
      },
      {
        ...cell('product'),
        band: 'what',
        label: t('col.product'),
        pinned: 'left',
        width: 250,
        alwaysShown: true,
        renderer: ({ row }) => <ProductCell face={productFaceOfRow(row.line)} owner={host.customer} onPicture={(row.line && now.current.pictureOf?.(row.line)) || undefined} />,
        // F2 / Enter, as its other windows: the product of a line of the order is not typed over.
        onOpen: ({ line }) => line && now.current.pictureOf?.(line)?.(null),
        // A line of the order keeps its product: another one is a new line.
        editable: (row) => row === null || (!isOrderLine(row) && now.current.heldOf(row, 'product') === null),
        heldWhy: (row) => (row === null ? null : isOrderLine(row) ? gridRowWords('KIND_CHANGE')[locale] : now.current.heldOf(row, 'product')),
        edit: { kind: 'list', options: () => productOptions, words: true, ...(makesNew ? { onNew: onNewProduct, newHint: pc(newAsks) } : {}) },
        aliases: ['model', 'style', 'article', 'item', 'modello', 'articolo', 'prodotto'],
      },
      {
        ...cell('material'),
        band: 'what',
        label: t('col.material'),
        width: 130,
        cardAt: 3,
        // A product made in one leather: that one goes with the line, so it is said.
        nothing: (row) => (isOrderLine(row) ? null : now.current.materialsOf?.(row)?.only) ?? '—',
        edit: { kind: 'list', options: (row) => materialChoicesOf(row && !isOrderLine(row) ? (now.current.materialsOf?.(row) ?? null) : null, wordsOfMaterial(materials, now.current.rows), t), words: true },
        aliases: ['leather', 'fabric', 'materiale', 'pelle', 'tessuto'],
      },
      {
        ...cell('colour'),
        band: 'what',
        label: t('col.colour'),
        width: 108,
        cardAt: 4,
        ownWords: (row) => !!row && !row.colour && !!row.colourText,
        nothing: '—',
        edit: { kind: 'list', options: (row, cells) => products.colours(asProduct(row), cells).map((colour) => ({ value: colour.id, label: colour.name })), ready: (row, cells) => products.ready(asProduct(row), cells), words: true },
        aliases: ['color', 'colore'],
      },
      {
        ...cell('size'),
        band: 'howMany',
        label: t('col.size'),
        width: 124,
        cardAt: 1,
        sub: (row) => (row?.sizeText && row.size ? `“${row.sizeText}”` : null),
        ownWords: (row) => !!row?.size && !isOrderLine(row) && !(asProduct(row)?.offered ?? []).includes(row.size),
        nothing: '—',
        edit: {
          kind: 'list',
          options: (row, cells) => (products.offered(asProduct(row), cells)?.sizes ?? []).map((size) => ({ value: size, label: sized(size) })),
          words: true,
          chips: {
            title: (row, cells) => {
              const product = products.offered(asProduct(row), cells)
              return product ? t('size.title', { product: product.name }) : t('size.titleNone')
            },
            more: (row) => (row && isOrderLine(row) && !now.current.mayMeasure?.(row) ? [] : [{ value: MTM_VALUE, label: t('draft.mtm'), sub: t('size.mtmHint'), searchText: MTM_WORDS }]),
            ownWords: t('size.own'),
            ownWordsHint: t('size.ownHint'),
            foot: t('size.foot'),
          },
        },
        aliases: ['sizes', 'taglia', 'taglie'],
      },
      { ...cell('pieces'), band: 'howMany', label: t('col.pieces'), width: 78, number: true, cardAt: 2, edit: { kind: 'number', whole: true }, aliases: ['qty', 'quantity', 'pcs', 'pezzi', 'quantità', 'q.tà'] },
      { ...cell('note'), band: 'howMany', label: t('col.note'), width: 120, cardAt: 8, edit: { kind: 'text' }, aliases: ['notes', 'remark', 'nota', 'note riga'] },
      { colId: 'person', band: 'howMany', label: t('col.person'), width: 130, hiddenAtFirst: !byPerson, cardAt: 9, text: (row) => row?.person ?? '' },
      {
        colId: 'files',
        band: 'filesDelivery',
        label: t('col.files'),
        width: 100,
        cardAt: 20,
        cardWide: true,
        text: (row) => (row ? String((now.current.files.of(row)?.length ?? row.filesCount) || '') : ''),
        renderer: ({ row: { line }, column }) => {
          if (!line) return null
          const files = now.current.files.of(line)
          const mayAdd = now.current.files.mayAdd(line)
          return <FilesCell files={files ?? []} {...(files === null ? { total: line.filesCount } : {})} mayAdd={mayAdd} label={column.label} {...(mayAdd || line.filesCount > 0 || (files?.length ?? 0) > 0 ? { onOpen: () => now.current.files.onOpen(line) } : {})} />
        },
        onOpen: (row) => row.line && now.current.files.onOpen(row.line),
      },
    ]
    if (delivers) {
      // N22 (session 6): a line's own address the brand does not share with this reader — a lock and "Hidden by …", never edited there.
      const deliver = cell('deliver')
      const hidden = (row: TypedLine | null): row is TypedLine => !!row && isHiddenShipTo(row.shipTo)
      const hiddenWords = door === 'portal' ? t('deliver.hiddenByAdmin') : t('deliver.hiddenByCustomer')
      out.push({
        ...deliver,
        editable: (row) => !hidden(row) && deliver.editable(row),
        heldWhy: (row) => (hidden(row) ? hiddenWords : deliver.heldWhy(row)),
        renderer: ({ row: { line } }) => (hidden(line) ? <HiddenCell words={hiddenWords} /> : undefined),
        band: 'filesDelivery',
        label: t('col.deliver'),
        width: 134,
        cardAt: 10,
        edit: { kind: 'list', options: () => deliverOptions, onNew: onNewAddress, newLabel: t('deliver.new'), newHint: t('deliver.newHint') },
        aliases: ['delivery', 'ship to', 'address', 'consegna', 'destinazione'],
      })
    }
    for (const column of own) {
      const id = `own:${column.id}`
      out.push({
        ...ownColumnOf<TypedLine>(column, t, locale, (row) => (row ? now.current.ownValueOf(row, column.id) : null)),
        editable: (row) => row === null || now.current.heldOf(row, id) === null,
        heldWhy: (row) => (row ? now.current.heldOf(row, id) : null),
      })
    }
    if (prices) {
      const of = (row: TypedLine) => (row.lineId ? (prices.byLine[row.id] ?? prices.byLine[row.lineId]) : undefined)
      const factoryTyped = (row: TypedLine) => row.typed['price:factory']
      // What is typed counts at once (design 4: the difference and the line's total follow the price typed); the line's own stands under it.
      const factory = (row: TypedLine): string | null => {
        const typed = factoryTyped(row)
        if (typed === undefined) return of(row)?.factory ?? null
        return typed.kind === 'number' && typed.value !== null && Number.isFinite(typed.value) ? String(typed.value) : null
      }
      const pieces = (row: TypedLine): number | null => (row.typed.pieces?.kind === 'number' ? row.typed.pieces.value : row.pieces)
      // The office prices a line of the order, and a line it adds itself; what the customer asks has no price before its Confirm.
      const priced = (row: TypedLine) => isOrderLine(row) || (door === 'office' && isNewKey(row.id))
      const held = (id: string, takes: (row: TypedLine) => boolean) => ({
        may: (row: TypedLine | null) => row !== null && takes(row) && now.current.heldOf(row, id) === null,
        why: (row: TypedLine | null) => (row === null ? null : takes(row) ? now.current.heldOf(row, id) : t('price.afterConfirm')),
      })
      out.push(
        ...priceColumnsOf<TypedLine>({
          door,
          currency: prices.currency,
          locale,
          t,
          brand: (row) => of(row)?.brand ?? null,
          factory,
          pieces,
          check: (row) => (row.lineId ? priceCheckOf(of(row)?.brand ?? null, factory(row)) : null),
          brandSub: (row) => (row.rowsOfLine > 1 && of(row)?.brand ? t('price.allSizes', { count: row.rowsOfLine }) : null),
          ...(prices.source ? { factorySub: prices.source } : {}),
          // A line added here without a price takes the agreed one, else the price list's: it is not "to set".
          factoryNothing: (row) => (priced(row) ? t(isNewKey(row.id) ? 'price.fromList' : door === 'portal' ? 'price.toFollow' : 'price.toSet') : row.state === 'REFUSED' ? '—' : t('price.atConfirm')),
          ...(host.cellHintOf ? { factoryHint: (row: TypedLine) => now.current.cellHintOf?.(row, 'price:factory') ?? null } : {}),
          typesBrand: prices.typesBrand,
          typesFactory: prices.typesFactory,
          brandOf: held('price:brand', isOrderLine),
          factoryOf: held('price:factory', priced),
          ...(prices.keepOf ? { factoryKeep: (row: TypedLine | null) => (row ? (now.current.prices?.keepOf?.(row) ?? null) : null) } : {}),
          factoryChange: (row): CellChange | null => {
            const typed = factoryTyped(row)
            if (typed && isNewKey(row.id)) return null
            return typed ? { tone: 'mine', before: gridMoney(of(row)?.factory ?? null, prices.currency, locale), after: typed.kind === 'number' && typed.value !== null ? gridMoney(typed.value, prices.currency, locale) : t('price.toSet') } : null
          },
        }),
      )
    }
    return out
    // What a cell reads of the host it reads when it is asked (`now`): the columns are made again only when what they are changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, pc, locale, door, products, productOptions, deliverOptions, delivers, byPerson, materials, own, prices, onNewProduct, onNewAddress, makesNew, newAsks, host.customer, !!host.cellHintOf, !!host.pictureOf])

  const { onPutBack } = host
  const inRows = (picked: readonly GridRow<TypedLine>[]) => picked.flatMap((row) => (row.line ? [row.line] : []))
  const actions: GridRowActions<TypedLine> = {
    ...host.actions,
    ...(onPutBack ? { out: { is: ({ line }: GridRow<TypedLine>) => line !== null && isTypedOut(line), putBack: (picked: readonly GridRow<TypedLine>[]) => onPutBack(inRows(picked)) } } : {}),
  }

  return (
    <>
      <LinesGrid<TypedLine>
        name={t('name')}
        title={t('name')}
        count={host.count}
        barAside={host.barAside}
        barActs={host.barActs}
        lines={rows}
        idOf={idOf}
        columns={columns}
        prices={prices !== null}
        {...(host.onWrite ? { onWrite: host.onWrite } : {})}
        heldWhy={host.heldWhy}
        actions={actions}
        rowTone={toneOf}
        {...(host.marks ? { marks: host.marks } : {})}
        layout={host.layout}
        {...(host.onLayout ? { onLayout: host.onLayout } : {})}
        {...(host.onAddColumn ? { onAddColumn: host.onAddColumn } : {})}
        emptyRows={host.newRows}
        saved={null}
        foot={host.foot}
        footAside={host.footAside}
        {...(host.onDoor ? { onDoor: host.onDoor } : {})}
        loading={host.loading === true}
      />
      {windows.window}
    </>
  )
}

/** A row's product as its lists read it: what the host knows of it (a product picked in a new row too), else the page's list. */
export const productLineOf = (row: Pick<TypedLine, 'product'>, offer: ReturnType<OrderGridHost['offerOf']>, styles: readonly ModelStyle[]): RowProductLine => ({
  product: row.product,
  colours: offer?.colours ?? [],
  offered: offer?.sizes ?? styles.find((style) => style.id === row.product?.id)?.sizes ?? [],
})

/** The Material list: what the row's product is made in (its id goes with the pick), then the names in use on this order. */
export function materialChoicesOf(product: RowMaterials | null, names: readonly string[], t: (key: string) => string): GridListOption[] {
  if (!product || product.options.length === 0) return names.map((name) => ({ value: name, label: name }))
  const own = product.options
  const named = (name: string) => own.filter((entry) => plainWords(entry.name) === plainWords(name))
  return [
    ...own.map(({ id, name, code }) => ({ value: id, label: name, group: t('material.ofProduct'), ...(code && named(name).length > 1 ? { sub: code } : {}) })),
    ...names.filter((name) => named(name).length === 0).map((name) => ({ value: name, label: name, group: t('material.onOrder') })),
  ]
}

/** The materials a row may name: the customer's, then the ones this order's rows name. */
function wordsOfMaterial(offered: readonly string[], rows: readonly TypedLine[]): string[] {
  const out: string[] = []
  for (const word of [...offered, ...rows.flatMap((row) => (row.material ? [row.material] : []))]) {
    const name = word.trim()
    if (name !== '' && !out.some((entry) => entry.toLowerCase() === name.toLowerCase())) out.push(name)
  }
  return out
}

