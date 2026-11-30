'use client'

import { MessageSquare } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useChatPanel, type ChatPanelRecord } from '../../../../lib/record-frame/chat-panel'

/**
 * owr-s2-5 step 2 (O5 "Chat" on a desk card; prototype office.js:82, :87 chatBtn; C-O5) — the card's Chat: it opens the office's ONE chat
 * panel AT the card's order (BASE's slot, lib/record-frame/chat-panel.ts `useChatPanel().open`; S1's panel provides it, owr-s1-4). Until
 * S1's panel is mounted there is no panel context: the card draws no Chat (a button that opens nothing would be a dead button) — the
 * place stays calm, as BASE's top bar does.
 */
export function DeskChat({ record, words }: { record: ChatPanelRecord; words: string }) {
  const panel = useChatPanel()
  if (!panel) return null
  return (
    <Button size="sm" variant="secondary" aria-controls={panel.panelId} onClick={() => panel.open(record)}>
      <MessageSquare size={14} aria-hidden /> {words}
    </Button>
  )
}
