'use client'

import type { ReactElement } from 'react'
import { chatKeyOf } from '../../../lib/chat-panel/model'
import { PeopleFaces } from '../../../lib/chat-panel/slots'
import { useOfficeChatApi } from '../chat-panel/OfficeChatPanel'
import type { FrameRecord } from './model'

/**
 * owr-b-3 SLOT → owr-s1-4: the band's People faces (plan § 1 group 2 "The ONE record band": back · picture · title · status · Chat ·
 * **People** · ONE main button; prototype chat.js `peopleBtn`). S1 mounts web B's `PeopleFaces` (lib/chat-panel/profile, owr-s1-6: the
 * faces from S1's ONE people read, owr-s1-1; its button opens the chat profile in the panel) at the page's record — only for a record
 * that is a chat (an order, a request, a customer's General) and only inside the office chat panel's host. Until web B builds it the
 * slot's stub draws nothing (the band is today's, node for node). RecordFrame draws it in the band's People place only where the page
 * passes no `people` part of its own.
 */
export interface BandPeopleFacesProps {
  /** The page's own record (`RecordFrame` `record`): whose chat's people to show. */
  readonly record: FrameRecord
}

export function BandPeopleFaces({ record }: BandPeopleFacesProps): ReactElement | null {
  const api = useOfficeChatApi()
  const chat = chatKeyOf(record)
  if (!api || !chat) return null
  return <PeopleFaces door="office" chat={chat} api={api} />
}
