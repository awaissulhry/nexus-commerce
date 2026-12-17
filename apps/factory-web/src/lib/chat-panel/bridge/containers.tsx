'use client'

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Factory } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../record-panels/i18n'
import { newIdempotencyKey } from '../../api/client'
import { useT } from '../../i18n/provider'
import { useOfficeSession } from '../../session/context'
import { chipsOf, togglePick, type CustomerOption } from '../groups/model'
import type { ChatPanelApi, ChatPeople, ChatSlotProps } from '../index'
import type { ChatTarget, Face } from '../model'
import { useChatNav } from '../nav'
import { peopleChanged, rememberGroupVersion } from '../profile/bus'
import { useChatPeopleHost } from '../profile/host'
import { isAbort } from '../profile/model'
import { bridgeNameOf, bridgeRefusalKey, CHAT_BRIDGE_NS, floorBodyOf, insideFloor, openBodyOf, openHeld, openRefusalKey, pickedFloorOf, shownNameBad, type Bridge, type BridgeStart, type FloorPick, type PickedFloor } from './model'
import { FloorInsideView } from './view/FloorInside'
import { NewBridgeWindow } from './view/NewBridgeWindow'
import './bridge.css'

/**
 * Session 5 of the Owner round 2026-12-17 (N23) — the office's door to a chat with the floor: `NewBridge` holds the new-chat window's
 * state (the pick lists, the names typed, the send) and opens the chat it made; `NewBridgeButton` is its button in the chat panel's list
 * head (all orders of a customer). The order page's button is areas/_shared/chat-panel/FloorChatDoor.tsx. Both only for a person who may
 * make groups (the server asks the same right).
 */

const NAMESPACES: readonly string[] = [CHAT_BRIDGE_NS]

export interface NewBridgeProps {
  readonly api: ChatPanelApi
  readonly start: BridgeStart
  readonly onClose: () => void
  /** The chat is open: show it. */
  readonly onOpened: (chat: ChatTarget) => void
}

export function NewBridge(props: NewBridgeProps): ReactElement {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <NewBridgeContainer {...props} />
    </WithMessages>
  )
}

const NO_START: BridgeStart = { party: null, order: null }

/** The office's "Chat with the floor" in the panel's list head, beside New group. */
export function NewBridgeButton({ door, api }: ChatSlotProps): ReactElement | null {
  const nav = useChatNav()
  const host = useChatPeopleHost()
  const [open, setOpen] = useState(false)
  if (door !== 'office' || !nav || !api.floor || !host.mayMakeGroups) return null
  return (
    <WithMessages namespaces={NAMESPACES}>
      <ListHeadButton pressed={open} onPress={() => setOpen(true)} />
      {open ? (
        <NewBridge
          api={api}
          start={NO_START}
          onClose={() => setOpen(false)}
          onOpened={(chat) => {
            setOpen(false)
            nav.refresh()
            nav.openChat(chat)
          }}
        />
      ) : null}
    </WithMessages>
  )
}

function ListHeadButton({ pressed, onPress }: { readonly pressed: boolean; readonly onPress: () => void }): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  return (
    <Button size="sm" className="fw-cpb-open" aria-haspopup="dialog" aria-expanded={pressed} aria-label={t('new.title')} title={t('new.title')} onClick={onPress}>
      <Factory size={14} aria-hidden />
      <span>{t('new.title')}</span>
    </Button>
  )
}

/** A read of one port that a customer change starts again; null while it reads, 'failed' when it could not. */
function useReading<T>(read: ((signal: AbortSignal) => Promise<T>) | null, key: string): T | null | 'failed' {
  const [answer, setAnswer] = useState<{ readonly key: string; readonly value: T | 'failed' } | null>(null)
  const latest = useRef(read)
  latest.current = read
  const on = read !== null
  useEffect(() => {
    if (!on || !latest.current) return
    const control = new AbortController()
    latest
      .current(control.signal)
      .then((value) => setAnswer({ key, value }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setAnswer({ key, value: 'failed' })
      })
    return () => control.abort()
  }, [on, key])
  return answer && answer.key === key ? answer.value : null
}

