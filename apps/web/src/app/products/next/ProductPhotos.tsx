'use client'

/** All photos of one product, over the grid (DS Lightbox: ← → move, Esc closes): the picture in the row opens them. */
import { useCallback, useEffect, useState } from 'react'
import NextLink from 'next/link'

import type { ProductRow } from '../_types'
import { EmptyState, Modal } from '@/design-system/components'
import { Lightbox, type LightboxItem } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'

interface Photo { url: string; alt: string | null; mediaType?: string; isPrimary?: boolean }

export function ProductPhotos({ row, onClose }: { row: ProductRow; onClose: () => void }) {
  // The picture of the row is there at once; the others come behind it.
  const [photos, setPhotos] = useState<Photo[] | null>(row.imageUrl ? [{ url: row.imageUrl, alt: null }] : null)
  const [index, setIndex] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
  const read = useCallback(async (signal?: AbortSignal) => {
    setFailed(null)
    try {
      const res = await fetch(`${getBackendUrl()}/api/products/${encodeURIComponent(row.id)}/images`, { cache: 'no-store', signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const all = ((await res.json()) as Photo[]).filter((p) => (p.mediaType ?? 'IMAGE') === 'IMAGE')
      setPhotos((shown) => (all.length ? all : shown ?? []))
    } catch (error) { if (!signal?.aborted) setFailed(error instanceof Error ? error.message : String(error)) }
  }, [row.id])
  useEffect(() => { const c = new AbortController(); void read(c.signal); return () => c.abort() }, [read])

  const imagesHref = workspaceHref(browserWorkspaceId(), `/products/${encodeURIComponent(row.id)}/edit/studio?tab=images`)
  const name = row.variant ? `${row.sku} · ${row.variant}` : row.sku
  if (!photos?.length) {
    return (
      <Modal open onClose={onClose} title={`Photos of ${name}`}>
        {failed ? <EmptyState title="Could not read the photos" description={failed} action={<Button size="sm" onClick={() => void read()}>Try again</Button>} />
          : photos === null ? <EmptyState title="Reading the photos…" />
            : <EmptyState title="No photos yet" description="A product without a photo cannot be published on most channels." action={<Button asChild size="sm"><NextLink href={imagesHref}>Add photos</NextLink></Button>} />}
      </Modal>
    )
  }
  const items: LightboxItem[] = photos.map((p, i) => ({ url: p.url, alt: p.alt || `Photo ${i + 1} of ${name}` }))
  return (
    <Lightbox open onClose={onClose} items={items} index={Math.min(index, items.length - 1)} onIndex={setIndex}
      title={`${name}: photo ${Math.min(index, items.length - 1) + 1} of ${items.length}`} meta={row.name} external={{ label: 'Change the photos', href: imagesHref }} />
  )
}
