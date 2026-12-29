'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ContactStep } from '@nexus/factory-domain/threads/designer/contact'
import { Banner, useToast } from '@nexus/ui/components'
import { isApiError } from '../../../lib/api/errors'
import type { ApiClient } from '../../../lib/api/client'
import { designerContactApiOf, type OrderRef } from '../../../lib/designer-contact/api'
import { onWallChanged } from '../../../lib/designer-contact/bus'
import { usePutAway } from '../../../lib/designer-contact/put-away'
import { firstNameOf, marksOf, passableTo, saidKey, stripOf, unansweredOf, usualEnd } from '../../../lib/designer-contact/model'
import type { ContactsRead, Pass, PassesRead } from '../../../lib/designer-contact/schemas'
import { PassCards, PassTo, WallBand, WallMarks } from '../../../lib/designer-contact/view/PassCards'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale } from '../../../lib/i18n/provider'
import { useWallWords } from '../../../lib/designer-contact/words'
import type { CardMessage } from '../../../lib/record-thread/card/model'
import type { RowMore } from '../../../lib/record-thread/card/view/MessageRow'
import { newIdempotencyKey } from '../../../lib/api/client'
import { LinkOnce } from '../../../lib/link-once/LinkOnce'
import { useUndo } from '../../../lib/undo/use-undo'
import { useLiveChanges } from '../../../record-panels/live'
import { companyToday } from '../../sales/orders/model'
import { maySendDesign } from '../../sales/orders/record/band/model'
import { withdrawApproval } from '../../../record-panels/approvals/api'
import { useDesignSend } from '../design-look/use-design-send'
import { refusalCode } from './state'

/**
 * The designer's wall on an order's conversation, for the office container (./OfficeRecordThread.tsx): what waits for the office as cards over the
 * writing box, a designer's own things, the band that says who does not read the chat, "Pass to <designer>" on what the customer waits for an answer to (on an older message: a row of its menu) and what was
 * passed on. Reads GET …/designer-passes (nothing for a reader it does not concern) and, for who may open a contact, the order's designers; read
 * again on the live events of the wall and after every press of this tab.
 */

export interface WallHost {
  readonly api: ApiClient
  readonly record: { readonly type: string; readonly id: string }
  readonly recordLabel: string
  readonly permissions: readonly string[]
  /** A factory designer's contact here (the thread's own read); undefined: no designer. */
  readonly contact: ContactStep | undefined
  readonly designer: boolean
  readonly offline: boolean
  readonly onOpenFile: ((fileId: string) => void) | undefined
  /** The conversation as it stands, the oldest first. */
  readonly messages: readonly CardMessage[]
  /** The conversation reads again (a message went, a word was passed on). */
  readonly onThread: () => void
}

export interface DesignerWall {
  readonly band: ReactNode
  readonly cards: ReactNode
  readonly moreOf: ((message: CardMessage) => readonly RowMore[]) | undefined
  readonly noteOf: ((message: CardMessage) => ReactNode) | undefined
  /** The words of a design's note in this reader's language, as the design stands now; null: any other message (its own words). */
  readonly wordsOf: ((messageId: string) => string | null) | undefined
  readonly windows: ReactNode
}

const WALL_EVENTS: readonly string[] = ['thread.designer_waits', 'thread.designer_answered', 'thread.designer_contact', 'approval_request.answered', 'approval_request.withdrawn', 'approval_request.decided_for_party', 'approval_request.reversed', 'approval_request.reversal_undone']
const MAY_OPEN: readonly string[] = ['threads.groups.manageOwn', 'threads.groups.manage']

