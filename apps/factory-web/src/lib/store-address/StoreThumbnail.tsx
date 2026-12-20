'use client'

import type { ReactElement } from 'react'
import { Thumbnail, type ThumbnailProps } from '@nexus/ui/components'
import { useStoreAddress } from './StoreImage'

/**
 * PR-14 (video OFF-08, fix 1): the design system's Thumbnail for a stored file's signed address — the ONE rule of StoreImage: an
 * address that expired before it is drawn (a grid cell drawn again, a window opened later) is never asked of the store; the
 * placeholder stands until a fresh address of the same file is read. Every Thumbnail prop passes through.
 */
export function StoreThumbnail({ src, ...props }: ThumbnailProps): ReactElement {
  const { url } = useStoreAddress(src)
  return <Thumbnail {...props} src={url ?? null} />
}
