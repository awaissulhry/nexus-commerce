'use client'

import { useEffect, useMemo, useState } from 'react'
import { RecordThread, type RecordThreadModel } from '../../../lib/record-thread/RecordThread'
import { DockedOfficeThread, type DockedHost } from './DockedOfficeThread'
import { useRecordThread } from './use-record-thread'
import { useThreadReminder } from './use-thread-reminder'
// owr-s1-5 (5.2 – 5.4): the thread's media port (photos inline, voice notes) and the delete windows (the owner's bin, "What it said").
import { ThreadMediaContext } from '../../../lib/record-thread/card/use-thumbnails'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { officeMediaPort, useMessageDelete } from './use-message-delete'
import { isDesigner } from '../../../lib/session/designer'
import { useDesignerWall } from './use-designer-wall'
import { useBroughtMail } from './use-brought-mail'
import { NOT_SHAREABLE_TYPES } from './state'
import { useChatPanel } from '../../../lib/record-frame/chat-panel'
import { beginText } from '../../../lib/record-thread/partner/begun-text'
import type { TalkTarget } from '../../../lib/record-thread/talk/model'
import { NowOrderLine, TalkBeforeLine } from '../../../lib/record-thread/talk/view/Talk'

/**
 * RecordThread in the office: `<OfficeRecordThread record={{ type, id, companyId, siteId }} title recordLabel party />`.
 * - B-TH-212 (v1): Incoming's reading pane (B-TH-217) and the request's full page (B-TH-219); it fills the height its host gives it.
 * - B-TH-300 (`docked`): on a record page inside RecordFrame — the Head with Activity's doors (R-ACT), the files line, the Files view,
 *   the one file viewer and Saved replies join the same feed and box.
 * Each message's menu keeps Remind me (B-W2b-388; tw- W2.2: a row of the menu), and it opens here (the thread's own Remind me;
 * reminders are Home's, home.view); the reader's own follow-up shows as a bell in its message's foot. Office only: the portal draws the partner face (lib/record-thread/partner, the same parts), and check-view-boundaries keeps
 * this file out of every other view.
 */
export function OfficeRecordThread({ goesOn = null, ...host }: OfficeThreadHost & { /** A sent order that is an order now: that order. Its own talk is not there for who was put on the order later; the order's is. */ goesOn?: GoesOn | null }) {
  const [notFound, setNotFound] = useState<string | null>(null)
  const order = goesOn !== null && notFound === host.record.id ? goesOn : null
  return <Thread key={order ? 'order' : 'own'} {...(order ? inOrder(host, order) : host)} {...(goesOn && !order ? { onNotFound: () => setNotFound(host.record.id) } : {})} />
}

type OfficeThreadHost = DockedHost & { docked?: boolean; /* B-TH-271 */ onEmpty?: (empty: boolean) => void }
export interface GoesOn {
  readonly id: string
  readonly number: string
  /** The order's own page: a link to a message there leads there. */
  readonly href: string
}
/** The same place with the order's own chat in it. */
export const inOrder = (host: OfficeThreadHost, order: GoesOn): OfficeThreadHost => ({ ...host, record: { ...host.record, type: 'SalesOrder', id: order.id }, title: order.number, recordLabel: order.number, recordHref: order.href })

