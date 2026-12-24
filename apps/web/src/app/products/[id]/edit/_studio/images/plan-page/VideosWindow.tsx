'use client'

import { useState } from 'react'

import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { VideoSection } from '../master/VideoSection'
import { useImageWorkspace } from '../useImageWorkspace'
import w from './windows.module.css'

/** The videos of the product (2026-12-24): add, play, delete, with what each channel says about them. */
export function VideosWindow({ productId, onClose }: { productId: string; onClose(): void }) {
  const ws = useImageWorkspace(productId), [error, setError] = useState<string | null>(null)
  return <Modal open onClose={onClose} size="xl" title="Videos" subtitle="MP4 or MOV. Shopify and Etsy show them; Amazon and eBay take none from Nexus." footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <div className={w.body}>
      {error && <Banner tone="danger" title="Not saved" onDismiss={() => setError(null)}>{error}</Banner>}
      {ws.state.status === 'loading' ? <p className={w.small} role="status">Loading the videos…</p> : ws.state.status === 'error' ? <Banner tone="danger" title="The videos could not be loaded" action={<Button size="sm" variant="secondary" onClick={() => void ws.reload()}>Try again</Button>}>{ws.state.message}</Banner>
        : <VideoSection productId={productId} videos={ws.videos} onVideosChange={next => ws.setMaster([...ws.images, ...next])} write={ws.write} onError={setError} />}
    </div>
  </Modal>
}
