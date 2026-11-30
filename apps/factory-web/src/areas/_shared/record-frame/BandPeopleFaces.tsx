'use client'

import { useMemo, useState, type ReactElement } from 'react'
import { usePathname } from 'next/navigation'
import { browserApi } from '../../../lib/api/browser'
import { chatPanelApiOf } from '../../../lib/chat-panel/api'
import { askChatInfo, bandChatOf, PeopleFaces } from '../../../lib/chat-panel/profile'
import { useChatPanel, type ChatPanel } from '../../../lib/record-frame/chat-panel'
import { useLiveChanges } from '../../../record-panels/live'
import type { ChatKey } from '../../../lib/chat-panel/model'
import type { FrameRecord } from './model'
import { useRecordFrame } from './RecordFrame'

/**
 * owr-b-3 SLOT, filled by S1 owr-s1-6 step 6.4 — the band's People faces (plan § 1 group 2 "The ONE record band": back · picture · title ·
 * status · Chat · **People** · ONE main button; prototype chat.js `peopleBtn`: up to four faces of the chat's members and "n people", or
 * "Add people"; walk 23, look rows r22 r23). The faces come from S1's ONE people read (owr-s1-1, `GET /chat/threads/:type/:id/people`)
 * — the same answer as the chat info's people list, so the band and the chat never disagree; a press opens the ONE chat panel at the
 * record (the frame's `showThread`, BASE item 3) and asks it for that chat's info (`askChatInfo`, cp/profile/bus.ts; app.js:119
 * `chatPeople`). RecordFrame draws it only where the page passes no `people` part of its own (the office order page keeps S2's
 * `BandPeople` until S2's yes in LF2/shared-asks.md).
 *
 * Draws NOTHING — today's band, node for node — without the office's chat panel (the slot's stub context, a window page, the print view,
 * a design case, a unit render without the shell) and for a record whose chat has no people read (only an order and a request with no
 * order yet have one). Walls (the server's read): the order wall (#2209) — who may not read the order sees no face; never a floor person.
 * A live thread change of this record (an Add / Take out writes a quiet line) reads the faces again.
 */
export interface BandPeopleFacesProps {
  /** The page's own record (`RecordFrame` `record`): whose chat's people to show. */
  readonly record: FrameRecord
}

export function BandPeopleFaces({ record }: BandPeopleFacesProps): ReactElement | null {
  const panel = useChatPanel()
  const chat = bandChatOf(record)
  if (!panel || !chat) return null
  return <OfficeBandFaces chat={chat} panel={panel} />
}

/** The company of an office address (`/w/<company>/…`): the `x-factory-company` the office's client sends (lib/session `useOfficeApi`). */
export const companyOfPath = (path: string | null | undefined): string | null => /^\/w\/([^/?#]+)/.exec(path ?? '')?.[1] ?? null

function OfficeBandFaces({ chat, panel }: { readonly chat: ChatKey; readonly panel: ChatPanel }): ReactElement {
  // The office client of the page's company, from the address (never `useOfficeSession`, which throws in a render without the office
  // layout — a unit render that provides a panel but no session must still draw).
  const company = companyOfPath(usePathname())
  const api = useMemo(() => chatPanelApiOf(browserApi({ company }), 'office'), [company])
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
        askChatInfo(ask.chat, { add: ask.add })
      }}
    />
  )
}
