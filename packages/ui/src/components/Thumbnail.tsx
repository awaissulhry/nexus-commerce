'use client'

/**
 * Thumbnail — a product image in a cell, sized by the grid's density.
 *
 * Lifted into the design system from `app/_shared/grid-lens/Thumbnail.tsx` (GDS Phase 2): the DS
 * grid imported the Tailwind kit it retires for exactly this one component. Same behaviour, DS
 * classes and tokens:
 *
 *   1. Density-aware sizing — reads `useGridDensity()` (compact 32 / cozy 40 / spacious 56, from
 *      `tokens/grid.ts`), so a modal grid's thumbs follow the page's density with nothing passed.
 *   2. onError fallback — a broken CDN URL swaps to the placeholder instead of an empty box, and the
 *      caller's `onError` is told (a signed address that expired: the caller passes a fresh one). The
 *      failure belongs to that src: a new src (a fresh address, a grid row drawn for another record)
 *      is tried again.
 *   3. Hover preview at 320px after a 400ms dwell, portal-rendered so a virtualised row cannot
 *      clip it; sits above the thumb, flips below near the viewport top.
 *   4. CDN-sized requests. A Cloudinary URL gets a `w_,h_,c_fill` transform; an Amazon URL gets the
 *      size in its FILENAME (`<id>._SL112_.jpg`) — a bare Amazon URL serves the 2560×2560 master,
 *      measured at 2112ms to paint a 56px box vs 264ms sized. eBay/Shopify pass through.
 *
 * The two CDN transforms it used to own now live in `lib/cdn-image.ts` — the studio's master
 * gallery needed the same rule at a size this component does not offer, and a second copy of
 * "how to ask a CDN for a smaller picture" is a fork by construction. Behaviour is unchanged.
 *
 * Not carried over: the drag-to-upload overlay. It has no consumer on a DS grid; the grid-lens
 * copy keeps it for the workspaces that still use that kit.
 */
import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { Image as ImageIcon, type LucideIcon } from 'lucide-react'

import { cdnFit, cdnSquare } from '../lib/cdn-image'
import { useGridDensity } from '../lib/density'
import { gridDensity } from '../tokens/grid'

export interface ThumbnailProps {
  src: string | null
  /** Total gallery image count; the hover preview says "1 of N" when > 1. */
  photoCount?: number
  alt?: string
  /** Hovering opens a 320px preview after a 400ms dwell. Default true. */
  hoverPreview?: boolean
  /** When set the thumb is a button; otherwise a plain box. */
  onClick?: () => void
  /** Overrides the button's title / aria-label. */
  title?: string
  /**
   * `grid` (default): the grid density's size (32 / 40 / 56). `lg`: 48 px whatever the density — a phone card's order
   * line (Outbound v2, KIT §T).
   */
  size?: ThumbnailSize
  /**
   * The placeholder's icon when there is no picture (no `src`, or it failed to load); default the image icon. A thing
   * that is not a product draws its own (a parcel: `Package`, board O35OrderDetail). With `alt=""` the box is
   * decorative (hidden from a screen reader) instead of "No image".
   */
  icon?: LucideIcon
  /**
   * Told when the picture fails to load (the box has swapped to the placeholder). A caller whose `src` can expire (a
   * signed file address) passes a fresh one: a new `src` is always tried again.
   */
  onError?: () => void
}

export type ThumbnailSize = 'grid' | 'lg'

/** The empty-placeholder icon per density — scaled with the box it sits in. */
const ICON_PX = { compact: 12, cozy: 14, spacious: 18 } as const

/** The large thumb's box (px) and its placeholder icon. */
export const THUMBNAIL_LG_PX = 48
const LG_ICON_PX = 18

/** The box (px) and the placeholder icon (px) for a size at a density. Pure: the tests read it. */
export function thumbnailBox(size: ThumbnailSize, density: keyof typeof ICON_PX): { px: number; iconPx: number } {
  if (size === 'lg') return { px: THUMBNAIL_LG_PX, iconPx: LG_ICON_PX }
  return { px: gridDensity[density].thumb, iconPx: ICON_PX[density] }
}

const HOVER_DELAY_MS = 400
const PREVIEW_SIZE_PX = 320


const sizedFor = (url: string, px: number): string => cdnSquare(url, px)

const previewFor = (url: string): string => cdnFit(url, PREVIEW_SIZE_PX)

