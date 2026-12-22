'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useT } from '../../i18n/provider'
import { dayOf } from '../../record-thread/parts/time'
import type { ChatPanelApi } from '../index'
import { rowTimeOf, type ChatTab, type ChatTarget } from '../model'
import { CHAT_PANEL_NS } from '../door'
import type { ChatRowLike } from '../view/ChatRow'
import { CHAT_BRIDGE_NS, roomKey, roomPreview, roomsForTab, roomTarget, roomTitle, type FloorRoom } from './model'

/**
 * Session 5 of the Owner round 2026-12-17 (N24) — the rooms the floor reads, in the office's chat list: "Floor · everybody" of each place
 * and each team's room (GET /chat/floor-rooms), read with the list (the tab, the panel's `refresh`) and drawn among the chats by their time. A room nobody wrote in yet has no
 * record: the first press makes it (POST /chat/floor-rooms), then it opens. Empty without the office's floor routes or their right.
 */
export interface RoomRow extends ChatRowLike {
  readonly room: FloorRoom
  /** Its last message's time (the list puts it among the chats). */
  readonly at: string | null
}

export function useFloorRooms(api: ChatPanelApi, tab: ChatTab, refresh: number, onOpen: ((chat: ChatTarget) => void) | null): { readonly rows: readonly RoomRow[]; readonly open: (row: RoomRow) => void; readonly failed: boolean; readonly offered: boolean } {
  const t = useT(CHAT_BRIDGE_NS)
  const panelT = useT(CHAT_PANEL_NS)
  const locale = useLocale()
  const floor = api.floor
  const floorRef = useRef(floor)
  floorRef.current = floor
  const on = floor !== undefined && onOpen !== null && tab !== 'ORDERS'
  const [rooms, setRooms] = useState<readonly FloorRoom[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!on) return
    const control = new AbortController()
    floorRef.current
      ?.rooms(control.signal)
      .then((answer) => setRooms(answer.rooms))
      .catch(() => undefined) // no right to the floor's rooms, or an older API: the list is the chats alone
    return () => control.abort()
  }, [on, tab, refresh])
  const manySites = useMemo(() => new Set(rooms.map((room) => room.site.id)).size > 1, [rooms])
  const today = dayOf(new Date())
  const rows = useMemo(
    () =>
      on
        ? roomsForTab(rooms, tab).map(
            (room): RoomRow => ({
              key: roomKey(room),
              title: roomTitle(room, manySites, t),
              time: rowTimeOf(room.lastAt, { t: panelT, locale, today }),
              timeOn: room.unread > 0,
              preview: roomPreview(room.last, t),
              unread: room.unread,
              picture: null,
              room,
              ref: '',
              at: room.lastAt,
            }),
          )
        : [],
    [on, rooms, tab, manySites, t, panelT, locale, today],
  )
  const open = useCallback(
    (row: RoomRow) => {
      const { room } = row
      setFailed(false)
      if (room.recordId) return onOpen?.(roomTarget(room, room.recordId, row.title))
      floorRef.current
        ?.openRoom(room.team ? { teamId: room.team.id } : { siteId: room.site.id })
        .then((answer) => onOpen?.(roomTarget(room, answer.recordId, row.title)))
        .catch(() => setFailed(true))
    },
    [onOpen],
  )
  return { rows, open, failed, offered: rooms.length > 0 }
}
