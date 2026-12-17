import { FileText, ListChecks, MessageSquare } from 'lucide-react'
import type { MenuItemDef } from '@nexus/ui/components'
import { cellOf, type UnreadMap } from '../../../../lib/last-message-cell/model'
import { LastMessageCell } from '../../../../lib/last-message-cell/view/LastMessageCell'
import type { SheetCase } from '../../../../lib/returns-grid'
import { caseHref, caseThreadHref, caseTypeOf, type Translate } from '../model'

/**
 * s4 (N28) — what this page adds to a case on the sheet: the case's own doors in its ⋯, after Open (its status, its request, its
 * messages: B-TH-275, the conversation shown and its box focused), and the person's own new messages beside its number.
 */
export function caseItemsOf(item: SheetCase, prefix: string, t: Translate): MenuItemDef[] {
  const type = caseTypeOf(item)
  return [
    { id: 'status', label: t('row.status'), icon: <ListChecks size={14} aria-hidden />, href: caseHref(prefix, type, item.id, 'status') },
    { id: 'request', label: t('row.request'), icon: <FileText size={14} aria-hidden />, href: caseHref(prefix, type, item.id, 'request') },
    { id: 'messages', label: t('row.messages'), icon: <MessageSquare size={14} aria-hidden />, href: caseThreadHref(prefix, type, item.id) },
  ]
}

/** "● 2 new · 10:42", a door to the case's conversation; nothing at all on a case without a new message. */
export function caseMarkOf(item: SheetCase, prefix: string, unread: UnreadMap) {
  if (cellOf(unread[item.id]).kind === 'empty') return null
  return <LastMessageCell unread={unread[item.id]} href={caseThreadHref(prefix, caseTypeOf(item), item.id)} record={[item.yourRef, item.number].filter(Boolean).join(' · ')} />
}