export function useDesignerWall(host: WallHost): DesignerWall {
  const { api, record, designer, contact } = host
  const t = useWallWords()
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const put = usePutAway()
  const wall = useMemo(() => designerContactApiOf(api), [api])
  const order = useMemo<OrderRef | null>(() => (record.type === 'SalesOrder' || record.type === 'PortalOrderRequest' ? { type: record.type, id: record.id } : null), [record.type, record.id])
  const mayOpen = !designer && MAY_OPEN.some((right) => host.permissions.includes(right))
  const concerned = order !== null && (designer || mayOpen)
  const [read, setRead] = useState<PassesRead | null>(null)
  const [people, setPeople] = useState<ContactsRead | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; words: string; anyway?: boolean } | null>(null)
  const [editing, setEditing] = useState<{ id: string; words: string } | null>(null)
  /** What the person was warned about on a card and sends all the same. */
  const [anyway, setAnyway] = useState<{ id: string; namesNoOtherCustomer?: boolean; sameFileOk?: boolean; pricesInWordsOk?: boolean } | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const thread = useRef(host.onThread)
  thread.current = host.onThread

  const again = useCallback(
    (signal?: AbortSignal) => {
      if (!order || !concerned) return
      const live = () => !signal?.aborted
      wall.passes(order, signal).then((answer) => live() && setRead(answer)).catch(() => undefined)
      if (mayOpen) wall.here(order, signal).then((answer) => live() && setPeople(answer)).catch(() => live() && setPeople(null))
    },
    [wall, order, concerned, mayOpen],
  )
  useEffect(() => {
    setRead(null)
    setPeople(null)
    const control = new AbortController()
    again(control.signal)
    return () => control.abort()
  }, [again])
  const all = useCallback(() => {
    again()
    thread.current()
  }, [again])
  useLiveChanges({ onChange: (change) => (order && WALL_EVENTS.includes(change.type) && (change.fields.recordId === order.id || !change.fields.recordId) ? all() : undefined), onReconnect: () => again() }, concerned)
  useEffect(() => onWallChanged((changed) => (order && changed.id === order.id ? all() : undefined)), [order, all])

  const customer = read?.party?.name ?? people?.party.name ?? ''
  const wordsOf = (error: unknown): string => {
    const issue = isApiError(error) ? error.issues.find((one) => one.words)?.words : undefined
    if (issue) return issue[locale === 'it' ? 'it' : 'en']
    const code = refusalCode(error)
    if (code === 'NAMES_OTHER_CUSTOMER' || code === 'NAMES_A_PRICE') return t(`refusal.${code}`)
    if (code === 'NO_PORTAL' || code === 'SAME_FILE_ASK') return t(`refusal.${code}`, { customer })
    if (code === 'SAME_FILE_HERE') return t('refusal.SAME_FILE_HERE')
    if (isApiError(error) && error.status === 409) return t('refusal.changed')
    return t('refusal.other')
  }
  const run = (pass: Pass, work: () => Promise<unknown>) => {
    if (busy) return
    setBusy(pass.id)
    setProblem(null)
    work()
      .catch((error: unknown) => {
        const code = refusalCode(error)
        const warned = code === 'NAMES_OTHER_CUSTOMER' ? { namesNoOtherCustomer: true } : code === 'SAME_FILE_ASK' ? { sameFileOk: true } : code === 'NAMES_A_PRICE' ? { pricesInWordsOk: true } : null
        if (warned) setAnyway((now) => ({ ...(now?.id === pass.id ? now : {}), id: pass.id, ...warned }))
        setProblem({ id: pass.id, words: wordsOf(error), ...(warned ? { anyway: true } : {}) })
      })
      .finally(() => {
        setBusy(null)
        all()
      })
  }
  /** Done, with the server's own way back. */
  const undoable = (message: string, done: Pass) => doneWithUndo({ message, undo: async (key) => void (await wall.undoPass(done, key)), onAnswer: all })

  const design = useDesignSend({
    api,
    today: companyToday,
    onSent: ({ url }) => {
      toast(t('said.design', { customer }), 'success')
      if (url) setLink(url)
      all()
    },
    onMoved: all,
  })

  const passes = read?.passes ?? []
  // Something of theirs that was not sent stands until they read it: put away with one press, or gone by itself once they wrote again here.
  const wroteAt = designer ? ([...host.messages].reverse().find((message) => message.mine && !message.event)?.at ?? null) : null
  const shown = stripOf(passes, designer ? 'designer' : 'office', new Date(), { wroteAt, away: put.away })
  const marks = useMemo(() => marksOf(read?.passes ?? []), [read])
  const designers = useMemo(() => (people?.designers ?? []).filter((one) => one.works).map((one) => one.user), [people])

  const cards = concerned && order ? (
    <>
      <PassCards
        model={{ reader: designer ? 'designer' : 'office', customer, passes: shown, busy, offline: host.offline, problem, editing, changes: designer ? [] : (read?.changes ?? []) }}
        actions={{
          onPassChange: (change, userId) => {
            if (busy) return
            setBusy(change.requestId)
            setProblem(null)
            wall
              .show(order, { userId, approvalRequestId: change.requestId })
              .then(({ pass }) => undoable(t('said.change', { name: firstNameOf(pass.designer.name) }), pass))
              .catch((error: unknown) => setProblem({ id: change.requestId, words: wordsOf(error) }))
              .finally(() => {
                setBusy(null)
                all()
              })
          },
          ...(host.onOpenFile ? { onOpenFile: host.onOpenFile } : {}),
          onSend: (pass) =>
            run(pass, async () => {
              const { id: _id, ...flags } = anyway?.id === pass.id ? anyway : { id: pass.id }
              void _id
              const words = editing?.id === pass.id ? editing.words.trim() : null
              const { pass: done } = await wall.send(pass, { ...(words !== null && words !== pass.words ? { body: words } : {}), ...flags })
              setEditing(null)
              setAnyway(null)
              undoable(t('said.sent', { customer }), done)
            }),
          onEdit: (edit) => {
            setProblem(null)
            setAnyway(null) // new words are read again
            setEditing(edit)
          },
          onNo: (pass) =>
            run(pass, async () => {
              const { pass: done } = await wall.decline(pass)
              undoable(t('said.no', { name: firstNameOf(pass.designer.name) }), done)
            }),
          onAllow: (pass, step) =>
            run(pass, async () => {
              if (!read?.party) return
              const end = usualEnd({ approved: people?.designApproved === true, today: companyToday() })
              const answer = await wall.set({ userId: pass.designer.id, partyId: read.party.id, order, step, until: end.until, untilDay: end.day || null })
              const { actId } = answer
              if (actId) doneWithUndo({ message: t(saidKey({ step, scope: 'order', until: end.until }), { name: firstNameOf(pass.designer.name), customer, day: end.day ? formatDate(`${end.day}T12:00:00Z`, { locale }) : '' }), undo: async (key) => void (await wall.undo(actId, key)), onAnswer: all })
            }),
          ...(maySendDesign(host.permissions)
            ? {
                onLook: (pass: Pass) => {
                  if (pass.design?.fileId) design.look({ record: { type: order.type, id: order.id }, number: pass.design.number, fileId: pass.design.fileId, others: pass.attachments.map((file) => file.id).filter((id) => id !== pass.design?.fileId), language: pass.design.language, customer, partyId: read?.party?.id ?? null, order: host.recordLabel })
                },
              }
            : {}),
          onTakeBack: (pass) => run(pass, () => wall.takeBack(pass)),
          onPutAway: (pass) => {
            put.putAway(pass.id)
            doneWithUndo({ message: t('said.putAway'), undo: async () => put.bringBack(pass.id) })
          },
        }}
      />
      {link ? (
        <Banner tone="warning" title={t('look.link', { customer })}>
          <LinkOnce url={link} />
        </Banner>
      ) : null}
    </>
  ) : null

  const asked = passes.some((pass) => pass.kind === 'ASK' && pass.state === 'WAITS')
  const ask = () => {
    if (!order || busy) return
    setBusy('ask')
    wall
      .handOver(order, { kind: 'ASK', body: '' }, newIdempotencyKey())
      .then(() => toast(t('said.asked'), 'success'))
      .catch((error: unknown) => toast(wordsOf(error), 'danger'))
      .finally(() => {
        setBusy(null)
        all()
      })
  }
  const band = order && designer && contact && contact !== 'WRITE' && customer ? <WallBand customer={customer} step={contact} asked={asked} busy={busy !== null} onAsk={ask} /> : null

  // Undo of a design that went: the ask is taken back at the customer, and the design waits for our look again.
  const undoDesign = (pass: Pass) => {
    const { approval } = pass
    if (!approval || busy) return
    setBusy(pass.id)
    withdrawApproval(api, approval.requestId, approval.version, null)
      .then(() => toast(t('said.designBack'), 'success'))
      .catch((error: unknown) => toast(wordsOf(error), 'danger'))
      .finally(() => {
        setBusy(null)
        all()
      })
  }
  const notes = useMemo(() => new Map((read?.passes ?? []).flatMap((pass) => (pass.kind === 'DESIGN' && pass.messageId ? [[pass.messageId, t(pass.state === 'WAITS' ? 'mark.note.waits' : 'mark.note.went')] as const] : []))), [read, t])
  const wordsOfNote = useMemo(() => (notes.size === 0 ? undefined : (messageId: string): string | null => notes.get(messageId) ?? null), [notes])
  const passesOn = mayOpen && order !== null && designers.length > 0
  const passMessage = (message: CardMessage, userId: string) => {
    if (busy || !order) return
    setBusy(message.id)
    wall
      .show(order, { userId, messageId: message.id })
      .then(({ pass }) => undoable(t('said.shown', { name: firstNameOf(pass.designer.name) }), pass))
      .catch((error: unknown) => toast(wordsOf(error), 'danger'))
      .finally(() => {
        setBusy(null)
        all()
      })
  }
  const toOf = (message: CardMessage) => (!passesOn || message.kind !== 'theirs' || message.outbox || message.deleted ? [] : passableTo(marks.get(message.id), designers))
  const unanswered = useMemo(() => unansweredOf(host.messages), [host.messages])
  const noteOf = marks.size === 0 && !passesOn ? undefined : (message: CardMessage): ReactNode => {
    const own = marks.get(message.id)
    const to = unanswered.has(message.id) ? toOf(message) : []
    if (!own && to.length === 0) return null
    return (
      <>
        {own ? <WallMarks marks={own} reader={designer ? 'designer' : 'office'} customer={customer} busy={busy !== null} onTakeBack={(pass) => run(pass, () => wall.undoPass(pass, newIdempotencyKey()))} onUndoDesign={undoDesign} /> : null}
        {to.length > 0 ? <PassTo designers={to} busy={busy !== null} onPass={(userId) => passMessage(message, userId)} /> : null}
      </>
    )
  }
  const moreOf = !passesOn ? undefined : (message: CardMessage): readonly RowMore[] =>
    unanswered.has(message.id) ? [] : toOf(message).map((one) => ({ id: `pass-${one.id}`, label: t('act.passTo', { name: firstNameOf(one.name) }), onPick: () => passMessage(message, one.id) }))

  return { band, cards, moreOf, noteOf, wordsOf: wordsOfNote, windows: design.windows }
}
