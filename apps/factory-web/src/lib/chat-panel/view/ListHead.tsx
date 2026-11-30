'use client'

import type { ReactElement, ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'

/**
 * owr-s1-4 step 4.1 (prototype chat.js `chatList` head: "Chats" · New group · ×) — the list's head: its title, web B's New group (the slot,
 * drawn only once built), close. The floor door: the title alone.
 */
export function ListHead({ title, newGroup, closeLabel, onClose }: { title: string; newGroup?: ReactNode; closeLabel: string; onClose: (() => void) | null }): ReactElement {
  return (
    <div className="fw-cp-head is-list">
      <h2 className="fw-cp-title">{title}</h2>
      {newGroup}
      {onClose ? (
        <Button size="sm" variant="quiet" className="icon fw-cp-hbtn" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
          <X size={18} aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}