const byName = (customers: readonly CustomerOption[]): CustomerOption[] => [...customers].sort((a, b) => a.name.localeCompare(b.name))

function NewBridgeContainer({ api, start, onClose, onOpened }: NewBridgeProps): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  const { toast } = useToast()
  const me = useOfficeSession().user.displayName.trim() || null
  const floorApi = api.floor
  const [chosen, setChosen] = useState<string | null>(null)
  const [about, setAbout] = useState<'order' | 'all'>(start.order ? 'order' : 'all')
  // The name follows what the chat is about until the person types one.
  const [typed, setTyped] = useState<string | null>(null)
  const [picks, setPicks] = useState<readonly string[]>([])
  const [floor, setFloor] = useState<readonly PickedFloor[]>([])
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  // Two presses open ONE chat: the second waits for the first (`sending`, at once — the button says so a moment later), and every press of
  // this window carries its one key, so a press after a lost answer gets the chat that was made.
  const sending = useRef(false)
  const windowKey = useRef('')

  const customers = useReading(start.party ? null : (signal) => (api.customers ? api.customers('', signal).then(byName) : Promise.reject(new Error('no customers read'))), 'customers')
  const party = start.party ?? (Array.isArray(customers) ? (customers.find((one) => one.id === chosen) ?? customers[0] ?? null) : null)
  const pick = useReading<readonly Face[]>(party ? (signal) => api.pickList(party.id, signal).then((answer) => answer.people) : null, party?.id ?? '')
  const floorPick = useReading<readonly FloorPick[]>(party && floorApi ? (signal) => floorApi.pickList(party.id, signal).then((answer) => answer.people) : null, party?.id ?? '')

  // All orders: no customer's name in it — the floor reads the chat's name, and knows a customer by the code only.
  const subject = about === 'order' && start.order ? start.order.subject?.trim() || start.order.number : party ? t('sub.allOrders') : ''
  const name = typed ?? (subject ? bridgeNameOf(subject, t) : '')
  const allowed = useMemo(() => (Array.isArray(pick) ? new Set(chipsOf(pick).map((face) => face.userId as string)) : new Set<string>()), [pick])
  const state = { partyId: party?.id ?? null, name, people: picks.filter((id) => allowed.has(id)), floor, orderId: about === 'order' ? (start.order?.id ?? null) : null, busy }
  const held = openHeld(state)

  const open = () => {
    if (held || !floorApi || sending.current) return
    sending.current = true
    windowKey.current ||= newIdempotencyKey()
    setBusy(true)
    setRefusal(null)
    floorApi
      .open(openBodyOf(state), windowKey.current)
      .then((answer) => {
        const groupId = answer.group.key.recordId
        rememberGroupVersion(groupId, answer.group.version)
        toast(t('new.opened'), 'success')
        onOpened({ type: 'ChatGroup', id: groupId, label: answer.row?.title.groupName ?? name.trim() })
      })
      .catch((error: unknown) => {
        sending.current = false
        setRefusal(openRefusalKey(error))
        setBusy(false)
      })
  }

  return (
    <NewBridgeWindow
      model={{ start, customers: start.party ? [] : customers, party, about, name, pick, picks, me, floorPick, floor, held: held === 'new.busy' ? null : held, busy, refusal }}
      actions={{
        onClose: () => {
          if (!busy) onClose()
        },
        onCustomer: (id) => {
          setChosen(id)
          setPicks([])
          setFloor([])
          setRefusal(null)
        },
        onAbout: setAbout,
        onName: setTyped,
        onPerson: (userId) => setPicks((was) => togglePick(was, userId)),
        onFloorAdd: (person) => setFloor((was) => [...was, pickedFloorOf(person)]),
        onFloorShown: (workerId, shownName) => setFloor((was) => was.map((one) => (one.workerId === workerId ? { ...one, shownName } : one))),
        onFloorOut: (workerId) => setFloor((was) => was.filter((one) => one.workerId !== workerId)),
        onOpen: open,
      }}
    />
  )
}

