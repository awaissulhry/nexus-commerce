'use client'

import { MessageSquare } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useChatPanel, type ChatPanelRecord } from '../../../../lib/record-frame/chat-panel'
import { startOnFloor, type FloorStart } from '../../../../lib/record-frame/chat-start'

/**
 * owr-s2-5 step 2 (O5 "Chat" on a desk card; prototype office.js:82, :87 chatBtn; C-O5) — the card's Chat: it opens the office's ONE chat
 * panel AT the card's order (BASE's slot, lib/record-frame/chat-panel.ts `useChatPanel().open`; S1's panel provides it, owr-s1-4). Until
 * S1's panel is mounted there is no panel context: the card draws no Chat (a button that opens nothing would be a dead button) — the
 * place stays calm, as BASE's top bar does. `floor`: beside a worker's question — the box opens on "For the floor", so the answer never
 * goes to the customer by mistake, and to the basket that was asked for (`floor.ask`; null for one who answers no question).
 */
export function DeskChat({ record, words, floor }: { record: ChatPanelRecord; words: string; floor?: FloorStart | undefined }) {
  const panel = useChatPanel()
  if (!panel) return null
  return (
    <Button size="sm" variant="secondary" aria-controls={panel.panelId} onClick={() => {
      if (floor) startOnFloor(record, floor.ask)
      panel.open(record)
    }}>
      <MessageSquare size={14} aria-hidden /> {words}
    </Button>
  )
}
