'use client'

/**
 * The first cell of every fulfilment table (look/TABLE-RULES.md, rules 1–5): chevron or empty slot · photo · name, SKU
 * under it. The same parts for a parent, a child, a single row, a document and a log row:
 *
 *   product, log row     <RowIdentity tree={control} row={r} image={r.photo} title={…} sku={r.sku} />
 *   child                the same; `fallbackImage` = the parent's photo
 *   document             `noPhoto`, the number as `title`, "4 lines" as `sub`
 *   no row ever opens    leave `tree` out: no slot
 */
import { memo, useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { ExpandButton, ExpandSlot, IdentityCell, SkuTag } from '@/design-system/grid'
import type { ChildRowsControl } from './useChildRows'

const SLOT = () => 'slot' as const

function Expander<T>({ tree, row }: { tree: ChildRowsControl<T>; row: T }) {
  const state = useSyncExternalStore(tree.subscribe, useCallback(() => tree.stateOf(row), [tree, row]), SLOT)
  if (state === 'slot') return <ExpandSlot />
  return <ExpandButton expanded={state === 'open'} onToggle={() => tree.toggle(row)} labels={tree.labels(row)} />
}

export interface RowIdentityProps<T> {
  tree?: ChildRowsControl<T>
  row: T
  image?: string | null
  /** The parent's photo, for a child without its own. */
  fallbackImage?: string | null
  /** A document has no photo of its own: its lines' photos stand under its number. */
  noPhoto?: boolean
  /** The name, or the document's number: the page's own link. */
  title: ReactNode
  sku?: string | null
  /** After the SKU: " · 3 sizes", tags. */
  sub?: ReactNode
}

function RowIdentityBase<T>({ tree, row, image, fallbackImage, noPhoto, title, sku, sub }: RowIdentityProps<T>) {
  return (
    <IdentityCell
      leading={tree ? <Expander tree={tree} row={row} /> : undefined}
      noImage={noPhoto}
      image={image || fallbackImage || null}
      title={title}
      sub={sku || sub ? <>{sku ? <SkuTag>{sku}</SkuTag> : null}{sub}</> : undefined}
    />
  )
}

export const RowIdentity = memo(RowIdentityBase) as typeof RowIdentityBase
