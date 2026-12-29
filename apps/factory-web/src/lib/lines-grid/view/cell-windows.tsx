'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import { useT } from '../../i18n/provider'
import type { ShipToOption } from '../../order-draft/model'
import type { ModelStyle } from '../../order-lines/model'
import { productOptionsOf, PRODUCT_CELL_NS, PRODUCT_TYPES, type NewProduct, type NewProductKind, type ProductChoice, type ProductType } from '../../product-cell/model'
import { NewProductWindow } from '../../product-cell/view/NewProductWindow'
import { kindIconOf, useKindWord } from '../../product-cell/view/ProductCell'
import { DeliverWindow } from '../draft/DeliverWindow'
import { AS_ORDER, shipToWords, TYPED_ADDRESS } from '../draft/model'
import type { CellInput, GridListOption, GridRow } from '../model'

/**
 * Session 2 PR 4 — the lists and the small windows of a lines grid's cells, one of each for the draft's grid and the confirmed order's:
 * the product list with New…, and the Deliver-to list with New address….
 */

/** New…: the grid's small window (the factory's kinds; what it makes is the customer's own design), or a window of the host's own. */
export type NewProductDoor =
  | { readonly kinds: () => Promise<readonly NewProductKind[]>; readonly make: (product: NewProduct) => Promise<string>; /** false: no picture can go with it here, it goes to the files of the line; closed: no file can be sent at all now. */ readonly picture?: boolean | 'closed' }
  | { readonly open: (typed: string) => Promise<{ readonly id: string; readonly name: string } | null> }

export interface CellWindows {
  readonly onNewProduct: (row: GridRow<unknown>, typed: string) => Promise<CellInput | null>
  readonly onNewAddress: (row: GridRow<unknown>, typed: string) => Promise<CellInput | null>
  /** The open window (null: none). */
  readonly window: ReactElement | null
}

/** What a window made comes back to the cell it was opened from. */
export function useCellWindows(newProduct: NewProductDoor | undefined): CellWindows {
  const pc = useT(PRODUCT_CELL_NS)
  const door = useRef(newProduct)
  door.current = newProduct
  const [win, setWin] = useState<{ readonly kind: 'product' | 'address'; readonly typed: string; readonly busy: boolean; readonly refusal: string | null } | null>(null)
  const answer = useRef<((input: CellInput | null) => void) | null>(null)
  const close = useCallback((input: CellInput | null) => {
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
    const host = door.current
    if (!productWindow || kinds !== null || !host || !('kinds' in host)) return
    host
      .kinds()
      .then(setKinds)
      .catch(() => setKinds([]))
  }, [productWindow, kinds])
  const onNewProduct = useCallback(
    async (_row: GridRow<unknown>, typed: string): Promise<CellInput | null> => {
      const host = door.current
      if (!host) return null
      if ('kinds' in host) return ask('product', typed)
      const made = await host.open(typed)
      return made ? { kind: 'pick', value: made.id, label: made.name } : null
    },
    [ask],
  )
  const onNewAddress = useCallback((_row: GridRow<unknown>, typed: string) => ask('address', typed), [ask])
  const make = async (product: NewProduct) => {
    const host = door.current
    if (!host || !('kinds' in host)) return
    setWin((was) => (was ? { ...was, busy: true, refusal: null } : was))
    try {
      close({ kind: 'pick', value: await host.make(product), label: product.name })
    } catch (error) {
      const said = error instanceof Error && error.message ? error.message : pc('new.failed')
      setWin((was) => (was ? { ...was, busy: false, refusal: said } : was))
    }
  }
  const window = productWindow ? (
    <NewProductWindow startName={win.typed} kinds={kinds} busy={win.busy} refusal={win.refusal} picture={door.current && 'kinds' in door.current ? (door.current.picture ?? true) : true} onCancel={() => close(null)} onAdd={(product) => void make(product)} />
  ) : win?.kind === 'address' ? (
    <DeliverWindow start={win.typed} onCancel={() => close(null)} onUse={(address) => close({ kind: 'pick', value: TYPED_ADDRESS, label: shipToWords(address), data: address })} />
  ) : null
  return { onNewProduct, onNewAddress, window }
}

const typeOf = (word: string | null | undefined): ProductType | null => (word && (PRODUCT_TYPES as readonly string[]).includes(word) ? (word as ProductType) : null)

/** The product list of this customer: its own designs, then the factory's range, each with its picture. */
export function useProductOptions(styles: readonly ModelStyle[]): GridListOption[] {
  const pc = useT(PRODUCT_CELL_NS)
  const kindWord = useKindWord()
  return useMemo(() => {
    const pictureOf = new Map(styles.map((style) => [style.id, style.picture ?? null]))
    const choices: ProductChoice[] = styles.map((style) => ({ id: style.id, name: style.name, code: style.code, kind: typeOf(style.productType), kindName: style.kindName ?? null, own: style.ownLabel }))
    return productOptionsOf(choices, pc, kindWord, (choice) => <StoreThumbnail src={pictureOf.get(choice.id) ?? null} alt="" icon={kindIconOf(choice.kind, `${choice.kindName ?? ''} ${choice.name}`)} />)
  }, [styles, pc, kindWord])
}

/** The Deliver-to list: "As the order", then the customer's addresses that are checked. */
export const deliverOptionsOf = (addresses: readonly ShipToOption[], asOrder: string): GridListOption[] => [
  { value: AS_ORDER, label: asOrder },
  ...addresses.filter((address) => address.state === 'OK').map((address) => ({ value: address.id, label: address.name?.trim() || address.line, ...(address.name?.trim() ? { note: address.line } : {}), searchText: `${address.line}·${address.line.split(',')[0]}` })),
]
