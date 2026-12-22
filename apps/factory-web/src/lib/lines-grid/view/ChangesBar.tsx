'use client'

import { useEffect, useRef, type ReactElement } from 'react'
import { Undo2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../i18n/provider'
import { LINES_GRID_NS } from '../model'
import '../lines-grid.css'

/**
 * Session 2 PR 4 (design 3 and 4) — the dark bar that floats at the foot of a Lines tab while something is typed and has not gone: "2 changes
 * not asked yet · Undo · Discard · Review and ask…" for the customer, "1 change not saved · … · Review and save…" for the office. ⌘S opens
 * the Review window, ⌘Z takes the last change back (never while a field is typed in, or under an open window). `act` null: there is nothing
 * to send, only something to undo ("1 new row taken out · Undo"). `calm`: the short bar of a page whose act has an Undo of its own — "Put it
 * back" and the act; the words open the Review window.
 */
export function ChangesBar({ words, act, held, calm = null, onUndo, onDiscard, onReview }: { readonly calm?: { readonly putBack: string; readonly look: string; readonly onLook: () => void } | null; readonly words: string; readonly act: string | null; readonly held: string | null; readonly onUndo: () => void; readonly onDiscard: () => void; readonly onReview: () => void }): ReactElement {
  const t = useT(LINES_GRID_NS)
  const now = useRef({ act, held, onUndo, onReview })
  now.current = { act, held, onUndo, onReview }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const key = event.key.toLowerCase()
      const typing = event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"]') !== null
      if (key === 's' && now.current.act !== null) {
        event.preventDefault()
        if (now.current.held === null) now.current.onReview()
      } else if (key === 'z' && !typing) {
        event.preventDefault()
        now.current.onUndo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="fw-lg-changes" role="region" aria-label={words}>
      <strong aria-live="polite">{words}</strong>
      {calm && act !== null ? (
        <button type="button" className="fw-lg-changeslook" onClick={calm.onLook}>
          {calm.look}
        </button>
      ) : null}
      <span className="fw-lg-changesacts">
        {calm && act !== null ? null : (
          <Button size="sm" variant="secondary" className="fw-lg-changesbtn" onClick={onUndo}>
            <Undo2 size={14} aria-hidden /> {t('changes.undo')}
          </Button>
        )}
        <Button size="sm" variant="secondary" className="fw-lg-changesbtn" onClick={onDiscard}>
          {calm && act !== null ? <Undo2 size={14} aria-hidden /> : null} {calm && act !== null ? calm.putBack : t('changes.discard')}
        </Button>
        {act !== null ? (
          <Button size="sm" variant="primary" heldReason={held} onClick={onReview}>
            {act}
          </Button>
        ) : null}
      </span>
    </div>
  )
}
