'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { useT } from '../../i18n/provider'
import { usePanelPlace } from '../../record-thread/head/panel-place'
import { dayOf } from '../../record-thread/parts/time'
import { FloorInside, useFloorInside } from '../bridge/containers' // session 5 N23
import { isFloorFaceKey } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { GroupDeleteWindow } from '../delete'
import { ContactMenu } from '../../designer-contact/ContactMenu' // the designer's wall
import { CHAT_PANEL_NS } from '../door'
import { groupNameOf, nameOk } from '../groups/model'
import type { ChatInfoAnswer, ChatPanelApi, ChatPeople, ChatSlotProps, GroupIcon, GroupTone, PersonAnswer } from '../index'
import type { ConversationRow, Face } from '../model'
import { useChatNav } from '../nav'
import { SEARCH_BUILT } from '../search'
import { searchFrom } from '../search/use-chat-search'
import { askChatInfo, groupVersionOf, onPeopleChanged, peopleChanged, rememberGroupVersion, takePendingAdd, type ChatInfoAsk } from './bus'
import { useChatPeopleHost } from './host'
import { candidatesOf, changeRefusalKey, chatKeyText, CHAT_PROFILE_NS, heroOf, isAbort, PROFILE_NAMESPACES, refusalOf, rowWordsOf, sameChat, type MediaItem, type MediaKind } from './model'
import { ChatInfoView, type ChatInfoModel } from './view/ChatInfo'
import { HeroPicture } from './view/FaceTile'
import { PeopleFacesView } from './view/PeopleFaces'
import { PersonProfileView } from './view/PersonProfile'

/**
 * owr-s1-6 — the CONTAINERS of web A's profile slots (cp/slots.ts → ./index.ts; props `ChatSlotProps = { door, chat?, api }`, names final
 * in build/notes/owr-s1-4.md): each reads through the door's port (`api`, web A's `ChatPanelApi`), moves through the panel's navigation
 * (`useChatNav()`), takes the host's extras (./host.tsx), holds the screen's state and draws its pure view. They bring their own words
 * (`chat-profile`, plus the panel's `chat-panel` and `order-life` for the chat's title), so the same part works in the office panel, the
 * portal panel and a design case.
 */

type Read<T> = { readonly state: 'loading' | 'error' | 'ready'; readonly answer: T | null; readonly errorKey: string | null }
const reading = <T,>(): Read<T> => ({ state: 'loading', answer: null, errorKey: null })
const errorKeyOf = (error: unknown, otherwise: string): string => (refusalOf(error) === 'NOT_FOUND' ? 'info.notFound' : otherwise)

/** The latest value of a prop, for effects that must not run again when a host hands a new object with the same meaning. */
function useLatest<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/** Calls `bump` when the host's `refresh` number changes after the first render (the panel's re-read count; never at mount). */
function useOnRefresh(refresh: number, bump: () => void) {
  const seen = useRef(refresh)
  const latest = useLatest(bump)
  useEffect(() => {
    if (refresh === seen.current) return
    seen.current = refresh
    latest.current()
  }, [refresh, latest])
}

/**
 * Two facts of the info read (S1-contract § info, added 2026-11-30; web A's `infoSchema` keeps both): a group's `version` (PATCH and
 * DELETE need it; else the last version this tab saw) and, on the office, the chat's `party` (the pick list's `partyId`).
 */
const versionIn = (answer: ChatInfoAnswer | null): number | null => answer?.version ?? null
const partyIdIn = (answer: ChatInfoAnswer | null): string | null => answer?.party?.id ?? null

// ── the chat info (the panel's view `info`) ─────────────────────────────────────────────────────────────────────────────

export interface ChatInfoProps extends ChatSlotProps {
  /** Bump to read everything again (the live thread change, a reconnect). */
  readonly refresh?: number
  /** It stands beside its chat (the big view). */
  readonly beside?: boolean
}

export function ChatInfo(props: ChatInfoProps) {
  if (!props.chat) return null
  return (
    <WithMessages namespaces={PROFILE_NAMESPACES}>
      <ChatInfoContainer key={chatKeyText(props.chat)} {...props} chat={props.chat} />
    </WithMessages>
  )
}

