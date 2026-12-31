'use client'

import { useEffect, useMemo, useState } from 'react'
import { readUnreadWith } from '../../../lib/last-message-cell/api'
import { useUnread } from '../../../lib/last-message-cell/use-unread'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useLiveBus } from '../../../shell/live/use-live'
import { useOfficeChatApi } from '../chat-panel/state'
import type { FrameRecord } from './model'
import { FirstRead, useFirstReads } from '../../../lib/stand-still/FirstRead'

export interface ClosedChatCountProps {
  /** The page's own record, whose conversation is closed. */
  readonly record: FrameRecord
  readonly onCount: (count: number) => void
}

/**
 * "Chat · 2 new" while the conversation is closed: the reader's own count of the page's record, by ONE small question (POST /threads/unread),
 * again on a live message of that record and after a break. The conversation itself is built when somebody opens it, and then it counts.
 * Draws nothing (while it asks for the first time, the mark that the head waits for it); asks nothing outside the office's chat panel (a design case, a unit render) or for who may not read conversations.
 */
export function ClosedChatCount(props: ClosedChatCountProps) {
  return useOfficeChatApi() ? <Count {...props} /> : null
}

function Count({ record, onCount }: ClosedChatCountProps) {
  const api = useOfficeApi()
  const mayRead = useOfficeSession().permissions.includes('threads.read')
  const [refresh, setRefresh] = useState(0)
  const again = () => setRefresh((n) => n + 1)
  useLiveBus({ onChange: (change) => change.type.startsWith('thread.') && change.fields.recordType === record.type && change.fields.recordId === record.id && again(), onReconnect: again }, mayRead)
  const read = useMemo(() => (mayRead ? readUnreadWith(api) : null), [api, mayRead])
  const rows = useMemo(() => [{ recordType: record.type, id: record.id }], [record.type, record.id])
  const mine = useUnread(read, rows, refresh)[record.id]
  const count = mine?.newCount ?? 0
  useEffect(() => onCount(count), [onCount, count])
  // The button in the head grows with the number.
  return useFirstReads(mayRead && !mine) ? <FirstRead head /> : null
}
