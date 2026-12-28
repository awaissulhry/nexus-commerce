'use client'

/**
 * One wrapper for every hint of Stock sync. It gives the control a real box of its own, because a design system button does not take the
 * hover and focus of a hint by itself. The help is long on purpose: it says what is written, what is not touched, and how to undo it
 * (ACTION_HELP and CONTROL_HELP in sync-control-shared.ts). The cursor never changes (the Owner, 20 August 2026).
 */
import type { CSSProperties, ReactNode } from 'react'
import { Tooltip } from '@/design-system/primitives'

export function Tip({ help, children, width, style }: {
  help: ReactNode
  children: ReactNode
  /** For a list box, which needs a sized parent. */
  width?: number
  style?: CSSProperties
}) {
  if (!help) return <>{children}</>
  return <Tooltip portal label={help}><span style={{ display: 'inline-flex', maxWidth: '100%', width, ...style }}>{children}</span></Tooltip>
}

/** The same for a label, a heading or a chip. */
export function TipText({ help, children }: { help: ReactNode; children: ReactNode }) {
  return <Tip help={help}>{children}</Tip>
}
