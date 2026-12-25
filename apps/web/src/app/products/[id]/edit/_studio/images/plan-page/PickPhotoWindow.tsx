'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'

import { Banner, FileDropzone, Modal, ProgressBar, useNarrow } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { findPhotos, isVideo, useWords, type LibraryFacts } from './libraryModel'
import type { LibraryAsset, MediaRead } from './model'
import { Photo, Press } from './Press'
import w from './windows.module.css'

export interface PickAsk {
  title: string; subtitle: string
  /** This photo is not offered: it is the one that is replaced. */
  not?: string
  /** A file from the computer is offered too. */
  files?: boolean
  onPick(photo: LibraryAsset): Promise<void>
  onFile?(file: File, progress: (part: number) => void): Promise<void>
}

/** "Choose a photo" (2026-12-24): one press on a photo of the library, or one file. It does the work at once; Undo is in the message. */
export function PickPhotoWindow({ read, facts, ask, onClose }: { read: MediaRead; facts: LibraryFacts; ask: PickAsk | null; onClose(): void }) {
  const phone = useNarrow()
  const [text, setText] = useState(''), [part, setPart] = useState<number | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  useEffect(() => { setText(''); setPart(null); setBusy(false); setError(null) }, [ask])
  const rows = useMemo(() => ask ? findPhotos(read, facts, { chip: 'all', text }).filter(a => a.id !== ask.not && !isVideo(a)) : [], [read, facts, ask, text])
  if (!ask) return <Modal open={false} onClose={onClose} title="Choose a photo" />
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); onClose() } catch (e) { setError((e as Error).message); setBusy(false); setPart(null) } }
  return <Modal open onClose={() => { if (!busy) onClose() }} closeHeld={busy ? 'One moment: Nexus saves it.' : null} size={phone ? 'xxl' : 'xl'} title={ask.title} subtitle={ask.subtitle} footer={<><span className={w.footText}>Changes reach buyers only when you publish.</span><Button touch={phone} variant="secondary" heldReason={busy ? 'One moment: Nexus saves it.' : null} onClick={onClose}>Cancel</Button></>}>
    <div className={w.body}>
      {error && <Banner tone="danger" title="Nothing was changed" onDismiss={() => setError(null)}>{error}</Banner>}
      {ask.files !== false && ask.onFile && <div className={w.pickFile} data-busy={part !== null || undefined}><FileDropzone disabled={busy} onFiles={files => void run(() => ask.onFile!(files[0], setPart))} hint="A new photo from your computer. JPG, PNG, WebP. Up to 50 MB." />
        {part !== null && <div><ProgressBar ariaLabel="Upload of the new photo" value={part * 100} /><p className={w.small}>{part < 1 ? `${Math.round(part * 100)} % is on its way.` : 'Nexus saves the photo.'}</p></div>}</div>}
      <Input size="sm" type="search" aria-label="Find a photo" placeholder="Or find one in the library: front, yellow, DE …" leadingIcon={<Search size={14} aria-hidden />} value={text} onChange={e => setText(e.target.value)} />
      {rows.length ? <ul className={w.pick} aria-label="Photos of the library">{rows.map(a => <li key={a.id}><Press heldReason={busy ? 'One moment.' : null} aria-label={`Choose ${a.label}`} title={a.fullName ?? a.label} onClick={() => void run(() => ask.onPick(a))}><span className={w.pickShot}><span><Photo photo={a} px={200} /></span><span>{a.label}</span></span></Press>
        <span className={w.small}>{useWords(facts, a.id).text}</span></li>)}</ul> : <p className={w.small}>No photo fits.</p>}
    </div>
  </Modal>
}
