'use client'

import { useContext, useState, type ReactElement } from 'react'
import { Factory } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { NewBridge } from '../../../lib/chat-panel/bridge/containers'
import { CHAT_BRIDGE_NS } from '../../../lib/chat-panel/bridge/model'
import { useChatPeopleHost } from '../../../lib/chat-panel/profile'
import { useListsHere } from '../../../lib/i18n/lists'
import { readsLists } from '../../../lib/i18n/program-lists'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useChatPanel } from '../../../lib/record-frame/chat-panel'
import { FirstRead } from '../../../lib/stand-still/FirstRead'
import { WithMessages } from '../../../record-panels/i18n'
import { OfficeChatStateContext } from './state'

// The button's words come with the page: it stands in the head of an order from the first moment, else the head took a line more for it later.
readsLists('chat-bridge')

/**
 * Session 5 of the Owner round 2026-12-17 (N23; pictures office-bridge-new, office-bridge) — "Chat with the floor" on an order's page: the
 * new-chat window opened on this order (or all orders of its customer); the chat it makes opens in the office's ONE chat panel. Drawn only
 * where that panel is (the real office), for a person who may make chats (threads.groups.manageOwn — the server asks it too) and for an
 * order with a customer; else nothing.
 */
export interface FloorChatOrder {
  readonly id: string
  readonly number: string
  /** What the customer calls it ("Knee sliders 2027"); null: the number names it. */
  readonly subject: string | null
  readonly party: { readonly id: string; readonly name: string } | null
}

const CHAT_WORDS = [CHAT_BRIDGE_NS]

export function FloorChatDoor({ order }: { readonly order: FloorChatOrder }): ReactElement | null {
  const state = useContext(OfficeChatStateContext)
  const panel = useChatPanel()
  const host = useChatPeopleHost()
  const [open, setOpen] = useState(false)
  const here = useListsHere(useLocale(), CHAT_WORDS)
  if (!state?.api.floor || !panel || !host.mayMakeGroups || !order.party) return null
  // Its words come a moment later when the order is the first page that is opened, and the head takes a second line for it.
  if (!here && !open) return <FirstRead head />
  return (
    <WithMessages namespaces={CHAT_WORDS}>
      <DoorButton open={open} onPress={() => setOpen(true)} />
      {open ? (
        <NewBridge
          api={state.api}
          start={{ party: order.party, order: { id: order.id, number: order.number, subject: order.subject } }}
          onClose={() => setOpen(false)}
          onOpened={(chat) => {
            setOpen(false)
            state.core.refresh()
            panel.open(chat)
          }}
        />
      ) : null}
    </WithMessages>
  )
}

function DoorButton({ open, onPress }: { readonly open: boolean; readonly onPress: () => void }): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  return (
    <Button size="sm" aria-haspopup="dialog" aria-expanded={open} onClick={onPress}>
      <Factory size={14} aria-hidden /> {t('new.title')}
    </Button>
  )
}
