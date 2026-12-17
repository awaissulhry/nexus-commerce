import type { ReactNode } from 'react'
import { Check, HelpCircle } from 'lucide-react'
import { Tag } from '@nexus/ui/primitives'
import type { FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat'
import './parts.css'

/**
 * Session 5 of the Owner round 2026-12-17 (N23 N24; design floor-bridge, office-bridge, portal-bridge) — the small marks of a chat with the
 * floor, the same at the three doors; each door hands its own words:
 *
 *   KindTag   what a floor post is: "✓ Update" (green) · "? Question" (amber), over the message's words
 *   DashTag   what still waits, in a dashed line: "Waits for the office", "Closed"
 */
export function KindTag({ kind, label }: { kind: FloorKind; label: string }): ReactNode {
  const Icon = kind === 'UPDATE' ? Check : HelpCircle
  return (
    <Tag tone={kind === 'UPDATE' ? 'success' : 'warning'} className="fw-rt-mark">
      <Icon size={13} aria-hidden />
      {label}
    </Tag>
  )
}

export function DashTag({ children }: { children: ReactNode }): ReactNode {
  return <Tag className="fw-rt-mark is-dashed">{children}</Tag>
}
