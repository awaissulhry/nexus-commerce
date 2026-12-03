'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { useT } from '../../i18n/provider'
import type { ChatPanelApi, ChatSlotProps } from '../index'
import type { ConversationRow, Face } from '../model'
import { useChatNav } from '../nav'
import { rememberGroupVersion } from '../profile/bus'
import { useChatPeopleHost } from '../profile/host'
import { isAbort, refusalOf } from '../profile/model'
import { chipsOf, CHAT_GROUPS_NS, groupNameOf, startBody, startHeld, startRefusalKey, togglePick, type CustomerOption } from './model'
import { NewGroupButtonView } from './view/NewGroupButton'
import { NewGroupFormView } from './view/NewGroupForm'

/**
 * owr-s1-6 step 6.1 — the CONTAINERS of web A's groups slots (cp/slots.ts → ./index.ts; names final in build/notes/owr-s1-4.md):
 * `NewGroupButton` in the list head (only for a reader who may make a group: the host's `mayMakeGroups`; it toggles the panel's
 * `newGroup`), `NewGroupForm` under the head while it is pressed. Start → `api.createGroup` (contract § 3) → the panel opens the new
 * group's chat (`nav.openChat`), the list reads again (`onDone`), the toast "The new group is open." (prototype app.js:203 `topicNew`).
 */

const GROUP_NAMESPACES: readonly string[] = [CHAT_GROUPS_NS]

export function NewGroupButton({ door }: ChatSlotProps) {
  const nav = useChatNav()
  const host = useChatPeopleHost()
  if (door === 'floor' || !nav || !host.mayMakeGroups) return null
  return (
    <WithMessages namespaces={GROUP_NAMESPACES}>
      <NewGroupButtonView pressed={nav.newGroup} onPress={() => nav.setNewGroup(!nav.newGroup)} />
    </WithMessages>
  )
}

export interface NewGroupFormProps extends ChatSlotProps {
  readonly onDone: (row?: ConversationRow) => void
}

export function NewGroupForm(props: NewGroupFormProps) {
  if (props.door === 'floor') return null
  return (
    <WithMessages namespaces={GROUP_NAMESPACES}>
      <NewGroupFormContainer {...props} />
    </WithMessages>
  )
}

function useLatest<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

function NewGroupFormContainer({ door, api, onDone }: NewGroupFormProps) {
  const t = useT(CHAT_GROUPS_NS)
  const nav = useChatNav()
  // owr-s1-c5: a portal person who is not the buyer starts a group alone — no pick list read, no "Who is in it?".
  const pickPeople = useChatPeopleHost().mayPickPeople
  const { toast } = useToast()
  const apiRef = useLatest<ChatPanelApi>(api)
  const [customers, setCustomers] = useState<readonly CustomerOption[] | null | 'failed'>(door === 'office' ? null : [])
  const [partyId, setPartyId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [pick, setPick] = useState<readonly Face[] | null | 'failed'>(null)
  const [picks, setPicks] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  // The office's Customer select: today's parties list (the S1 lead's answer 1); the first customer is picked (as the prototype's).
  useEffect(() => {
    if (door !== 'office') return
    const control = new AbortController()
    const read = apiRef.current.customers?.('', control.signal)
    if (!read) {
      setCustomers('failed')
      return
    }
    read
      .then((list) => {
        const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name))
        setCustomers(sorted)
        setPartyId((was) => was ?? sorted[0]?.id ?? null)
      })
      .catch((error: unknown) => {
        if (!isAbort(error)) setCustomers('failed')
      })
    return () => control.abort()
  }, [door, apiRef])

  // The pick list of the chosen customer (the portal: its own people + the factory people for its brand).
  useEffect(() => {
    if (!pickPeople) return
    if (door === 'office' && !partyId) return
    const control = new AbortController()
    setPick(null)
    apiRef.current
      .pickList(door === 'office' ? partyId : null, control.signal)
      .then((answer) => setPick(answer.people))
      .catch((error: unknown) => {
        if (!isAbort(error)) setPick('failed')
      })
    return () => control.abort()
  }, [door, partyId, apiRef, pickPeople])

  const chips = useMemo(() => (Array.isArray(pick) ? chipsOf(pick) : pick), [pick])
  const held = startHeld({ door, partyId, name, busy })

  const start = () => {
    const why = startHeld({ door, partyId, name, busy })
    if (why) {
      if (why !== 'groups.busy') setRefusal(why)
      return
    }
    setBusy(true)
    setRefusal(null)
    const groupName = groupNameOf(name)
    apiRef.current
      .createGroup(startBody({ door, partyId, name, picks, pick: Array.isArray(pick) ? pick : [] }))
      .then((answer) => {
        rememberGroupVersion(answer.group.key.recordId, answer.group.version)
        toast(t('groups.opened'), 'success')
        onDone(answer.row)
        nav?.openChat({ type: 'ChatGroup', id: answer.group.key.recordId, label: groupName })
      })
      .catch((error: unknown) => {
        setRefusal(startRefusalKey(refusalOf(error)))
        setBusy(false)
      })
  }

  return (
    <NewGroupFormView
      model={{ door, customers, partyId, name, chips, picks, held, refusal, pickPeople }}
      actions={{
        onCustomer: (id) => {
          setPartyId(id)
          setPicks([])
          setRefusal(null)
        },
        onName: (value) => {
          setName(value)
          if (refusal) setRefusal(null)
        },
        onToggle: (userId) => setPicks((was) => togglePick(was, userId)),
        onStart: start,
      }}
    />
  )
}
