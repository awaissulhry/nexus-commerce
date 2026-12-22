'use client'

import { Trash2 } from 'lucide-react'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { WindowShell } from '../../window-shell/view/WindowShell'
import { orderNameOf, type PricesDoor } from '../model'
import type { PriceOrder } from '../schema'

/**
 * owr-s4-23 — "Delete this draft?", the window the draft row's bin opens FIRST (prototype js/app.js:65 `bindraft` → js/ui.js:280
 * `askModal('trash', 'red', 'Delete this draft?', <number> · <subject>, 'The draft was never sent. The factory has no record of it. You
 * cannot get it back.', btn({ act:'binDraft', label:'Delete the draft', icon:'trash', kind:'danger' }))`; css/v2.css:852
 * `.modal.paymodal{--mw:520px}`): the red trash tile, the name, the draft's name and subject under it, the one sentence, Cancel and the red
 * "Delete the draft". Drawn by THE window frame (lib/window-shell WindowShell: Cancel, ⌘ Enter, Escape / × / backdrop = Cancel, a bottom
 * sheet on a phone; while the delete runs its act holds and says "Working on it…"). It deletes nothing itself: "Delete the draft" hands the
 * draft to the sheet, which asks the door for its EXISTING delete (`PricesAct` 'deleteDraft'). Fetches nothing.
 * Video PR-2 (2026-12-20): the prototype's "The factory has no record of it" was untrue (a delete is audited): the sentence now says
 * "work never started on it" (prices-sheet.json del.body).
 */
export interface DeleteDraftWindowProps {
  readonly door: PricesDoor
  readonly order: PriceOrder
  readonly t: Translate
  readonly locale: Locale
  /** The delete runs: the act holds and says why ("Working on it…", the frame's own words). */
  readonly busy: boolean
  readonly onDelete: () => void
  readonly onClose: () => void
}

export function DeleteDraftWindow({ door, order, t, locale, busy, onDelete, onClose }: DeleteDraftWindowProps) {
  const name = orderNameOf(order, door, t, locale)
  const subject = order.subject.trim()
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={Trash2}
      tone="red"
      title={t('del.title')}
      subtitle={subject ? `${name} · ${subject}` : name}
      act={{ words: t(`del.go.${door}`), onAct: onDelete, danger: true, busy, icon: <Trash2 size={14} aria-hidden /> }}
    >
      <p className="fw-prs-muted fw-prs-del-text">{t('del.body')}</p>
    </WindowShell>
  )
}
