'use client'

import { Trash2 } from 'lucide-react'
import { useT } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { SHEET_NS } from './SheetParts'

/**
 * owr-portal-fa (H3) — the customer's "Delete this draft?" window, opened FIRST by a draft row's bin and by the bulk band's "Delete the
 * drafts" (prototype sheet.js:127 the row's bin → app.js:65 `bindraft` = ui.js:280 `askModal('trash', 'red', 'Delete this draft?',
 * <number> · <subject>, 'The draft was never sent. The factory has no record of it. You cannot get it back.', 'Delete the draft')`;
 * sheet.js:151 → `bindrafts` = 'Delete the selected drafts?', no line under it, 'Only drafts are deleted. They were never sent. Sent
 * orders stay.', 'Delete the drafts'; v2.css `.modal.paymodal` 520 wide). Drawn by THE window frame (lib/window-shell WindowShell, as the
 * office's and the Prices sheet's windows): Cancel, ⌘ / Ctrl + Enter, Escape / × / backdrop = Cancel, a bottom sheet on a phone; while
 * the delete runs its act holds. It deletes nothing itself: "Delete the draft" hands the drafts back to the page. Fetches nothing.
 * Video PR-2 (2026-12-20, P7): the prototype's "The factory has no record of it" was untrue (the office sees a portal draft; a delete
 * is audited): the one-draft sentence now says "the factory does not work on it" (portal-ordering.json ordersSheet.del.body_one).
 */
export interface DeleteDraftsWindowProps {
  /** How many drafts (1: "Delete this draft?"). */
  readonly count: number
  /** ONE draft: "<number> · <subject>" (D7: a draft without a number, its subject alone); several: none. */
  readonly name: string | null
  /** Why the delete waits (offline, busy), or null. */
  readonly held: string | null
  readonly onDelete: () => void
  readonly onClose: () => void
}

export function DeleteDraftsWindow({ count, name, held, onDelete, onClose }: DeleteDraftsWindowProps) {
  const t = useT(SHEET_NS)
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={Trash2}
      tone="red"
      title={t('ordersSheet.del.title', { count })}
      {...(count === 1 && name ? { subtitle: name } : {})}
      act={{ words: t('ordersSheet.del.go', { count }), onAct: onDelete, danger: true, held, icon: <Trash2 size={14} aria-hidden /> }}
    >
      <p className="fw-pos-quiet">{t('ordersSheet.del.body', { count })}</p>
    </WindowShell>
  )
}
