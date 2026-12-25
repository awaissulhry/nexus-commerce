'use client'

/** The views that a person saved on the page Share of voice: each holds an old address, and opens the same thing here. Nothing is written over. */
import { useEffect, useState } from 'react'
import { Bookmark } from 'lucide-react'
import { Menu } from '@/design-system/components'
import { getJson } from '../_searches/requests'
import { fromShareOfVoice } from './address'

interface Saved { id: string; name: string; filters: { qs?: string } | null }
export function OlderViews({ onOpen }: { onOpen: (query: string) => void }) {
  const [views, setViews] = useState<Saved[]>([])
  useEffect(() => { let live = true; getJson<{ items?: Saved[] }>('/api/saved-views?surface=ads-share-of-voice').then((j) => { if (live) setViews((j.items ?? []).filter((v) => typeof v.filters?.qs === 'string')) }, () => {}); return () => { live = false } }, [])
  if (!views.length) return null
  return <Menu label={<><Bookmark size={13} aria-hidden /> Older views</>} triggerProps={{ className: 'nds-btn sm' }} items={views.map((v) => ({ id: v.id, label: v.name, ...(/(^|&)period=/.test(v.filters!.qs!) ? { description: 'It holds one week' } : {}), onSelect: () => onOpen(fromShareOfVoice(v.filters!.qs!)) }))} />
}