/** How the empty box is named: decorative (`hidden`) for an own icon with no alt, else an image named by alt or "No image". */
export function emptyThumbLabel(alt: string, ownIcon: boolean): { hidden: true } | { hidden: false; label: string } {
  if (ownIcon && !alt) return { hidden: true }
  return { hidden: false, label: alt || 'No image' }
}

function ThumbnailImpl({ src, photoCount = 0, alt = '', hoverPreview = true, onClick, title, size = 'grid', icon, onError }: ThumbnailProps) {
  const density = useGridDensity()
  const { px, iconPx } = thumbnailBox(size, density)
  // The address that failed, not a flag: a new src is tried again (it used to stay the placeholder for good).
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewPos, setPreviewPos] = useState<{ top: number; left: number } | null>(null)
  const hostRef = useRef<HTMLElement | null>(null)
  const dwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Twice the box for a crisp thumb on a 2× display; the preview is its own size.
  const thumbSrc = src ? sizedFor(src, px * 2) : null
  const previewSrc = src ? previewFor(src) : null
  const showImage = !!thumbSrc && failedSrc !== thumbSrc

  const clearDwell = useCallback(() => {
    if (dwellTimerRef.current) {
      clearTimeout(dwellTimerRef.current)
      dwellTimerRef.current = null
    }
  }, [])
  const openPreview = useCallback(() => {
    if (!hoverPreview || !showImage) return
    const el = hostRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const wantsAbove = rect.top > PREVIEW_SIZE_PX + 16
    const top = wantsAbove ? rect.top - PREVIEW_SIZE_PX - 12 : rect.bottom + 8
    const maxLeft = window.innerWidth - PREVIEW_SIZE_PX - 8
    const left = Math.min(Math.max(rect.left, 8), Math.max(8, maxLeft))
    setPreviewPos({ top, left })
    setPreviewOpen(true)
  }, [hoverPreview, showImage])
  const handleMouseEnter = useCallback(() => {
    if (!hoverPreview || !showImage) return
    clearDwell()
    dwellTimerRef.current = setTimeout(openPreview, HOVER_DELAY_MS)
  }, [hoverPreview, showImage, openPreview, clearDwell])
  const handleMouseLeave = useCallback(() => {
    clearDwell()
    setPreviewOpen(false)
  }, [clearDwell])
  useEffect(() => {
    if (!previewOpen) return
    const onScroll = () => {
      setPreviewOpen(false)
      clearDwell()
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [previewOpen, clearDwell])
  useEffect(() => () => clearDwell(), [clearDwell])

  const box: CSSProperties = { width: px, height: px }
  const content = showImage ? (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={thumbSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setFailedSrc(thumbSrc)
          onError?.()
        }}
        style={box}
        className={loaded ? 'nds-thumb-img is-loaded' : 'nds-thumb-img'}
      />
      {/* Skeleton underlay until onLoad fires — the swap reads as a fade, not a layout shift. */}
      {!loaded && <div aria-hidden="true" style={box} className="nds-thumb-skel" />}
    </>
  ) : (() => {
    const Icon = icon ?? ImageIcon
    const name = emptyThumbLabel(alt, !!icon)
    return name.hidden ? (
      <div aria-hidden="true" style={box} className="nds-thumb-empty">
        <Icon size={iconPx} aria-hidden="true" />
      </div>
    ) : (
      <div role="img" aria-label={name.label} style={box} className="nds-thumb-empty">
        <Icon size={iconPx} aria-hidden="true" />
      </div>
    )
  })()

  const shared = { onMouseEnter: handleMouseEnter, onMouseLeave: handleMouseLeave }
  const host = onClick ? (
    <button
      ref={hostRef as Ref<HTMLButtonElement>}
      type="button"
      className="nds-thumb nds-thumb-btn"
      onClick={onClick}
      title={title}
      aria-label={title}
      {...shared}
    >
      {content}
    </button>
  ) : (
    <div ref={hostRef as Ref<HTMLDivElement>} className="nds-thumb" {...shared}>
      {content}
    </div>
  )

  return (
    <>
      {host}
      {previewOpen && previewPos && previewSrc &&
        createPortal(
          <div role="tooltip" className="nds-thumb-preview" style={{ top: previewPos.top, left: previewPos.left }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewSrc} alt={alt} decoding="async" style={{ maxWidth: PREVIEW_SIZE_PX, maxHeight: PREVIEW_SIZE_PX }} />
            {photoCount > 1 && <div className="nds-thumb-preview-count">1 of {photoCount}</div>}
          </div>,
          document.body,
        )}
    </>
  )
}

export const Thumbnail = memo(ThumbnailImpl)
