'use client'

import type { ReactElement } from 'react'
import { MessageSquare } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { useChatPanel } from '../../../lib/record-frame/chat-panel'
import { useChatCount } from './use-chat-count'

/**
 * owr-b-3 (plan § 1 group 2 "Office top bar": Chat + its count; R2 A1; prototype chat.js `chatTopBtn`, v2.css .chatbtn) — the office top
 * bar's Chat: the icon, the word "Chat" and a red count of new messages (S1's read through `useChatCount()`; not read yet: no
 * number, never 0). It opens and closes the office's chat panel (S1's, through the chat-panel context its slot provides): at the record
 * page's record, else the list (the panel decides: `toggle(null)`); pressed while the panel is open. On a phone the word hides
 * (office-shell.css): the icon and the count. BASE file; S1 fills the count and the panel. Where no panel provides the context (the slot's
 * stub, a window page) there is no button: a Chat that opens nothing would be a dead button.
 */
export function OfficeChatButton(): ReactElement | null {
  const t = useT('shell')
  const panel = useChatPanel()
  const count = useChatCount()
  if (!panel) return null
  const shown = count !== null && count > 0 ? (count > 99 ? '99+' : String(count)) : null
  return (
    <Button
      size="sm"
      variant="secondary"
      className="fw-topbar-chat"
      aria-pressed={panel.isOpen}
      aria-controls={panel.panelId}
      aria-label={shown ? t('topbar.chat.labelNew', { count: count ?? 0 }) : t('topbar.chat.label')}
      title={t('topbar.chat.open')}
      onClick={() => panel.toggle(null)}
    >
      <MessageSquare size={16} aria-hidden />
      <span className="fw-topbar-chat-words">{t('topbar.chat.label')}</span>
      {shown ? (
        <span className="fw-topbar-badge" aria-hidden="true">
          {shown}
        </span>
      ) : null}
    </Button>
  )
}
