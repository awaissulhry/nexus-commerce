'use client'

/**
 * The questions of the theme library, asked INSIDE its drawer (`Drawer`'s overlay slot): a question in front of the
 * drawer used to open behind it.
 *
 * Contract:
 *   - confirm(req) → Promise<boolean>; false on cancel, Esc or a newer question. It never leaves a caller waiting;
 *   - Esc and Tab belong to the card (`DrawerOverlayCard`), ⌘S / Ctrl+S cannot save behind it;
 *   - focus starts on Cancel: an accidental Enter never changes a live listing;
 *   - `acknowledge` asks for a tick first (the send of a text that nobody signed off).
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'

import { DrawerOverlayCard } from '@/design-system/components'
import { Button } from '@/design-system/primitives/Button'
import { Checkbox } from '@/design-system/primitives/Checkbox'

import styles from './description-studio.module.css'

export interface StudioConfirmRequest {
  title: string
  /** Rich body — rendered in a scrollable region, never clipped or truncated. */
  body: ReactNode
  confirmLabel: string
  cancelLabel?: string
  tone?: 'danger' | 'warning'
  /** When set, Confirm stays held until this box is ticked. */
  acknowledge?: string
  testId?: string
}

interface Pending extends StudioConfirmRequest {
  seq: number
}

export interface StudioConfirmApi {
  confirm: (req: StudioConfirmRequest) => Promise<boolean>
  /** The element to hand to <Drawer overlay={…}> — null when nothing is pending. */
  overlay: ReactNode | null
  /** A question is on screen: no close, no save and no action behind it. */
  isOpen: boolean
  /** Answer the open question with "cancel" (Esc, or a try to close the drawer). */
  cancel: () => void
}

export function useStudioConfirm(): StudioConfirmApi {
  const [pending, setPending] = useState<Pending | null>(null)
  const resolverRef = useRef<((v: boolean) => void) | null>(null)
  const seqRef = useRef(0)

  const settle = useCallback((value: boolean) => {
    const resolve = resolverRef.current
    resolverRef.current = null
    setPending(null)
    resolve?.(value)
  }, [])

  const confirm = useCallback((req: StudioConfirmRequest) => {
    return new Promise<boolean>((resolve) => {
      // A second question while one is open cancels the first instead of leaving its promise open.
      resolverRef.current?.(false)
      resolverRef.current = resolve
      seqRef.current += 1
      setPending({ ...req, seq: seqRef.current })
    })
  }, [])

  const cancel = useCallback(() => settle(false), [settle])
  const accept = useCallback(() => settle(true), [settle])

  return {
    confirm,
    isOpen: pending != null,
    cancel,
    overlay: pending ? <StudioConfirmCard key={pending.seq} req={pending} onCancel={cancel} onConfirm={accept} /> : null,
  }
}

function StudioConfirmCard({ req, onCancel, onConfirm }: { req: StudioConfirmRequest; onCancel: () => void; onConfirm: () => void }) {
  const [ticked, setTicked] = useState(false)
  const titleId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancelRef.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])
  return (
    <DrawerOverlayCard role="alertdialog" labelledBy={titleId} onCancel={onCancel} testId={req.testId ?? 'studio-confirm'} className={styles.confirm}>
      <h2 id={titleId} className={styles.confirmTitle}>{req.title}</h2>
      <div className={styles.confirmBody}>{req.body}</div>
      {req.acknowledge && <Checkbox checked={ticked} label={req.acknowledge} onChange={(e) => setTicked(e.target.checked)} />}
      <div className={styles.confirmActions}>
        <Button ref={cancelRef} onClick={onCancel}>{req.cancelLabel ?? 'Cancel'}</Button>
        <Button variant={(req.tone ?? 'danger') === 'danger' ? 'danger' : 'primary'} heldReason={req.acknowledge && !ticked ? 'Tick the box first.' : null} onClick={onConfirm} data-testid="studio-confirm-accept">{req.confirmLabel}</Button>
      </div>
    </DrawerOverlayCard>
  )
}