function ChatInfoContainer({ door, chat, api, refresh = 0, beside = false }: ChatInfoProps & { readonly chat: NonNullable<ChatSlotProps['chat']> }) {
  const t = useT(CHAT_PROFILE_NS)
  const panelT = useT(CHAT_PANEL_NS)
  const life = useT('order-life')
  const nav = useChatNav()
  const place = usePanelPlace()
  const host = useChatPeopleHost()
  const { toast } = useToast()
  const [info, setInfo] = useState<Read<ChatInfoAnswer>>(reading)
  const [people, setPeople] = useState<Read<ChatPeople>>(reading)
  const [version, setVersion] = useState<number | null>(() => (chat.recordType === 'ChatGroup' ? groupVersionOf(chat.recordId) : null))
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(() => takePendingAdd(chat))
  const [pick, setPick] = useState<readonly Face[] | null | 'failed'>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const [rename, setRename] = useState({ open: false, value: '', busy: false })
  const [picEditOpen, setPicEditOpen] = useState(false)
  const [picBusy, setPicBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState<{ key: string; bad: boolean } | null>(null)
  const [tab, setTab] = useState<MediaKind>('PHOTO')
  const [media, setMedia] = useState<{ tab: MediaKind; state: 'loading' | 'error' | 'ready'; items: MediaItem[]; cursor: string | null; loadingMore: boolean }>({ tab: 'PHOTO', state: 'loading', items: [], cursor: null, loadingMore: false })
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({})
  const [tick, setTick] = useState(0)
  const addedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Keyed by the chat (`ChatInfo`): the chat never changes inside. A new port object alone reads nothing again.
  // owr-s1-19 (F41, look r32): and a new chat OBJECT alone reads nothing again either — the panel hands a fresh `{ recordType, recordId }`
  // on every render (ChatPanel `chatKeyOf(shown.chat)`), and the portal frame renders after EVERY answer once the idle clock slides
  // (PortalShell `onCall` → `setIdleEnd`, from a minute after the page's last slide). With `chat` in the reads' deps each answer aborted
  // and re-sent the info, people and media reads: a storm that spent the person's 300 requests a minute (factory-api core/rate-limit.ts)
  // in seconds — 429, "The chat info could not be read.", Try again refused while the storm went on; a fresh browser read it at once.
  // The reads take the chat from this ref, so they run at mount, on Try again and on the panel's refresh only (as PeopleFaces).
  const apiRef = useLatest<ChatPanelApi>(api)
  const chatRef = useLatest(chat)
  const groupId = chat.recordType === 'ChatGroup' ? chat.recordId : null

  // The panel's re-read (a live thread change, a reconnect, a change made here): read everything again.
  useOnRefresh(refresh, () => setTick((n) => n + 1))
  useEffect(
    () => () => {
      if (addedTimer.current) clearTimeout(addedTimer.current)
    },
    [],
  )

  const readInfo = useCallback(
    (signal?: AbortSignal) =>
      apiRef.current
        .info(chatRef.current, signal)
        .then((answer) => {
          setInfo({ state: 'ready', answer, errorKey: null })
          const known = versionIn(answer)
          if (known !== null && groupId) {
            setVersion(known)
            rememberGroupVersion(groupId, known)
          }
        })
        .catch((error: unknown) => {
          if (!isAbort(error)) setInfo({ state: 'error', answer: null, errorKey: errorKeyOf(error, 'info.failed') })
        }),
    [apiRef, chatRef, groupId],
  )
  const readPeople = useCallback(
    (signal?: AbortSignal) =>
      apiRef.current
        .people(chatRef.current, signal)
        .then((answer) => setPeople({ state: 'ready', answer, errorKey: null }))
        .catch((error: unknown) => {
          if (!isAbort(error)) setPeople({ state: 'error', answer: null, errorKey: errorKeyOf(error, 'info.peopleFailed') })
        }),
    [apiRef, chatRef],
  )
  useEffect(() => {
    const control = new AbortController()
    void readInfo(control.signal)
    void readPeople(control.signal)
    return () => control.abort()
  }, [readInfo, readPeople, tick])

  // The group's photo: its small preview (POST …/chat/thumbnails).
  const photoFileId = info.answer?.picture.kind === 'GROUP' ? info.answer.picture.photoFileId : null
  useEffect(() => {
    if (!photoFileId) {
      setPhotoUrl(null)
      return
    }
    const control = new AbortController()
    apiRef.current
      .thumbnails([photoFileId], control.signal)
      .then((answer) => setPhotoUrl(answer.items.find((item) => item.fileId === photoFileId)?.url ?? null))
      .catch(() => setPhotoUrl(null))
    return () => control.abort()
  }, [apiRef, photoFileId])

  // The add box's pick list, read when the box opens: the portal its own; the office the chat's customer's (the info's `party`).
  const partyId = door === 'portal' ? null : partyIdIn(info.answer)
  useEffect(() => {
    if (!addOpen || pick !== null) return
    if (door !== 'portal' && info.state !== 'ready') return
    const control = new AbortController()
    apiRef.current
      .pickList(partyId, control.signal)
      .then((answer) => setPick(answer.people))
      .catch((error: unknown) => {
        if (!isAbort(error)) setPick('failed')
      })
    return () => control.abort()
  }, [addOpen, pick, apiRef, door, partyId, info.state])

  // Photos, files and voice: the tab's first page, and its photos' small previews.
  const readThumbs = useCallback(
    (items: readonly MediaItem[], signal?: AbortSignal) => {
      const ids = items.filter((item) => item.file.locked === undefined).map((item) => item.file.id)
      if (ids.length === 0) return
      apiRef.current
        .thumbnails(ids.slice(0, 60), signal)
        .then((answer) => setThumbs((was) => ({ ...was, ...Object.fromEntries(answer.items.map((item) => [item.fileId, item.url])) })))
        .catch(() => undefined)
    },
    [apiRef],
  )
  useEffect(() => {
    const control = new AbortController()
    // Another tab: "Reading…"; the same tab read again (a refresh): its rows stay until the answer.
    setMedia((was) => (was.tab === tab && was.state === 'ready' ? was : { tab, state: 'loading', items: [], cursor: null, loadingMore: false }))
    apiRef.current
      .media(chatRef.current, { kind: tab }, control.signal)
      .then((page) => {
        setMedia({ tab, state: 'ready', items: [...page.items], cursor: page.nextCursor, loadingMore: false })
        if (tab === 'PHOTO') readThumbs(page.items, control.signal)
      })
      .catch((error: unknown) => {
        if (!isAbort(error)) setMedia((was) => (was.tab === tab && was.state === 'ready' ? was : { tab, state: 'error', items: [], cursor: null, loadingMore: false }))
      })
    return () => control.abort()
  }, [apiRef, chatRef, tab, tick, readThumbs])

  const say = useCallback((key: string) => toast(t(key), 'success'), [toast, t])

  /** A group change (contract § 3 PATCH): the new version is kept, the list reads again, the info reads again. */
  const patch = useCallback(
    async (change: { readonly name?: string; readonly tone?: GroupTone; readonly icon?: GroupIcon; readonly photoFileId?: string | null }) => {
      if (!groupId) return false
      try {
        const answer = await apiRef.current.updateGroup(groupId, { ...change, version: version ?? 0 })
        setVersion(answer.group.version)
        rememberGroupVersion(groupId, answer.group.version)
        setNotice(null)
        nav?.refresh()
        void readInfo()
        return true
      } catch (error) {
        const code = refusalOf(error)
        setNotice({ key: changeRefusalKey(code), bad: true })
        if (code === 'STALE' || code === 'GROUP_DELETED') void readInfo()
        return false
      }
    },
    [groupId, apiRef, version, nav, readInfo],
  )

  const answer = info.answer
  const peopleAnswer = people.answer
  const candidates = useMemo(() => (Array.isArray(pick) ? candidatesOf(pick, peopleAnswer?.people ?? []) : pick), [pick, peopleAnswer])
  const hero = answer ? heroOf(answer, door, peopleAnswer?.people.length ?? null, { t: panelT, life }) : null

  // Session 5 N23: the office reads a chat with the floor's floor people by their real names in a part of their own; the customer (and a
  // reader without that right) keeps them in the list, by the name shown.
  const inside = useFloorInside(api, groupId, peopleAnswer?.floorChat ?? null)
  const listed = inside.bridge ? (peopleAnswer?.people ?? []).filter((person) => !isFloorFaceKey(person.key)) : (peopleAnswer?.people ?? [])

  // The designer's wall: each factory designer of an order's chat with their contact (the read names it for the office alone).
  const wall = api.designer
  const customer = answer?.party ?? null
  const orderOfChat = chat.recordType === 'SalesOrder' || chat.recordType === 'PortalOrderRequest' ? { type: chat.recordType, id: chat.recordId } : null
  const contactOf = wall && customer && orderOfChat
    ? (person: ChatPeople['people'][number]) => {
        const { contact, userId, name } = person
        if (!contact || !userId || !name) return null
        return <ContactMenu api={wall} designer={{ id: userId, name }} party={{ id: customer.id, name: customer.name }} order={orderOfChat} step={contact} mayChange={host.mayMakeGroups} onChanged={() => void readPeople()} />
      }
    : null

  const model: ChatInfoModel = {
    door,
    state: info.state,
    errorKey: info.errorKey,
    info: answer,
    photoUrl,
    // The order's picture as the panel's head draws it (web A's ChatPicture, through the panel place), grown to the hero's 92.
    beside,
    orderPicture: answer?.picture.kind === 'ORDER' ? (place?.picture ?? undefined) : undefined,
    rename,
    picEditOpen,
    picBusy,
    notice,
    people: {
      door,
      kind: answer?.kind ?? peopleAnswer?.kind ?? 'GROUP',
      state: people.state,
      people: listed,
      everybody: peopleAnswer?.everybody ?? false,
      mayAdd: peopleAnswer?.may.addPeople ?? false,
      addOpen,
      candidates,
      busy,
      justAdded,
      problem: door === 'office' && answer?.problem === true,
      peopleByCustomerHref: door === 'office' ? host.peopleByCustomerHref : null,
      ...(contactOf ? { contactOf } : {}),
    },
    ...(inside.bridge ? { floorPart: <FloorInside api={api} bridge={inside.bridge} mayChange={peopleAnswer?.may.addPeople ?? false} onChanged={inside.put} /> } : {}),
    media: {
      door,
      tab,
      counts: answer?.counts ?? { photos: 0, files: 0, voice: 0 },
      // The rows of the tab shown only (a tab just pressed reads first: never the other tab's rows in its place).
      state: media.tab === tab ? media.state : 'loading',
      items: media.tab === tab ? media.items : [],
      more: media.tab === tab && media.cursor !== null,
      loadingMore: media.loadingMore,
      thumbs,
      today: dayOf(new Date()),
    },
    doors: {
      search: SEARCH_BUILT && !!nav,
      openOrder: !!place?.openHref,
      photo: host.uploadGroupPhoto !== null,
    },
  }

  const people0 = peopleAnswer?.people.length ?? answer?.memberCount ?? 0
  const openTarget = { type: chat.recordType, id: chat.recordId, label: hero?.title ?? place?.title ?? '' }
  return (
    <>
      <ChatInfoView
        model={model}
        actions={{
          onBack: () => nav?.back(),
          onClose: () => nav?.close(),
          onReload: () => setTick((n) => n + 1),
          onSearch: () => nav?.openFind(),
          onOpenOrder: () => {
            const href = place?.openHref
            if (!href) return
            if (place?.onNavigate) place.onNavigate(href)
            else window.location.assign(href)
          },
          onDeleteGroup: () => setDeleting(true),
          onPerson: (faceKey) => nav?.openPerson(faceKey),
          onPeopleRetry: () => void readPeople(),
          onToggleAdd: () => {
            setAddOpen((open) => !open)
            setNotice(null)
          },
          onAdd: (userId) => {
            if (busy !== null) return
            setBusy(userId)
            apiRef.current
              .addPerson(chat, userId)
              .then((next) => {
                setPeople({ state: 'ready', answer: next, errorKey: null })
                setJustAdded(userId)
                if (addedTimer.current) clearTimeout(addedTimer.current)
                addedTimer.current = setTimeout(() => setJustAdded(null), 2500)
                setNotice(null)
                say('info.addedToast')
                peopleChanged(chat)
                nav?.refresh()
              })
              .catch((error: unknown) => setNotice({ key: changeRefusalKey(refusalOf(error)), bad: true }))
              .finally(() => setBusy(null))
          },
          onTakeOut: (userId) => {
            if (busy !== null) return
            setBusy(userId)
            apiRef.current
              .removePerson(chat, userId)
              .then((next) => {
                setPeople({ state: 'ready', answer: next, errorKey: null })
                setNotice(null)
                say('info.takenOutToast')
                peopleChanged(chat)
                nav?.refresh()
              })
              .catch((error: unknown) => setNotice({ key: changeRefusalKey(refusalOf(error)), bad: true }))
              .finally(() => setBusy(null))
          },
          onPicEdit: () => setPicEditOpen((open) => !open),
          onRenameOpen: () => setRename({ open: true, value: answer?.title.groupName ?? '', busy: false }),
          onRenameChange: (value) => setRename((was) => ({ ...was, value })),
          onRenameCancel: () => setRename({ open: false, value: '', busy: false }),
          onRenameSave: () => {
            if (rename.busy) return
            if (!nameOk(rename.value)) {
              setNotice({ key: 'info.refused.name', bad: true })
              return
            }
            const name = groupNameOf(rename.value)
            if (name === (answer?.title.groupName ?? '')) {
              setRename({ open: false, value: '', busy: false })
              return
            }
            setRename((was) => ({ ...was, busy: true }))
            void patch({ name }).then((ok) => {
              if (ok) {
                setRename({ open: false, value: '', busy: false })
                say('info.renamed')
              } else setRename((was) => ({ ...was, busy: false }))
            })
          },
          onTone: (tone) => {
            setPicBusy(true)
            void patch({ tone, ...(photoFileId ? { photoFileId: null } : {}) }).finally(() => setPicBusy(false))
          },
          onIcon: (icon) => {
            setPicBusy(true)
            void patch({ icon, ...(photoFileId ? { photoFileId: null } : {}) }).finally(() => setPicBusy(false))
          },
          onPhoto: (file) => {
            const upload = host.uploadGroupPhoto
            if (!groupId || !upload) return
            setPicBusy(true)
            upload(groupId, file)
              .then((fileId) => patch({ photoFileId: fileId }))
              .catch((error: unknown) => setNotice({ key: changeRefusalKey(refusalOf(error) ?? 'GROUP_PHOTO'), bad: true }))
              .finally(() => setPicBusy(false))
          },
          onTab: (kind) => setTab(kind),
          // A photo, file or voice row: the chat (the panel's nav opens a chat, not yet a message in it: build/notes/owr-s1-6.md).
          onOpen: () => nav?.openChat(openTarget),
          onMediaRetry: () => setTick((n) => n + 1),
          onMore: () => {
            if (media.cursor === null || media.loadingMore) return
            setMedia((was) => ({ ...was, loadingMore: true }))
            apiRef.current
              .media(chat, { kind: tab, cursor: media.cursor })
              .then((page) => {
                setMedia((was) => ({ tab: was.tab, state: 'ready', items: [...was.items, ...page.items], cursor: page.nextCursor, loadingMore: false }))
                if (tab === 'PHOTO') readThumbs(page.items)
              })
              .catch(() => setMedia((was) => ({ ...was, loadingMore: false })))
          },
        }}
      />
      {/* owr-s1-7b (mount line 4b): "Delete this group?" (owr-s1-5) — the group's picture, name, messages (owr-s1-9: the info's
          messageCount, "{n} messages · {people}" as chat.js:227-229) and people; DELETE …?version= through the
          door's port; refusals in its words. Deleted: "The group is deleted.", the list reads again and shows (the chat is gone). */}
      <GroupDeleteWindow
        open={deleting && answer?.may.delete === true}
        door={door}
        api={api}
        group={
          deleting && groupId && answer
            ? { id: groupId, version: version ?? 0, name: answer.title.groupName ?? '', picture: <HeroPicture picture={answer.picture} photoUrl={photoUrl} px={40} />, messages: answer.messageCount ?? null, people: people0 }
            : null
        }
        onClose={() => setDeleting(false)}
        onDeleted={() => {
          setDeleting(false)
          toast(panelT('group.deleted'), 'success')
          nav?.refresh()
          // Back to the list (prototype `topicDelete`: the chat closes, the list stays).
          nav?.openList()
        }}
      />
    </>
  )
}

// ── a person's profile (the panel's view `person`) ──────────────────────────────────────────────────────────────────────

export interface PersonProfileProps extends ChatSlotProps {
  /** A Face.key (`u:<userId>`, `factory:<n>`). */
  readonly personKey: string
  /** "All messages of <name>": the list search with `from` = the face's key (owr-s1-7 hands it). Absent: no button (no door to nothing). */
  readonly onFindMessages?: (faceKey: string) => void
}

export function PersonProfile(props: PersonProfileProps) {
  return (
    <WithMessages namespaces={PROFILE_NAMESPACES}>
      <PersonProfileContainer key={props.personKey} {...props} />
    </WithMessages>
  )
}

function PersonProfileContainer({ door, personKey, api, onFindMessages }: PersonProfileProps) {
  const nav = useChatNav()
  const panelT = useT(CHAT_PANEL_NS)
  const life = useT('order-life')
  const [read, setRead] = useState<Read<PersonAnswer>>(reading)
  const [tick, setTick] = useState(0)
  const apiRef = useLatest<ChatPanelApi>(api)
  useEffect(() => {
    const control = new AbortController()
    setRead(reading())
    apiRef.current
      .person(personKey, control.signal)
      .then((answer) => setRead({ state: 'ready', answer, errorKey: null }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setRead({ state: 'error', answer: null, errorKey: errorKeyOf(error, 'person.failed') })
      })
    return () => control.abort()
  }, [apiRef, personKey, tick])
  const openChat = (row: ConversationRow) => nav?.openChat({ type: row.key.recordType, id: row.key.recordId, label: rowWordsOf(row, door, { t: panelT, life }).title })
  // owr-s1-7 (mount line 4): "All messages of <name>" = the list search with this person ("From"), shown in the list (prototype
  // app.js:116 `chatFromWho`). A host may hand its own; a panel without search draws no button.
  const face = read.answer?.face ?? null
  const findFrom =
    onFindMessages ??
    (SEARCH_BUILT && nav && face
      ? (faceKey: string) => {
          searchFrom({ key: faceKey, name: face.name ?? faceKey })
          nav.openList()
        }
      : undefined)
  return (
    <PersonProfileView
      model={{ door, state: read.state, errorKey: read.errorKey, answer: read.answer, canFind: !!findFrom }}
      actions={{ onBack: () => nav?.back(), onClose: () => nav?.close(), onReload: () => setTick((n) => n + 1), ...(findFrom ? { onFindMessages: findFrom } : {}), onOpenChat: openChat }}
    />
  )
}

// ── the band's people faces ─────────────────────────────────────────────────────────────────────────────────────────────

export interface PeopleFacesProps extends ChatSlotProps {
  /** The press: the panel opens at the chat's info. Absent: `askChatInfo` (the panel listens, `onChatInfoAsk`). */
  readonly onOpen?: (ask: ChatInfoAsk) => void
  /** The panel's element id (`aria-controls`). */
  readonly controls?: string
  /** Bump to read again (the live thread change, a reconnect). */
  readonly refresh?: number
  /** A wrapper's class (the office band's `fw-rcf-people`), drawn only around the faces: nothing is drawn while they are read. */
  readonly className?: string
}

export function PeopleFaces(props: PeopleFacesProps) {
  if (!props.chat || props.door === 'floor') return null
  return (
    <WithMessages namespaces={PROFILE_NAMESPACES}>
      <PeopleFacesContainer key={chatKeyText(props.chat)} {...props} chat={props.chat} />
    </WithMessages>
  )
}

function PeopleFacesContainer({ door, chat, api, onOpen, controls, refresh = 0, className }: PeopleFacesProps & { readonly chat: NonNullable<ChatSlotProps['chat']> }) {
  const [read, setRead] = useState<Read<ChatPeople>>(reading)
  const [tick, setTick] = useState(0)
  // Keyed by the chat (`PeopleFaces`): the chat never changes inside; a new port object alone reads nothing again.
  const apiRef = useLatest<ChatPanelApi>(api)
  const chatRef = useLatest(chat)
  useOnRefresh(refresh, () => setTick((n) => n + 1))
  // The info's Add / Take out of THIS chat: read again (the band and the chat never disagree).
  useEffect(
    () =>
      onPeopleChanged((changed) => {
        if (sameChat(changed, chatRef.current)) setTick((n) => n + 1)
      }),
    [chatRef],
  )
  useEffect(() => {
    const control = new AbortController()
    apiRef.current
      .people(chatRef.current, control.signal)
      .then((answer) => setRead({ state: 'ready', answer, errorKey: null }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setRead({ state: 'error', answer: null, errorKey: null })
      })
    return () => control.abort()
  }, [apiRef, chatRef, tick])
  const people = read.answer?.people ?? []
  return (
    <PeopleFacesView
      model={{ door, state: read.state, people, mayAdd: read.answer?.may.addPeople ?? false }}
      {...(controls ? { controls } : {})}
      {...(className ? { className } : {})}
      onOpen={() => {
        const ask: ChatInfoAsk = { chat, add: people.length === 0, opened: false }
        if (onOpen) onOpen(ask)
        else askChatInfo(chat, { add: ask.add })
      }}
    />
  )
}
