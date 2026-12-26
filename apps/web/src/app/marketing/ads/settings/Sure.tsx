'use client'

/** A question before something changes: what happens, one button that does it, and the answer when it did not work. Nothing closes before the answer is there. */
import { useState, type ReactNode } from 'react'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { plainWords } from '../_shared/serverWords'

export function Sure({ title, sub, lines, yes, danger, held, children, size = 'md', onYes, onClose }: {
  title: string; sub?: ReactNode; /** What happens, one short sentence each. */ lines?: readonly string[]; yes: string; danger?: boolean; held?: string | null; children?: ReactNode; size?: 'md' | 'lg'; onYes: () => Promise<unknown>; onClose: () => void
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const go = async () => { setBusy(true); setError(null); try { await onYes(); onClose() } catch (e) { setError(plainWords(e instanceof Error ? e.message : String(e))); setBusy(false) } }
  return (
    <Modal open size={size} initialFocus="dialog" onClose={() => { if (!busy) onClose() }} title={title} subtitle={sub} footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>Go back</Button><span className="ads-grow" /><Button variant={danger ? 'danger' : 'primary'} heldReason={busy ? 'One moment…' : held ?? null} onClick={() => void go()}>{yes}</Button></>}>
      <div className="ads-col ads-gap">{error && <Banner tone="danger" title="It did not work">{error}</Banner>}{children}{lines && <ul className="ads-sub">{lines.map((l) => <li key={l}>{l}</li>)}</ul>}</div>
    </Modal>
  )
}
