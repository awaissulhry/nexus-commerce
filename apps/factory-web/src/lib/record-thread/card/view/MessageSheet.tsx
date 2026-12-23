'use client'

import { ArrowLeftRight, Bell, Check, CheckSquare, Clock, Copy, CornerDownRight, FileText, Link2, Lock, Mail, MessageCircleReply, Pencil, Pin, PinOff, Reply, Trash2, type LucideIcon } from 'lucide-react'
import { Modal } from '../../../i18n/ds-parts'
import { useT } from '../../../i18n/provider'
import type { CardAction } from '../model'
import { ROW_KEY } from './MessageMenu'
import type { RowMore } from './MessageRow'
import type { OkWord } from '@nexus/factory-domain/threads/chat/oks'

const ICON: Readonly<Record<CardAction, LucideIcon>> = {
  answerThere: CornerDownRight,
  reply: Reply,
  replyPrivately: Lock,
  copyText: Copy,
  link: Link2,
  pin: Pin,
  unpin: PinOff,
  remind: Bell,
  task: CheckSquare,
  answer: MessageCircleReply,
  correct: Pencil,
  emailDetails: Mail,
  useOn: CornerDownRight,
  delete: Trash2,
  whatItSaid: FileText,
}

/**
 * What a finger held on a message opens: everything the message offers, from below, one row each, a finger's height. Nothing stands beside the bubble on a
 * phone. OK and Later first, where the reader may say them; Delete last, in red. The acts are the arrow menu's own (`rows`).
 */
export function MessageSheet({ open, more = [], who, excerpt, rows, say, copy, onPick, onClose }: { open: boolean; /** The host's own acts. */ more?: readonly RowMore[]; who: string; excerpt: string | null; rows: readonly CardAction[]; say: ((word: OkWord) => void) | null; /** Its words, for the copy: a finger cannot select them (null: no words, or the host copies them itself). */ copy: string | null; onPick: (action: CardAction) => void; onClose: () => void }) {
  const t = useT('record-thread-card')
  if (!open) return null
  const offered: readonly CardAction[] = copy === null ? rows : [...rows.filter((row) => row !== 'delete'), 'copyText', ...rows.filter((row) => row === 'delete')]
  const act = (run: () => void) => () => {
    onClose()
    run()
  }
  return (
    <Modal open onClose={onClose} sheet size="sm" className="fw-rt-sheet" title={who} subtitle={excerpt ?? undefined} initialFocus="dialog">
      <div className="fw-rt-sheet-rows">
        {say ? (
          <>
            <button type="button" className="fw-rt-sheet-row is-ok" onClick={act(() => say('OK'))}>
              <Check size={22} aria-hidden />
              {t('oks.ok')}
            </button>
            <button type="button" className="fw-rt-sheet-row is-later" onClick={act(() => say('LATER'))}>
              <Clock size={22} aria-hidden />
              {t('oks.later')}
            </button>
          </>
        ) : null}
        {more.map((one) => (
          <button key={one.id} type="button" className="fw-rt-sheet-row" onClick={act(one.onPick)}>
            <ArrowLeftRight size={22} aria-hidden />
            {one.label}
          </button>
        ))}
        {offered.map((row) => {
          const Icon = ICON[row]
          return (
            <button key={row} type="button" className={row === 'delete' ? 'fw-rt-sheet-row is-bin' : 'fw-rt-sheet-row'} onClick={act(() => (row === 'copyText' && copy !== null ? void navigator.clipboard?.writeText(copy) : onPick(row)))}>
              <Icon size={22} aria-hidden />
              {t(ROW_KEY[row])}
            </button>
          )
        })}
      </div>
    </Modal>
  )
}
