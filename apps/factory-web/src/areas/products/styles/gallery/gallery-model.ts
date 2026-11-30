import type { GalleryLooksView } from '@nexus/factory-domain/product/images/contracts'
import { isApiError } from '../../../../lib/api/errors'

/**
 * The products list's pictures (B-W2b-236; owb-pd4 step 4.1: the list's picture column), pure: the main picture of each product on
 * screen, read in pages the route takes. owb-pd-wf1 (walk W7): the List · Gallery switch and its Gallery view are gone (the design's
 * list has none); the looks stay for the picture column.
 */

export type StyleLook = GalleryLooksView['looks'][number]

export type LooksState = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; byStyle: Record<string, StyleLook>; at: string } | { status: 'error'; problem: string }

/** The ids asked for the rows on screen, in pages the route takes (60 at most). */
export function lookPages(ids: readonly string[], size = 60): string[][] {
  const pages: string[][] = []
  for (let at = 0; at < ids.length; at += size) pages.push(ids.slice(at, at + size))
  return pages
}

/** Why the pictures could not be read (a key of `products-gallery`): the picture column says it on each cell without one. */
export function looksProblem(error: unknown): string {
  if (isApiError(error) && error.kind === 'forbidden') return 'styles.gallery.looksForbidden'
  return 'styles.gallery.looksFailed'
}
