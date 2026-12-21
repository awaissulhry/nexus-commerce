'use client'

import type { ReactElement } from 'react'
import { Thumbnail, type ThumbnailProps } from '@nexus/ui/components'
import { useStoreAddress } from './StoreImage'

/**
 * PR-14 (video OFF-08, fix 1): the design system's Thumbnail for a stored file's signed address — the ONE rule of StoreImage: an
 * address that expired before it is drawn (a grid cell drawn again, a window opened later) is never asked of the store; the
 * placeholder stands until a fresh address of the same file is read. Every Thumbnail prop passes through.
 *
 * PR-19: a thumbnail drawn while its address lived but LOADED later (lazy, below the fold, scrolled to after the minute) fails with
 * a 403: that failure asks a fresh address once, like StoreImage, and the Thumbnail draws it (a new src is tried again). The
 * caller's own `onError` is told only when that is final.
 */
export function StoreThumbnail({ src, onError, ...props }: ThumbnailProps): ReactElement {
  const { url, failed } = useStoreAddress(src)
  return (
    <Thumbnail
      {...props}
      src={url ?? null}
      onError={() => {
        if (!failed()) onError?.()
      }}
    />
  )
}
