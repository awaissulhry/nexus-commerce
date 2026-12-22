'use client'

import type { ReactNode } from 'react'
import { OverviewCard } from '../../../../../../lib/record-overview/Overview'
import { MessageCard } from '../../../../../../lib/order-message/view/MessageCard'
import type { MessageCardActions, MessageCardModel } from '../../../../../../lib/order-message/model'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { CardInfo } from './FlowParts'

/**
 * N32 (owner round 2026-12-17, Session 3; pictures 01, 02, 05) — "Message from the customer" right under "Where it is now": the ONE
 * message card (lib/order-message) in the office Overview's own card, on the order and on the Draft / Sent page. Reply opens the page's
 * chat at this record (the frame's door; the office's chat panel, or the dock): absent for a reader without the chat right.
 */
export function MessageSection({ model, actions, mayReply, onReply }: { readonly model: MessageCardModel | null; readonly actions: MessageCardActions; readonly mayReply: boolean; /** The page's own chat door, instead of the frame's. */ readonly onReply?: () => void }): ReactNode {
  const frame = useRecordFrame()
  const reply = onReply ?? frame?.showThread
  return (
    <MessageCard
      model={model}
      actions={{ ...actions, ...(mayReply && reply ? { onReply: () => reply() } : {}) }}
      frame={({ title, icon, tag, info, children }) => (
        <OverviewCard
          title={
            <>
              {title} {tag}
            </>
          }
          icon={icon}
          tone="blue"
          aside={<CardInfo title={title}>{info}</CardInfo>}
        >
          {children}
        </OverviewCard>
      )}
    />
  )
}
