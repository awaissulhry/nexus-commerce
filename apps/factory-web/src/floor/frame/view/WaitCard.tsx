'use client'

import type { ReactNode } from 'react'
import { CloudOff, TriangleAlert } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'

/** On every page: something that the office has not got yet (`no`: it says no), and the way to it. View only. */
export function WaitCard({ no, title, text, open, onOpen }: { readonly no: boolean; readonly title: ReactNode; readonly text: ReactNode; readonly open: string; /** Absent: it opens nothing here. */ readonly onOpen?: (() => void) | undefined }) {
  return (
    <div role="status" className="fw-floor-notice fw-floor-notice-card" data-tone={no ? 'danger' : 'warning'}>
      <span className="fw-floor-inline-icon" aria-hidden="true">
        {no ? <TriangleAlert /> : <CloudOff />}
      </span>
      <span className="fw-floor-notice-card-text">
        <strong>{title}</strong>
        <span>{text}</span>
      </span>
      {onOpen ? (
        <FloorButton size="md" variant="secondary" onClick={onOpen}>
          {open}
        </FloorButton>
      ) : null}
    </div>
  )
}