// ── the chat's info: its floor people (office) ────────────────────────────────────────────────────────────────────────────────

/** Reads a chat's floor people for its info; null: not a chat with the floor, not the office, or no right to the real names. */
export function useFloorInside(api: ChatPanelApi, groupId: string | null, floorChat: ChatPeople['floorChat'] | null): { readonly bridge: Bridge | null; readonly put: (bridge: Bridge) => void } {
  const [bridge, setBridge] = useState<Bridge | null>(null)
  const floorRef = useRef(api.floor)
  floorRef.current = api.floor
  const on = groupId !== null && Boolean(floorChat)
  useEffect(() => {
    if (!on || !groupId || !floorRef.current) return
    const control = new AbortController()
    floorRef.current
      .read(groupId, control.signal)
      .then(setBridge)
      .catch(() => undefined) // no right to the real names: the chat's people stay by their shown names
    return () => control.abort()
  }, [on, groupId])
  return { bridge: bridge && bridge.groupId === groupId ? bridge : null, put: setBridge }
}

export interface FloorInsideProps {
  readonly api: ChatPanelApi
  readonly bridge: Bridge
  readonly mayChange: boolean
  readonly onChanged: (bridge: Bridge) => void
}

export function FloorInside(props: FloorInsideProps): ReactElement {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <FloorInsideContainer {...props} />
    </WithMessages>
  )
}

function FloorInsideContainer({ api, bridge, mayChange, onChanged }: FloorInsideProps): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  const { toast } = useToast()
  const nav = useChatNav()
  const floorApi = api.floor
  const [addOpen, setAddOpen] = useState(false)
  const [picked, setPicked] = useState<readonly PickedFloor[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const pick = useReading<readonly FloorPick[]>(addOpen && floorApi ? (signal) => floorApi.pickList(bridge.partyId, signal).then((answer) => answer.people) : null, bridge.partyId)
  const held = busy !== null ? 'new.busy' : picked.some((person) => shownNameBad(person.shownName)) ? 'new.shownNeeded' : null

  const change = (key: string, run: Promise<Bridge>, done: string, after?: () => void) => {
    setBusy(key)
    setRefusal(null)
    run
      .then((next) => {
        after?.()
        onChanged(next)
        toast(t(done), 'success')
        peopleChanged({ recordType: 'ChatGroup', recordId: bridge.groupId })
        nav?.refresh()
      })
      .catch((error: unknown) => setRefusal(bridgeRefusalKey(error)))
      .finally(() => setBusy(null))
  }

  return (
    <FloorInsideView
      model={{ people: insideFloor(bridge), mayChange: mayChange && floorApi !== undefined, addOpen, pick, picked, held, busy, refusal }}
      actions={{
        onToggleAdd: () => {
          setAddOpen((open) => !open)
          setPicked([])
          setRefusal(null)
        },
        onPick: (person) => setPicked((was) => [...was, pickedFloorOf(person)]),
        onShown: (workerId, shownName) => setPicked((was) => was.map((one) => (one.workerId === workerId ? { ...one, shownName } : one))),
        onUnpick: (workerId) => setPicked((was) => was.filter((one) => one.workerId !== workerId)),
        onAdd: () => {
          if (held || !floorApi || picked.length === 0) return
          change('add', floorApi.add(bridge.groupId, floorBodyOf(picked)), 'info.addedToast', () => {
            setAddOpen(false)
            setPicked([])
          })
        },
        onTakeOut: (memberId) => {
          if (floorApi) change(memberId, floorApi.takeOut(bridge.groupId, memberId), 'info.takenOutToast')
        },
      }}
    />
  )
}
