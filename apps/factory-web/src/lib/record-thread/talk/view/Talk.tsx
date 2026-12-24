'use client'

import { ArrowRight, History, ShoppingBag } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'
import { excerptOf } from '@nexus/factory-domain/threads/rules'
import { useT } from '../../../i18n/provider'
import { ComposerHeld } from '../../composer/view/ComposerRow'
import { beforeDoor, nowLine, type NowOrder, type TalkBefore, type TalkTarget } from '../model'

/** On top of an order's chat: "The talk before this order", one press opens it to read (./model.ts). Nothing without one, or where no chat can open. */
export function TalkBeforeLine({ before, onOpen }: { readonly before: TalkBefore | undefined; readonly onOpen: ((talk: TalkTarget) => void) | null }): ReactNode {
  const t = useT('record-thread-feed')
  const door = beforeDoor(before, t)
  if (!door || !onOpen) return null
  return (
    <div className="fw-rt-talk">
      <Button size="sm" variant="quiet" onClick={() => onOpen(door)}>
        <History size={14} aria-hidden />
        <span>{door.label}</span>
      </Button>
    </div>
  )
}

/**
 * In the place of the box of a sent order's chat: "This is order SO-12 now." and the door to that order's chat. `unsent`: what the person had typed here
 * and not sent: it stands on the line, and the host puts it into the order's box with the press. `files`: how many wait there; they are the old record's and
 * stay, and the line says so.
 */
export function NowOrderLine({ now, unsent = '', files = 0, onOpen }: { readonly now: NowOrder; readonly unsent?: string; readonly files?: number; readonly onOpen: ((talk: TalkTarget) => void) | null }): ReactNode {
  const t = useT('record-thread-feed')
  const line = nowLine(now, t)
  if (!line) return null
  const { door } = line
  return (
    <ComposerHeld icon={<ShoppingBag size={14} aria-hidden />}>
      <span>
        {line.words}
        {unsent.trim() !== '' ? <span className="fw-rt-talk-unsent">{t('talk.unsent', { text: excerptOf(unsent) })}</span> : null}
        {files > 0 ? <span className="fw-rt-talk-unsent">{t('talk.files')}</span> : null}
      </span>
      {door && onOpen ? (
        <Button size="sm" variant="primary" onClick={() => onOpen(door)}>
          <span>{t('talk.open')}</span>
          <ArrowRight size={14} aria-hidden />
        </Button>
      ) : null}
    </ComposerHeld>
  )
}
