'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Bell, CalendarDays, Check, Image as ImageIcon, List, MessageSquare, Pause, Route, Send, Tag as TagIcon, type LucideIcon } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { designerContactApiOf } from '../../../../lib/designer-contact/api'
import { formatDate, formatDayTime } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { OverviewCard } from '../../../../lib/record-overview/Overview'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useLiveBus } from '../../../../shell/live/use-live'
import { isDesigner } from '../../../../lib/session/designer'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { useRecordFrame } from '../../../_shared/record-frame/RecordFrame'
import { CustomerOverrideSlot } from '../../../_shared/customer-override/slot'
import { readPriceState, type PriceState } from '../price/api'
import { giveToDesigner, listDesigners } from '../list/office-sheet/api'
import { NS as SHEET_NS } from '../list/office-sheet/map'
import { GiveDesignerWindow } from '../list/office-sheet/windows/GiveDesignerWindow'
import { giveToCustomersDesigner } from '../record/band/api'
import { flowProblemOf } from '../record/band/model'
import { useFlowWords } from '../record/flow-words'
import { readBeforeWork, remind, type BeforeWork } from './api'
import { confirmNoteOf, nextOf, readyCount, sizesSaid, workLinesOf, type LineAct, type LineFacts, type LineKind } from './model'
import { useBeforeWords } from './words'
import './before-work.css'

export interface BeforeWorkProps {
  readonly requestId: string
  readonly customer: string
  /** Moves when the order was read again: the card reads itself again with it. */
  readonly version: string
  readonly pieces: LineFacts['pieces']
  readonly linesHref: string
  /** The customer is on hold: the place where the hold stands; null: no hold. */
  readonly holdHref: string | null
  /** This reader's doors; null: not theirs. */
  readonly setPrice: (() => void) | null
  readonly look: { readonly held: string | null; readonly onLook: () => void } | null
  /** Something moved here: the page reads the order's people and design again, and moves `version`; the card reads itself again with it. */
  readonly onChanged: () => void
}

/**
 * "Before the work starts" of an order that is not confirmed yet: design, price, pieces and sizes, day. Each line says who has it and since when,
 * and holds the one act of this reader. Nothing here holds the Confirm.
 */
