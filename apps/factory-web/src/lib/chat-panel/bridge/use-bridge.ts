'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatPanelApi, ChatPeople } from '../index'
import type { ChatTarget } from '../model'
import { onPeopleChanged } from '../profile/bus'
import type { Bridge } from './schemas'

/**
 * Session 5 of the Owner round 2026-12-17 (N23) — the panel's read of a chat with the floor, both doors: the ONE people read says that a
 * group is one (`floorChat`, with the order the reader knows it by); the office then reads the floor people's real names (GET
 * /chat/bridges/:groupId — a reader without that right keeps the shown names). Null for every other chat and while it reads. Reads again
 * with the panel (`refresh`) and after an add or a take out.
 */
export interface BridgeRead {
  readonly groupId: string
  readonly orderRef: string | null
  readonly people: ChatPeople['people']
  readonly bridge: Bridge | null
}

export function useBridge(target: Pick<ChatTarget, 'type' | 'id'> | null, api: ChatPanelApi, refresh: number): BridgeRead | null {
  const groupId = target?.type === 'ChatGroup' ? target.id : null
  const [read, setRead] = useState<BridgeRead | null>(null)
  const apiRef = useRef(api)
  apiRef.current = api
  const run = useCallback((id: string, signal: AbortSignal) => {
    const port = apiRef.current
    port
      .people({ recordType: 'ChatGroup', recordId: id }, signal)
      .then(async (answer) => {
        if (!answer.floorChat) return setRead((was) => (was?.groupId === id ? null : was))
        const bridge = port.floor ? await port.floor.read(id, signal).catch(() => null) : null
        if (signal.aborted) return
        setRead({ groupId: id, orderRef: answer.floorChat.orderRef, people: answer.people, bridge })
      })
      .catch(() => undefined) // a chat that cannot be read says so itself (the thread); the head keeps the group's words
  }, [])
  useEffect(() => {
    if (!groupId) return
    let control = new AbortController()
    run(groupId, control.signal)
    const off = onPeopleChanged((chat) => {
      if (chat.recordType !== 'ChatGroup' || chat.recordId !== groupId) return
      control.abort()
      control = new AbortController()
      run(groupId, control.signal)
    })
    return () => {
      off()
      control.abort()
    }
  }, [groupId, refresh, run])
  return read && read.groupId === groupId ? read : null
}
