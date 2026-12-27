'use client'

/**
 * The product cell: arrow · picture · name over SKU, type and the number of variations.
 *
 * - The picture grows under the pointer (DS Thumbnail) and a press opens all photos.
 * - A variation says its own words first ("Nero · M"): the names of one family's variations start the same, and cut at the
 *   column's edge they were the same letters three times over.
 * - The SKU is always whole; a type that does not fit leaves a small "…" that tells it. (The DS sub-line shrinks the SKU first,
 *   which cut it to "RV-…" while half the cell was empty.)
 * - "Open in a new tab" and the arrow keep their place: they appear, nothing moves.
 */
import { memo } from 'react'
import { ExternalLink } from 'lucide-react'
import type { ProductRow } from '../../_types'
import NextLink from 'next/link'
import { Button, Tag } from '@/design-system/primitives'
import { Thumbnail } from '@/design-system/components'
import { ExpandButton, ExpandSlot } from '@/design-system/grid'
import { sourceWords } from '../SourceCell'
import { useProductCellActions } from './cellActions'
import styles from './cells.module.css'
import { typeName } from '@/lib/type-name'

export interface ProductIdentityProps {
  row: ProductRow
  isChild?: boolean
  hasChildren?: boolean
  isExpanded?: boolean
  onExpand?: () => void
  /** The studio, the studio on the size the search found, and the family's own page. */
  hrefs: { edit: string; found: string | null; family: string }
  /** No arrow and no room for one (a page of one family, a phone card). */
  flat?: boolean
}

export const ProductIdentity = memo(function ProductIdentity({ row, isChild, hasChildren, isExpanded, onExpand, hrefs, flat }: ProductIdentityProps) {
  const { openPhotos, prepareFamily } = useProductCellActions()
  const n = row.childCount ?? 0
  // A product made a moment ago may have no name yet: a line without a word could not be read or pressed.
  const title = (isChild && row.variant ? row.variant : row.name).trim() || 'No name yet'
  const photos = row.photoCount
  const sharing = sourceWords(row.sharing)
  const kind = !isChild && row.productType ? typeName(row.productType) : null, business = sharing.following ?? sharing.shared ?? null
  const prepare = hasChildren && !isExpanded ? () => prepareFamily(row.id) : undefined
  return (
    <div className={styles.identity}>
      {hasChildren ? (
        // Reading the family when the pointer or the focus rests on the arrow makes the opening instant.
        <span className={styles.arrow} onPointerEnter={prepare} onFocus={prepare}>
          <ExpandButton expanded={!!isExpanded} onToggle={() => onExpand?.()} labels={[`Show the variations of ${row.sku}`, `Hide the variations of ${row.sku}`]} />
        </span>
      ) : flat ? null : <ExpandSlot />}
      <Thumbnail src={row.imageUrl} photoCount={photos} alt="" onClick={() => openPhotos(row)}
        title={photos > 1 ? `Open the ${photos} photos of ${row.sku}` : photos === 1 ? `Open the photo of ${row.sku}` : `${row.sku} has no photos. Open to add some`} />
      <div className={styles.words}>
        <div className={styles.titleRow}>
          <NextLink href={hrefs.edit} className={styles.title} title={row.name} onClick={(e) => e.stopPropagation()}>{title}</NextLink>
          <Button asChild variant="quiet" size="xs" className={`icon ${styles.newTab}`}>
            <a href={hrefs.edit} target="_blank" rel="noreferrer" aria-label={`Open ${row.sku} in a new tab`} title="Open in a new tab" onClick={(e) => e.stopPropagation()}>
              <ExternalLink size={12} aria-hidden />
            </a>
          </Button>
        </div>
        <div className={styles.sub} title={[kind, business].filter(Boolean).join(' · ') || undefined}>
          <span className={styles.sku}>{row.sku}</span>
          {!isChild && n > 0 && (
            <a className={styles.link} href={hrefs.family} target="_blank" rel="noopener noreferrer" title="Open this family as its own page (new tab)" aria-label={`${n} ${n === 1 ? 'variation' : 'variations'} of ${row.sku}: open the family in a new tab`} onClick={(e) => e.stopPropagation()}>
              <span>{n}<span className={styles.long}> {n === 1 ? 'variation' : 'variations'}</span><span className={styles.short}> var.</span></span> <ExternalLink size={10} aria-hidden />
            </a>
          )}
          {row.foundSize && hrefs.found && (
            <NextLink className={styles.found} href={hrefs.found} title={`Your search found ${row.foundSize.sku}${row.foundSize.more ? ` and ${row.foundSize.more} more variations` : ''}`} onClick={(e) => e.stopPropagation()}>
              Found {row.foundSize.sku}{row.foundSize.more > 0 ? ` +${row.foundSize.more}` : ''}
            </NextLink>
          )}
          {isChild && row.variant && <span className={styles.gives} title={row.name}>{row.name}</span>}
          {(kind || business) && (
            <span className={styles.chips}>
              <span className={styles.more} title={[kind, business].filter(Boolean).join(' · ')} aria-hidden />
              <span className={styles.kinds}>{kind && <><span className={styles.kindTag}><Tag>{kind}</Tag></span><span className={styles.kindWord}>{kind}</span></>}{business && <Tag tone="info">{business}</Tag>}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  )
})
