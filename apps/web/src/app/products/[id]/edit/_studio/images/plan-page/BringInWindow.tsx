'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'

import { Banner, Modal, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { channelOf, readTime, slotName, type PlaceLine, type PlaceRead, type SaleRow } from './places'
import { Photo } from './Press'
import w from './windows.module.css'

/** "Bring in live photos" (2026-12-24): what the channel shows, before it takes the place of my photos here. */
export function BringInWindow({ line, place, rows, open, onClose, onBring }: { line: PlaceLine; place: PlaceRead | null; rows: readonly SaleRow[]; open: boolean; onClose(): void; onBring(use: boolean): Promise<void> }) {
  const phone = useNarrow()
  const [busy, setBusy] = useState<'use' | 'keep' | null>(null), [error, setError] = useState<string | null>(null)
  const run = async (use: boolean) => { setBusy(use ? 'use' : 'keep'); setError(null); try { await onBring(use); onClose() } catch (e) { setError((e as Error).message) } finally { setBusy(null) } }
  const channel = channelOf(line), shown = rows.filter(r => r.slots.some(x => x.state?.url)), wait = busy ? 'One moment: Nexus brings the photos in.' : null
  return <Modal open={open} onClose={onClose} closeHeld={wait} size={phone ? 'xxl' : 'xl'} title={`Bring in the photos of ${line.title}`} subtitle={`What ${channel} showed at ${readTime(place?.live.readAt ?? null)}`} footer={<>
    <span className={w.footText}>Nothing changes on {channel}. Undo is there.</span>
    <Button touch={phone} variant="secondary" heldReason={wait} onClick={onClose}>Cancel</Button>
    <Button touch={phone} variant="secondary" heldReason={wait} onClick={() => void run(false)}><SteadyWords now={busy === 'keep' ? 'Bringing in…' : 'Only to the library'} all={['Only to the library', 'Bringing in…']} /></Button>
    <Button touch={phone} variant="primary" heldReason={wait ?? (shown.length ? null : `${channel} shows no photos here.`)} onClick={() => void run(true)}><Download size={15} aria-hidden /><SteadyWords now={busy === 'use' ? 'Bringing in…' : 'Use them here'} all={['Use them here', 'Bringing in…']} /></Button>
  </>}>
    <div className={w.body}>
      {error && <Banner tone="danger" title="Nothing was changed">{error}</Banner>}
      <p className={w.small}>“Use them here” puts these photos in the slots of {line.title}, in this order. Photos your library has already are not stored again. Other places keep their photos.</p>
      {shown.length ? shown.map(row => <div key={row.id} className={w.strip}><span title={row.label}>{row.label}</span><div>{Array.from({ length: 9 }, (_, i) => { const url = row.slots.find(x => x.index === i)?.state?.url; return <span key={i} className={w.mini} data-empty={!url || undefined}>{url && <Photo photo={{ url }} px={140} alt={`${row.label}, slot ${slotName(i)}`} />}</span> })}</div></div>) : <p className={w.small}>{channel} shows no photos here.</p>}
    </div>
  </Modal>
}