function Thread(host: OfficeThreadHost) {
  const { model, actions, base } = useRecordThread(host)
  // ---- B-TH-271 (PL6): a window tells whether the thread is still empty (read, nothing written, no events): an office-only thread
  // with nothing in it folds to a slim "Add a note" column there.
  const feed = model.feed
  const empty = feed.state === 'ready' && feed.messages.length === 0 && feed.events.length === 0 && !feed.more
  const onEmpty = host.onEmpty
  useEffect(() => onEmpty?.(empty), [empty, onEmpty])
  // ---- end B-TH-271
  const remindable = base.held.has('home.view')
  const reminder = useThreadReminder(base.key, host.recordLabel, remindable)
  const shown = useMemo(() => withFollowUps(model, reminder.followUps), [model, reminder.followUps])
  // ---- owr-s1-5: the bin and "What it said" (their windows beside the thread), the media port around it.
  const api = useOfficeApi()
  const session = useOfficeSession()
  const removal = useMessageDelete(api, base, session.user.id)
  const port = useMemo(() => officeMediaPort(api), [api])
  // ---- the designer's wall: what goes through the office on an order's conversation (./use-designer-wall.tsx; nothing on any other record).
  const wall = useDesignerWall({
    api,
    record: base.key,
    recordLabel: host.recordLabel,
    permissions: session.permissions,
    contact: base.server.contact,
    designer: isDesigner(session.permissions),
    offline: base.offline !== null,
    onOpenFile: actions.onOpenFile,
    messages: feed.messages,
    onThread: () => void base.loadThread(),
  })
  // A mail that the customer wrote to a mailbox the app does not read: put in by hand, by whoever may answer them here.
  const party = host.party ?? null
  const brought = useBroughtMail({ api, record: base.key, party, partyHref: party && base.held.has('parties.view') ? `${base.prefix}/${/^(Purchase|Supplier)/.test(base.key.type) ? 'purchasing/suppliers' : 'sales/customers'}/${encodeURIComponent(party.id)}` : null, companyId: host.record.companyId ?? session.company?.id ?? null, onDone: () => void base.loadThread() })
  const bringsMail = party !== null && base.can.post && base.closed === null && base.offline === null && !base.server.now && !NOT_SHAREABLE_TYPES.has(base.key.type) && (!isDesigner(session.permissions) || base.server.contact === 'WRITE')
  const told = useMemo(() => withWords(shown, wall.wordsOf), [shown, wall.wordsOf])
  const withDelete = { ...actions, onDelete: removal.onDelete, onWhatItSaid: removal.onWhatItSaid, ...(bringsMail ? { onTheirMail: brought.open } : {}), ...(wall.moreOf && !base.server.now ? { moreOf: wall.moreOf } : {}), ...(wall.noteOf && !base.server.now ? { noteOf: wall.noteOf } : {}) }
  // ---- the talk before the order: a line on top of the order's chat, and the order's door in a sent order's (nothing new is written there).
  const panel = useChatPanel()
  const onTalk = panel ? (talk: TalkTarget) => panel.open(talk) : null
  const { draft } = model.composer
  // Words typed here and not sent go along, as an office note: who reads them is said there, by the person.
  const goesOn = onTalk
    ? (order: TalkTarget) => {
        beginText({ type: order.type, id: order.id, text: draft.body, typed: true })
        if (draft.body !== '') base.letWordsGo()
        onTalk(order)
      }
    : null
  const sealed = base.server.now
  const talk = { line: <TalkBeforeLine before={base.server.before} onOpen={onTalk} />, instead: sealed ? <NowOrderLine now={sealed} unsent={draft.body} files={(model.composer.files ?? []).length} onOpen={goesOn} /> : null }
  const overlays = (
    <>
      {reminder.dialog}
      {removal.dialog}
      {wall.windows}
      {brought.window}
    </>
  )
  return (
    <ThreadMediaContext.Provider value={port}>
      {host.docked ? <DockedOfficeThread host={host} model={told} actions={withDelete} base={base} reminder={{ ...reminder, dialog: overlays }} wall={sealed ? undefined : wall} talk={talk} /> : <RecordThread model={told} actions={withDelete} slots={{ overlays, wall: sealed ? null : wall, talk }} />}
    </ThreadMediaContext.Provider>
  )
}

/** The designer's wall: the note of a design says what is to do with it now, in the reader's language (./use-designer-wall.tsx `wordsOf`). */
function withWords(model: RecordThreadModel, wordsOf: ((messageId: string) => string | null) | undefined): RecordThreadModel {
  if (!wordsOf || model.feed.state !== 'ready') return model
  const messages = model.feed.messages.map((message) => {
    const words = message.deleted ? null : wordsOf(message.id)
    return words === null ? message : { ...message, body: words }
  })
  return { ...model, feed: { ...model.feed, messages } }
}

/** tw- W2.2: the reader's own follow-up on their message — the bell in its foot (reminders are personal: only its sender has one). */
function withFollowUps(model: RecordThreadModel, followUps: ReadonlyMap<string, string>): RecordThreadModel {
  if (followUps.size === 0 || model.feed.state !== 'ready') return model
  const messages = model.feed.messages.map((message) => {
    const at = message.mine ? followUps.get(message.id) : undefined
    return at ? { ...message, followUp: { at } } : message
  })
  return { ...model, feed: { ...model.feed, messages } }
}
