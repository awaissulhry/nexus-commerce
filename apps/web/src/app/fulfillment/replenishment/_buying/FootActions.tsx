'use client'

/**
 * Buying — the side buttons in the foot of a window. They stand in ONE row beside the main button. More than fit: the first ones
 * stay, the others go into "More" as a whole (on a phone all of them). The main button never goes in there.
 */
import type { ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Menu } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

export interface FootAction { id: string; label: string; icon: ReactNode; run: () => void; /** Why it is grey. */ held?: string | null; danger?: boolean }

/** `room`: how many buttons fit beside the main one, "More" counts too. */
export const footSplit = <T,>(actions: readonly T[], room: number): { shown: readonly T[]; more: readonly T[] } =>
  actions.length <= room ? { shown: actions, more: [] } : { shown: actions.slice(0, Math.max(0, room - 1)), more: actions.slice(Math.max(0, room - 1)) }

export function FootActions({ actions, narrow, room }: { actions: ReadonlyArray<FootAction | false | null | undefined>; narrow: boolean; room: number }) {
  const { shown, more } = footSplit(actions.filter((a): a is FootAction => !!a), narrow ? 1 : room)
  return (
    <>
      {shown.map((a) => <Button key={a.id} touch={narrow} variant={a.danger ? 'danger-outline' : undefined} heldReason={a.held ?? null} onClick={a.run}>{a.icon} {a.label}</Button>)}
      {more.length > 0 && (
        <Menu
          touch={narrow} label={<><MoreHorizontal size={14} aria-hidden /> More</>} triggerProps={{ 'aria-label': 'More actions' }}
          items={more.map((a) => ({ id: a.id, label: a.label, icon: a.icon, ...(a.danger ? { tone: 'danger' as const } : {}), ...(a.held ? { disabled: true, description: a.held } : {}), onSelect: a.run }))}
        />
      )}
    </>
  )
}
