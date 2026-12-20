'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { useCallback, type ReactElement, type ReactNode } from 'react'
import { Hand, Package, PersonStanding, Shirt, Tag as TagIcon, type LucideIcon } from 'lucide-react'
import { Tag } from '@nexus/ui/primitives'

import { useT } from '../../i18n/provider'
import { faceWords, kindKeyOf, productsSummaryOf, PRODUCT_CELL_NS, type ProductFace, type ProductType } from '../model'
import '../product-cell.css'

/** The kind's sign when there is no picture (the design's icons: a suit, a shirt, gloves; Other a parcel). */
const KIND_ICON: Readonly<Record<ProductType, LucideIcon>> = Object.freeze({ SUIT: PersonStanding, JACKET: Shirt, VEST: Shirt, TROUSERS: PersonStanding, GLOVES: Hand, OTHER: Package })
/** A tag or a label (a kind the factory names itself) has its own sign. */
const TAG_WORD = /\b(tag|tags|label|labels|etichett\w*|cartellin\w*)\b/i
export const kindIconOf = (type: ProductType | null, name?: string | null): LucideIcon => (name && TAG_WORD.test(name) && (type === null || type === 'OTHER') ? TagIcon : type ? KIND_ICON[type] : Package)

/** The kind's word in the reader's language (the `products` catalogue's `productType.*`). */
export function useKindWord(): (type: ProductType) => string {
  const products = useT('products')
  return useCallback(
    (type) => {
      const key = kindKeyOf(type)
      return key ? products(key) : type
    },
    [products],
  )
}

/**
 * Session 2 PR 2 (N13; design 1, 2 and 5 "Orders sheet — the product cell") — ONE product cell for the lines grid and the orders
 * sheet: the picture (or the kind's sign), the name, and under it whose it is and its kind ("Your design · Race suit"); a line in
 * the customer's own words wears "Other" before them ("Other  Cardboard tags" over "Your words"). Needs the `product-cell` and
 * `products` catalogues (the host's WithMessages). The picture comes from the host's walled read (a small preview address).
 */
export function ProductCell({ face, compact, detail, whose = true, owner = null, onPicture }: { /** Opens the picture large (the picture is a button then; it gets the focus back). */ readonly onPicture?: ((from: HTMLElement) => void) | undefined; readonly face: ProductFace; readonly compact?: boolean; readonly detail?: ReactNode; readonly whose?: boolean; readonly owner?: string | null }): ReactElement | null {
  const t = useT(PRODUCT_CELL_NS)
  const kindWord = useKindWord()
  if (face.kind === 'none') return null
  const words = faceWords(whose || face.kind === 'other' ? face : { ...face, own: null }, t, kindWord, owner)
  const type = face.type
  const picture = <StoreThumbnail src={face.picture} alt="" icon={kindIconOf(type, face.kind === 'product' ? `${face.kindName ?? ''} ${face.name}` : null)} />
  return (
    <span className={`fw-prc${compact ? ' is-compact' : ''}`}>
      {onPicture ? (
        <button type="button" className="fw-prc-open" tabIndex={-1} aria-label={t('openPicture', { name: words.name })} title={t('openPicture', { name: words.name })} onClick={(event) => onPicture(event.currentTarget)}>
          {picture}
        </button>
      ) : (
        picture
      )}
      <span className="fw-prc-words">
        <span className="fw-prc-name">
          {face.kind === 'other' ? <Tag tone="neutral">{t('other')}</Tag> : null}
          <span className="fw-prc-text" title={words.name}>
            {words.name}
          </span>
        </span>
        {!compact && (words.sub || detail) ? (
          <small className="fw-prc-sub">
            {words.sub}
            {words.sub && detail ? ' · ' : null}
            {detail}
          </small>
        ) : null}
      </span>
    </span>
  )
}

/** The orders sheet's order row (N13): a picture per product (at most three, one in a narrow column) and "Race suit No. 27 +2 more" (the name gives way, never the count); no product named: null. */
export function ProductsSummaryCell({ pictures, names }: { readonly pictures: readonly { readonly url: string | null; readonly type: ProductType | null }[]; readonly names: readonly string[] }): ReactElement | null {
  const t = useT(PRODUCT_CELL_NS)
  const words = productsSummaryOf(names, t)
  if (words === null) return null
  return (
    <span className="fw-prc is-summary">
      <span className="fw-prc-pics">
        {pictures.slice(0, 3).map((picture, index) => (
          <StoreThumbnail key={index} src={picture.url} alt="" icon={kindIconOf(picture.type)} />
        ))}
      </span>
      <span className="fw-prc-name" title={[words.first, words.more].filter(Boolean).join(' ')}>
        <span className="fw-prc-text">{words.first}</span>
        {words.more ? <small className="fw-prc-more">{words.more}</small> : null}
      </span>
    </span>
  )
}
