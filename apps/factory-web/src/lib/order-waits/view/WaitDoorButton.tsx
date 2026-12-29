'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'
import { waitActOf, waitDoorKeyOf, type WaitDoors, type WaitsSide } from '../model'
import type { OrderWait } from '../schema'
import { useWaitsWords } from '../words'
import { AskDoorButton } from './AskDoorButton'

/** A wait's ONE button, in the window and on a card: its words, its door. No door for this reader: nothing. `onGo`: what closes first. */
export function WaitDoorButton({ wait, side, doors, onGo, className }: { readonly wait: OrderWait; readonly side: WaitsSide; readonly doors: WaitDoors; readonly onGo?: () => void; readonly className?: string }): ReactNode {
  const t = useWaitsWords()
  const act = waitActOf(doors, wait)
  if (act === null) return null
  const words = t(waitDoorKeyOf(side, wait.kind))
  if ('href' in act)
    return (
      <Button asChild variant="secondary" size="sm" className={className}>
        <Link href={act.href} prefetch={false} onClick={onGo}>
          {words}
        </Link>
      </Button>
    )
  return (
    <AskDoorButton
      ask={wait.door.id}
      className={className}
      onClick={() => {
        if (!act.reads) onGo?.()
        act.run()
      }}
    >
      {words}
    </AskDoorButton>
  )
}
