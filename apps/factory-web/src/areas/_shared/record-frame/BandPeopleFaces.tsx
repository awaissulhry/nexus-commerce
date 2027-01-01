'use client'

import { useState, type ReactElement } from 'react'
import type { ChatPanelApi } from '../../../lib/chat-panel'
import type { ChatKey } from '../../../lib/chat-panel/model'
import { askChatInfo, bandChatOf, PeopleFaces } from '../../../lib/chat-panel/profile'
import { useChatPanel, type ChatPanel } from '../../../lib/record-frame/chat-panel'
import { useLiveChanges } from '../../../record-panels/live'
import { useOfficeChatApi } from '../chat-panel/state'
import type { FrameRecord } from './model'
import { useRecordFrame } from './RecordFrame'
import { readsLists } from '../../../lib/i18n/program-lists'

// The words of the button come with the page: its place stands there from the first moment, else the head of a record took a second line later.
readsLists('chat-profile', 'chat-panel', 'order-life')

/**
 * owr-b-3 SLOT, filled by S1 owr-s1-6 step 6.4 — the band's People faces (plan § 1 group 2 "The ONE record band": back · picture · title ·
 * status · Chat · **People** · ONE main button; prototype chat.js `peopleBtn`, drawn on the ORDER's band only (rec.js:81): up to four
 * faces of the chat's members and "n people", or "Add people"; walk 23, look rows r22 r23). The faces come from S1's ONE people read
 * (owr-s1-1, `GET /chat/threads/:type/:id/people`, through the office chat port of owr-s1-4's host, `useOfficeChatApi`) — the same
 * answer as the chat info's people list, so the band and the chat never disagree; a press opens the ONE chat panel at the record (the
 * frame's `showThread`, BASE item 3) and asks it for that chat's info (`askChatInfo`, cp/profile/bus.ts; app.js:119 `chatPeople`).
 * RecordFrame draws it only where the page passes no `people` part of its own (the office order page keeps S2's `BandPeople` until
 * S2's yes in LF2/shared-asks.md).
 *
 * Draws NOTHING — today's band, node for node — outside the office chat panel's host (a window page, a design case, a
 * unit render without the shell) and for a record whose band has no People in the design (only an order and a request with no order
 * yet). Walls (the server's read): the order wall (#2209) — who may not read the order sees no face; never a floor person. A live thread
 * change of this record (an Add / Take out writes a quiet line) reads the faces again.
 */
export interface BandPeopleFacesProps {
  /** The page's own record (`RecordFrame` `record`): whose chat's people to show. */
  readonly record: FrameRecord
}

export function BandPeopleFaces({ record }: BandPeopleFacesProps): ReactElement | null {
  const panel = useChatPanel()
  const api = useOfficeChatApi()
  const chat = bandChatOf(record)
  if (!panel || !api || !chat) return null
  return <OfficeBandFaces chat={chat} panel={panel} api={api} />
}

function OfficeBandFaces({ chat, panel, api }: { readonly chat: ChatKey; readonly panel: ChatPanel; readonly api: ChatPanelApi }): ReactElement {
  const frame = useRecordFrame()
  const [refresh, setRefresh] = useState(0)
  useLiveChanges({
    onChange: (change) => {
      if (change.type.startsWith('thread.') && change.fields.recordType === chat.recordType && change.fields.recordId === chat.recordId) setRefresh((n) => n + 1)
    },
    onReconnect: () => setRefresh((n) => n + 1),
  })
  return (
    <PeopleFaces
      door="office"
      chat={chat}
      api={api}
      refresh={refresh}
      controls={panel.panelId}
      className="fw-rcf-people"
      onOpen={(ask) => {
        // The panel opens AT the page record (the frame's own label), else at the chat with the label it shows; then its info.
        if (frame?.showThread) frame.showThread()
        else panel.open({ type: chat.recordType, id: chat.recordId, label: panel.showing?.id === chat.recordId ? panel.showing.label : '' })
        askChatInfo(ask.chat, { add: ask.add, opened: true })
      }}
    />
  )
}
