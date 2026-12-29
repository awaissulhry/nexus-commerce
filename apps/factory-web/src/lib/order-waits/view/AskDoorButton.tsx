'use client'

import type { ReactNode } from 'react'
import { Button, type ButtonProps } from '@nexus/ui/primitives'
import { useReading, type ReadingAsk } from '../reading'
import { useWaitsWords } from '../words'

/**
 * A button that opens a question's window. While the question is still read it says "Reading…" in place of its words: a press is never without an
 * answer. It is the same button (it keeps its place and the focus), and another press meanwhile is the same press.
 */
export function AskDoorButton({ ask, what, icon, children, ...button }: Omit<ButtonProps, 'asChild'> & { readonly ask?: string | null | undefined; readonly what?: ReadingAsk['what'] | undefined; readonly icon?: ReactNode }): ReactNode {
  const t = useWaitsWords()
  const reading = useReading({ id: ask, what })
  return (
    <Button size="sm" variant="secondary" {...button} aria-busy={reading || undefined}>
      {icon}
      {icon ? ' ' : null}
      {reading ? t('reading') : children}
    </Button>
  )
}
