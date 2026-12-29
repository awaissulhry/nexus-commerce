'use client'

/** One tag on, or off, one order or many. A name nobody used yet makes a new tag. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, FilterChip, Input } from '@/design-system/primitives'
import { orderTags } from './acts'
import { Foot } from './Foot'
import s from './windows.module.css'

export function TagWindow({ count, has, busy, what = 'order', used, problem, onClose, onTag }: { problem?: string | null; count: number; /** The tags the one order has: a press takes one off. */ has: readonly string[]; busy: boolean; what?: 'order' | 'buyer'; /** The tags to choose from; missing = those that orders have now. */ used?: readonly string[]; onClose: () => void; onTag: (name: string, on: boolean) => void }) {
  const [known, setKnown] = useState<string[]>([])
  const [name, setName] = useState('')
  useEffect(() => { if (used) return; let gone = false; void orderTags().then((tags) => { if (!gone) setKnown(tags) }); return () => { gone = true } }, [used])
  const typed = name.trim()
  const shown = [...new Set([...has, ...(used ?? known)])].filter((tag) => !typed || tag.toLowerCase().includes(typed.toLowerCase())).slice(0, 24)
  const held = busy ? 'One moment…' : typed ? null : 'Type a name, or press a tag'
  // The tags give way while a name is typed; the window keeps its height, so its buttons stay where they are.
  const room = useRef(0)
  const keep = useCallback((el: HTMLDivElement | null) => { if (el) room.current = Math.max(room.current, el.offsetHeight) }, [])
  const press = () => { if (!held) onTag(typed, true) }
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="sm" sheet title={count > 1 ? `Tag ${count} ${what}s` : `Tag this ${what}`} subtitle="Only your team sees tags."
      footer={<Foot problem={problem}><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held} onClick={press}>Add the tag</Button></Foot>}
    >
      <div className={s.form}>
        <Field label="Tag"><Input value={name} data-autofocus maxLength={40} placeholder="VIP, Gift, Fragile" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); press() } }} /></Field>
        {(shown.length > 0 || room.current > 0) && <div ref={keep} className={s.chips} style={{ minBlockSize: room.current || undefined }} role="group" aria-label="Tags">{shown.map((tag) => { const on = has.includes(tag); return <FilterChip key={tag} pressed={on} onClick={() => { if (!busy) onTag(tag, !on) }}>{tag}</FilterChip> })}</div>}
      </div>
    </Modal>
  )
}