export function BeforeWorkCard(props: BeforeWorkProps) {
  const { requestId, customer, version, pieces, onChanged } = props
  const api = useOfficeApi()
  const { permissions, user } = useOfficeSession()
  const locale = useLocale()
  const w = useBeforeWords()
  const flow = useFlowWords()
  const answer = useRecordFrame()?.showThread ?? null
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [before, setBefore] = useState<BeforeWork | null>(null)
  const [price, setPrice] = useState<PriceState | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<LineAct | null>(null)
  const [picking, setPicking] = useState(false)
  const manage = permissions.includes('orders.manage')
  // A designer who reads only the orders they are on is told nothing of its price.
  const readsPrice = permissions.includes('orders.view')

  const turn = useRef(0)
  const read = useCallback(
    (signal?: AbortSignal) => {
      setFailed(false)
      // Asked again meanwhile: the older answer says nothing any more.
      const mine = ++turn.current
      const newest = () => mine === turn.current
      const lost = () => (signal?.aborted || !newest() ? undefined : setFailed(true))
      readBeforeWork(api, requestId, signal).then((said) => void (newest() && setBefore(said)), lost)
      if (readsPrice) readPriceState(api, { kind: 'REQUEST', recordId: requestId }, signal).then((said) => void (newest() && setPrice(said)), lost)
    },
    [api, requestId, readsPrice],
  )
  useEffect(() => {
    const abort = new AbortController()
    read(abort.signal)
    return () => abort.abort()
  }, [read, version])
  // The design is sent, passed on and taken back in the chat beside this page too: no version of the order says so.
  useLiveBus({
    onChange: (change) => {
      if (/^(thread\.designer_|approval_request\.|portal_order_request\.)/.test(change.type) && (change.fields.requestId === requestId || change.fields.recordId === requestId)) read()
    },
    onReconnect: () => read(),
  })

  const when = (at: string) => formatDayTime(at, { locale })
  const lines = workLinesOf({
    customer,
    me: user.id,
    before,
    price,
    pieces,
    may: { manage, look: props.look !== null, pass: permissions.includes('threads.groups.manageOwn') || permissions.includes('threads.groups.manage'), answer: answer !== null && manage, draws: isDesigner(permissions) },
    when,
    day: (day) => formatDate(`${day}T12:00:00Z`, { locale }),
  })
  const next = nextOf(lines)

  const run = (act: LineAct, work: Promise<unknown>) => {
    setBusy(act)
    work.catch((error: unknown) => toast(flowProblemOf(error, 'design.failed').key === 'design.failed' ? w('said.failed') : flow(flowProblemOf(error, 'design.failed').key), 'danger')).finally(() => setBusy(null))
  }
  const given = (name: string) => {
    toast(w('said.given', { name }), 'success')
    onChanged()
  }
  const reminded = async (what: 'PRICE' | 'DESIGN') => {
    const pressed = Date.now()
    const answer = await remind(api, { kind: 'REQUEST', recordId: requestId }, what)
    const who = answer.who.join(', ')
    toast(Date.parse(answer.at) < pressed - 60_000 ? w('said.remindedAlready', { who, when: when(answer.at) }) : w('said.reminded', { who }), 'success')
  }
  const passOn = async () => {
    const { designer, approvalId } = before!.design
    const port = designerContactApiOf(api)
    const { pass } = await port.show({ type: 'PortalOrderRequest', id: requestId }, { userId: designer!.id, approvalRequestId: approvalId! })
    doneWithUndo({ message: w('said.passed', { name: designer!.name }), undo: async (key) => void (await port.undoPass(pass, key)), undone: w('said.passedBack', { name: designer!.name }), onAnswer: onChanged })
    onChanged()
  }
  const giveOne = async () => {
    const people = await listDesigners(api)
    if (people.length === 0) return void toast(w('said.noDesigner'), 'warning')
    if (people.length > 1) return setPicking(true)
    await giveToDesigner(api, { rows: [{ id: requestId, kind: 'REQUEST' }], userId: people[0]!.id })
    given(people[0]!.name)
  }
  const press: Readonly<Record<Exclude<LineAct, 'lines' | 'fill'>, () => void>> = {
    give: () => run('give', giveToCustomersDesigner(api, { kind: 'REQUEST', id: requestId }).then(() => given(before?.design.giveTo?.name ?? ''))),
    givePick: () => run('givePick', giveOne()),
    look: () => props.look?.onLook(),
    pass: () => run('pass', passOn()),
    answer: () => answer?.(),
    setPrice: () => props.setPrice?.(),
    remindPrice: () => run('remindPrice', reminded('PRICE')),
    remindDesign: () => run('remindDesign', reminded('DESIGN')),
  }

  return (
    <OverviewCard icon={<Route aria-hidden />} tone="blue" title={w('title')} answer={before && (price || !readsPrice) ? w('ready', { done: readyCount(lines), all: lines.length }) : null}>
      {failed ? <p className="fw-bw-note">{w('failed')}</p> : null}
      <ol className="fw-bw">
        {props.holdHref ? (
          <li className="fw-bw-line is-held">
            <span className="fw-bw-mark" aria-hidden>
              <Pause size={14} />
            </span>
            <span className="fw-bw-said">
              <b>{w('hold.title', { customer })}</b>
              <small>{w('hold.sub')}</small>
            </span>
            <span className="fw-bw-acts">
              <Button size="sm" variant="secondary" asChild>
                <Link href={props.holdHref}>{w('hold.act')}</Link>
              </Button>
            </span>
          </li>
        ) : null}
        {!before && !failed ? (
          <li>
            <Skeleton height={56} />
          </li>
        ) : null}
        {lines.map((line, index) => {
          const sub = line.sub ? w(line.sub.key, line.sub.params) : line.kind === 'PIECES' ? sizesSaid(pieces, w) : null
          return (
            <li key={line.kind} className={`fw-bw-line${line.ready ? ' is-ready' : next === line.kind ? ' is-next' : ''}`}>
              <span className="fw-bw-mark" aria-hidden>
                {line.ready ? <Check size={14} /> : index + 1}
              </span>
              <span className="fw-bw-said">
                <b>{w(line.title.key, line.title.params)}</b>
                {sub ? <small>{sub}</small> : null}
              </span>
              <span className="fw-bw-acts">
                {line.decide ? <CustomerOverrideSlot source={{ requestId: line.decide }} customer={customer} layout="row" /> : null}
                {line.acts.map(({ act, words }, at) => {
                  const Icon = ACT_ICON[act]
                  const main = at === 0 && next === line.kind
                  const said = (
                    <>
                      <Icon size={14} aria-hidden /> {w(words.key, words.params)}
                    </>
                  )
                  if (act === 'lines' || act === 'fill')
                    return (
                      <Button key={act} size="sm" variant={main ? 'primary' : 'secondary'} asChild>
                        <Link href={props.linesHref}>{said}</Link>
                      </Button>
                    )
                  return (
                    <Button key={act} size="sm" variant={main ? 'primary' : 'secondary'} heldReason={act === 'look' ? (props.look?.held ?? null) : busy !== null ? w('said.wait') : null} onClick={press[act]}>
                      {said}
                    </Button>
                  )
                })}
              </span>
            </li>
          )
        })}
      </ol>
      <p className="fw-bw-note">{confirmNoteOf(pieces, manage, w)}</p>
      {picking ? (
        <WithMessages namespaces={[SHEET_NS]}>
          <GiveDesignerWindow
            rows={[{ id: requestId, kind: 'REQUEST' }]}
            skipped={0}
            onClose={() => setPicking(false)}
            onDone={(words) => {
              setPicking(false)
              if (words) toast(words, 'success')
              onChanged()
            }}
          />
        </WithMessages>
      ) : null}
    </OverviewCard>
  )
}

const ACT_ICON: Readonly<Record<LineAct, LucideIcon>> = { give: ImageIcon, givePick: ImageIcon, look: Send, pass: Send, answer: MessageSquare, setPrice: TagIcon, remindPrice: Bell, remindDesign: Bell, lines: List, fill: List }
/** The lines' own marks, for a card that shows one line alone (Today). */
export const LINE_ICON: Readonly<Record<LineKind, LucideIcon>> = { DESIGN: ImageIcon, PRICE: TagIcon, PIECES: List, DAY: CalendarDays }
