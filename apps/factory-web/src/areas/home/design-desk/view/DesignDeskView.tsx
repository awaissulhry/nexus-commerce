'use client'

import { ArrowLeftRight, ChevronRight, Factory, Hourglass, Image as ImageIcon, Layers, Mic, MessageCircleQuestion, Play, Printer, ScanLine, Send, Check, Eye, Undo2, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { PictureViewer } from '../../../../lib/record-picture/view/PictureViewer'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { Note } from '../../../../lib/note/Note' // owr-s2-18 (M-19): the design's note, ONE paragraph
import { OfficeCard, OfficeEmpty, OfficeFlag, OfficeTiles, RowCard, RowCards, type OfficeTone } from '../../../../lib/orders-sheet/view/OfficeCards'
import { PlaceScanCodeWindow } from '../../../sales/orders/record/print/PlaceScanCodeWindow'
import { PrintStartWindow } from '../../../sales/orders/record/print/PrintStartWindow'
import type { DeskRead } from '../api'
import { cardPictureOf } from '../../../production/baskets/model'
import { useCellWords } from '../../../../lib/order-cells/words' // owr-s1-f12a: a card's state in the nine words
import { changeAsked, deskJobSubOf, departmentWordsOf, deskAnchorOf, deskAskOf, deskChatOf, deskHrefOf, deskMockupOf, deskTilesOf, basketMockupOf, floorAskOfDeskRow, floorListsOf, floorSubOf, placedOf, waitsForApproval, type DeskAskCode, type DeskMockup, type DeskSection, type DeskTileKey } from '../model'
// owr-s5-f1 (FLOOR finish audit row 1; P fplus.js:176-180): the order page's own doors and window for a floor ask passed to the customer.
import { floorAskDoorOf, type FloorAnswering } from '../../../sales/orders/record/production/floor-asks'
import { FloorAnswerWindow } from '../../../sales/orders/record/view/production/FloorAsks'
import { useFlowWords } from '../../../sales/orders/record/flow-words'
import type { FloorStart } from '../../../../lib/record-frame/chat-start'
import { DeskChat } from './DeskChat'
import { LinkOnce } from '../../../../lib/link-once/LinkOnce' // gh-s1-ask-links
import './design-desk.css'

/** The page's own words (messages/<locale>/design-desk.json). */
export const DESK_NS = 'design-desk'

/**
 * owr-s1-f12b: what an order's card sends at once — the order, its number, its picture and language (the desk read's `send`). owr-s1-r5-3:
 * `record` REQUEST — a Draft / Sent order's card (`orderId` is the request's id); absent: a confirmed order.
 */
export interface DeskSendCard {
  readonly orderId: string
  readonly record?: 'ORDER' | 'REQUEST'
  readonly number: string
  readonly send: { readonly pictureFileId: string; readonly language: 'it' | 'en' }
  /** The customer's name: who gets it (the look before the send says it). */
  readonly customer: string
  /** The designer's wall: the press gives it to the office. */
  readonly toOffice?: boolean
}

export interface DesignDeskModel {
  readonly prefix: string
  readonly companyId: string | null
  /** The read: loading, failed (its words) or ready. */
  readonly read: { readonly status: 'loading' } | { readonly status: 'failed'; readonly problem: string } | { readonly status: 'ready'; readonly value: DeskRead }
  readonly pictures: ReadPictures | null
  /** Place the scan code… (production.print.start, or the designer on his orders). */
  readonly mayPlace: boolean
  /** I take it / Done — tell the worker (production.calls.answer). */
  readonly mayAnswer: boolean
  /** owb-of-lm1: Print and start the work… (production.print.start; the owner's yes for a designer): the tile, the button, the words. */
  readonly mayPrint?: boolean
  /** gh-b-45 (V02-P06#2): the reader holds the price grain (model seesPrices): no note, as it says "You see no price." */
  readonly seesPrices?: boolean
  /** The ask being answered: its words, a write running, a refusal. */
  readonly answer: { readonly callId: string; readonly words: string; readonly busy: boolean; readonly failed: string | null } | null
  /** An ask being taken (its id), a refusal of the last take. */
  readonly taking: string | null
  readonly problem: string | null
  /** gh-s1-ask-links (glitch hunt E1): the design ask's link, once, when no e-mail carried it (the portal task only). */
  readonly linkOnce?: string | null
  /** Place the scan code… open on this order. */
  readonly place: string | null
  /** owb-of-lm1: Print and start the work… open on this order. */
  readonly print?: string | null
  /** owr-s2-5 (O6): the Mockup window open on this order (its picture big); null: closed. */
  readonly mockup?: DeskMockup | null
  /** owr-s2-5 (O4): a "Design not clear" ask being cleared ("It is clear now"), its id. */
  readonly clearing?: string | null
  /** owr-s5-f1: an ask whose "Ask the customer" is on its way (its id). */
  readonly relaying?: string | null
  /** owr-s5-f1: "The customer's answer" window (the order page's FloorAnswerWindow) open on an ask; null: closed. */
  readonly relayAnswer?: FloorAnswering | null
  /** owr-s1-f12b: this reader may send a design for approval (band/model maySendDesign); the order whose send runs (null: none). */
  readonly maySend?: boolean
  readonly sending?: string | null
}

export interface DesignDeskActions {
  onRetry?: () => void
  onTake?: (callId: string) => void
  onAnswerOpen?: (callId: string) => void
  onAnswerWords?: (words: string) => void
  onAnswerSend?: () => void
  onAnswerClose?: () => void
  onPlace?: (orderId: string | null) => void
  /** owb-of-lm1: Print and start the work… open on this order (S3's window). */
  onPrint?: (orderId: string | null) => void
  /** owr-s2-5 (O6): Mockup — the order's picture big; null closes it. */
  onMockup?: (mockup: DeskMockup | null) => void
  /** owr-s2-5 (O4): "It is clear now" on a "Design not clear" ask. */
  onClear?: (callId: string) => void
  /** owr-s5-f1 (P fplus.js:180): "Ask the customer" — the order page's act (its order's chat gets the factory's question). */
  onAskCustomer?: (row: DeskRead['floor'][number]) => void
  /** owr-s5-f1: "Give the answer to the floor…" opens the window; then its words, Give, Cancel. */
  onGiveOpen?: (row: DeskRead['floor'][number]) => void
  onGiveText?: (text: string) => void
  onGiveSend?: () => void
  onGiveClose?: () => void
  /** owr-s1-f12b (OFFICE-ORDERS 45; P core.js:749): "Send the design for approval" at once from an order's card. */
  onSendDesign?: (card: DeskSendCard) => void
  /** The reader's own design that waits for the office: taken back. */
  onTakeBack?: (waits: { readonly passId: string; readonly version: number }) => void
}

/** owr-s5-f1 (P core.js ASK_STATE + fplus.js:50): the chip of each state — asked yellow, works on it blue, with the customer violet. */
const FLOOR_STATE_LOOK: Readonly<Record<DeskRead['floor'][number]['state'], { readonly tone: 'yellow' | 'blue' | 'violet'; readonly icon: LucideIcon }>> = {
  ASKED: { tone: 'yellow', icon: Hourglass },
  TAKEN: { tone: 'blue', icon: Play },
  WITH_CUSTOMER: { tone: 'violet', icon: Send },
}

const TILE_ICON: Readonly<Record<DeskTileKey, typeof Factory>> = { floor: Factory, asked: ImageIcon, change: ArrowLeftRight, approvals: Hourglass, codes: ScanLine, print: Printer }
const TILE_TONE: Readonly<Record<DeskTileKey, OfficeTone>> = { floor: 'red', asked: 'pink', change: 'orange', approvals: 'blue', codes: 'violet', print: 'cyan' }
/** owr-s2-5: each floor ask's icon (prototype core.js ASKS_F: logo image · patch layers · to the patch team send · not clear eye · voice mic). */
const ASK_ICON: Readonly<Record<DeskAskCode, LucideIcon>> = { ASK_LOGO: ImageIcon, ASK_PATCH: Layers, ASK_TO_PATCH: Send, ASK_UNCLEAR: Eye, ASK_OTHER: Mic }

/**
 * owb-of7 step 1, re-faced in owb-of-lm1 (LOOK MATCH: prototype office.js designDesk, exactly) — the Design desk, the designer's first
 * page: the counter tiles FIRST (The floor asks you · Asked for graphics help · A change is asked · Waits for approval · Place the scan
 * code [· Ready for the print]; each a button to its section), the note "Your work: …", then four cards in the prototype's order: The
 * floor asks you (I take it → Done — tell the worker, S5's call acts) · Asked for graphics help (the asked orders, and the designs the
 * customer wants changed; "Send the design for approval" leads to the order, where the band sends it) · Waits for approval · Place the
 * scan code ("n of m placed", Place the scan code… = S3's window; Print and start the work… for one who prints). Row cards with the
 * order's picture; an empty card says it calmly. No price anywhere. Draws its model; fetches nothing.
 *
 * owr-s2-5 (O6, O4, O5 Chat; prototype office.js:73-91): every card says Chat · Mockup · its act, as the prototype — Mockup opens the
 * order's picture big (lib/record-picture PictureViewer, the order's page beside it); Chat opens the office chat panel at the order
 * (DeskChat: drawn only once S1's panel is there). The floor card words each ask ("Logo missing", its icon; never its code) with its
 * basket and order, and draws the floor's "Design not clear" asks as the prototype's red card: Chat · Mockup · "It is clear now".
 */
export function DesignDeskView({ model, actions }: { model: DesignDeskModel; actions?: DesignDeskActions }) {
  const t = useT(DESK_NS)
  const f = useFlowWords() // owr-s5-f1: the order page's words of its two doors
  const cells = useCellWords() // owr-s1-f12a: the nine words of an order's state
  const locale = useLocale()
  const when = (value: string) => formatDateTime(value, { locale })
  if (model.read.status === 'loading') return <Skeleton height={120} />
  if (model.read.status === 'failed')
    return (
      <Banner
        tone="danger"
        title={model.read.problem}
        action={
          <Button size="sm" onClick={() => actions?.onRetry?.()}>
            {t('retry')}
          </Button>
        }
      />
    )
  const read = model.read.value
  const prints = model.mayPrint === true
  const go = (section: DeskSection) => document.getElementById(deskAnchorOf(section))?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  const picture = (id: string, number: string, source: 'order' | 'portalOrder' = 'order') => <RecordPicture source={source} recordId={id} number={number} size="board" read={model.pictures} />
  // The basket a worker asks about: the design of its OWN line (an order's one picture can be another suit).
  const basketPicture = (row: DeskRead['floor'][number]) => {
    const drawn = row.picture ? cardPictureOf(row.basketCode ?? '', row.callId, row.picture) : null
    return row.basketCode ? <RecordPicture source="basket" recordId={row.callId} number={row.basketCode} size="board" picture={drawn?.picture ?? null} held={drawn?.held ?? null} /> : undefined
  }
  // owr-s2-5 (O5, O6): a card's Chat (S1's panel, at the order) and its Mockup (its picture big), before its act.
  const talk = (row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }, number: string, floor?: FloorStart, mockup: DeskMockup | null = deskMockupOf(model.prefix, row, number)) => (
    <>
      <DeskChat record={deskChatOf(row, number)} words={t('chat')} floor={floor} />
      {mockup ? (
        <Button size="sm" variant="secondary" onClick={() => actions?.onMockup?.(mockup)}>
          <ImageIcon size={14} aria-hidden /> {t('mockup')}
        </Button>
      ) : null}
    </>
  )
  const floor = floorListsOf(read)
  // The line under a floor card's title: the basket's number in mono (the prototype's), then the order's number and the time.
  const floorSub = (row: DeskRead['floor'][number], at: string | null) => {
    const rest = floorSubOf({ basketCode: null, label: row.label ?? null, orderNumber: row.orderNumber, department: departmentWordsOf(row.department, locale) }, at)
    return (
      <span className="fw-desk-sub">
        {row.basketCode ? <span className="fw-desk-code">{row.basketCode}</span> : null}
        {row.basketCode && rest ? ' · ' : ''}
        {rest}
      </span>
    )
  }
  const askText = (what: string): string => {
    const code = deskAskOf(what)
    return t(code ? `floor.what.${code}` : 'floor.what.other')
  }
  const askWords = (what: string) => {
    const code = deskAskOf(what)
    const Icon = code ? ASK_ICON[code] : MessageCircleQuestion
    return (
      <span className="fw-desk-what">
        <Icon size={14} aria-hidden /> {askText(what)}
      </span>
    )
  }
  // Chat beside a question answers it, for one who may (else it is a plain note for the floor).
  const floorStart = (row: DeskRead['floor'][number]): FloorStart => ({ ask: model.mayAnswer ? { callId: row.callId, basket: row.basketCode, what: askText(row.what) } : null })
  // owr-s5-f1: a floor ask's door, as the order page's FloorAskRows draws it (the same words, icons and rule).
  const floorDoor = (row: DeskRead['floor'][number]) => {
    const ask = floorAskOfDeskRow(row)
    const door = ask ? floorAskDoorOf(ask) : null
    if (door === 'ask')
      return (
        <Button size="sm" variant="secondary" heldReason={model.relaying ? f('owr.floorAsk.busy') : null} onClick={() => actions?.onAskCustomer?.(row)}>
          <Send size={14} aria-hidden /> {f('owr.floorAsk.askCustomer')}
        </Button>
      )
    if (door === 'answer')
      return (
        <Button size="sm" variant="primary" onClick={() => actions?.onGiveOpen?.(row)}>
          <Check size={14} aria-hidden /> {f('owr.floorAsk.giveAnswer')}
        </Button>
      )
    return null
  }
  const subjectOf = (subject: string | null) => subject ?? t('asked.noSubject')
  // owr-s1-f12a (OFFICE-ORDERS 45; P office.js:81): a design card says "customer · N pieces · state" (an older answer: its former line).
  const jobWords = { pieces: (count: number) => t('pieces', { count }), life: (life: string) => cells.life(`life.${life}`) }
  const changes = read.approvals.filter((row) => changeAsked(row.state))
  const waiting = read.approvals.filter((row) => waitsForApproval(row.state))
  const orderHref = (orderId: string) => `${model.prefix}/sales/orders/${encodeURIComponent(orderId)}`
  // owr-s1-f12b (OFFICE-ORDERS 45; P core.js:749 designAsk): the design goes for approval AT ONCE (the order page's ONE send); held with the
  // order page's words while the order has no picture, or while a send runs; an older answer (no send facts) keeps the link to the order.
  // owr-s1-r5-3 (P office.js:84 `send` on every help / change card): a Draft / Sent order's card too (`record` REQUEST: its own page).
  const sendDoor = (card: { readonly orderId: string; readonly record?: 'ORDER' | 'REQUEST'; readonly number: string; readonly send?: DeskSendCard['send'] | null | undefined; readonly toOffice?: boolean | undefined; readonly customer: string; readonly waits?: { readonly passId: string; readonly version: number } | null | undefined }) =>
    !model.maySend ? null : card.waits ? (
      <>
        <OfficeFlag tone="blue" icon={Hourglass}>
          {t('design.waitsOffice')}
        </OfficeFlag>
        <Button size="sm" variant="secondary" heldReason={model.sending ? f('design.busy') : null} onClick={() => card.waits && actions?.onTakeBack?.(card.waits)}>
          <Undo2 size={14} aria-hidden /> {t('design.takeBack')}
        </Button>
      </>
    ) : card.send === undefined ? (
      <Link className="nds-btn sm" href={deskHrefOf(model.prefix, { kind: card.record ?? 'ORDER', id: card.orderId })}>
        <Send size={14} aria-hidden />
        <span>{t(card.toOffice ? 'design.sendOffice' : 'design.look')}</span>
        <ChevronRight size={14} aria-hidden />
      </Link>
    ) : (
      <Button size="sm" variant="secondary" heldReason={card.send === null ? f('design.noPicture') : model.sending ? f('design.busy') : null} onClick={() => card.send && actions?.onSendDesign?.({ orderId: card.orderId, ...(card.record === 'REQUEST' ? { record: 'REQUEST' as const } : {}), number: card.number, send: card.send, customer: card.customer, ...(card.toOffice ? { toOffice: true } : {}) })}>
        <Send size={14} aria-hidden /> {t(card.toOffice ? 'design.sendOffice' : 'design.look')}
      </Button>
    )
  const helped = read.asked.length + changes.length
  // What the floor asks comes first; with nothing asked its card goes last, and the work leads.
  const floorCard = (
    <OfficeCard id={deskAnchorOf('floor')} icon={Factory} tone="red" quiet={read.floor.length === 0} title={t('floor.title')} count={read.floor.length} sub={t('floor.sub')}>
      {read.floor.length === 0 ? (
        <OfficeEmpty>{t('floor.none')}</OfficeEmpty>
      ) : (
        <RowCards>
          {floor.asks.map((row) => (
            <RowCard
              key={row.callId}
              tone={row.state === 'ASKED' ? 'red' : 'blue'}
              picture={basketPicture(row)}
              title={askWords(row.what)}
              sub={floorSub(row, when(row.since))}
              chip={
                <OfficeFlag tone={FLOOR_STATE_LOOK[row.state].tone} icon={FLOOR_STATE_LOOK[row.state].icon}>
                  {t(`floor.state.${row.state}`)}
                </OfficeFlag>
              }
            >
              {row.orderId ? talk({ kind: 'ORDER', id: row.orderId }, row.orderNumber ?? '', floorStart(row), basketMockupOf(model.prefix, row)) : null}
              {model.mayAnswer ? (
                <>
                  {row.state === 'ASKED' ? (
                    <Button size="sm" variant="secondary" heldReason={model.taking ? t('busy') : null} onClick={() => actions?.onTake?.(row.callId)}>
                      <Play size={14} aria-hidden /> {t('floor.take')}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="secondary" onClick={() => actions?.onAnswerOpen?.(row.callId)}>
                    <Check size={14} aria-hidden /> {t('floor.done')}
                  </Button>
                </>
              ) : null}
              {/* owr-s5-f1 (FLOOR finish audit row 1; P fplus.js:180 askCustBtns): the order page's ONE door — Ask the customer, then
                  Give the answer to the floor… (the server's `may`: sales, or the designer on the order). */}
              {floorDoor(row)}
            </RowCard>
          ))}
          {/* owr-s2-5 (O4; prototype office.js:79): the floor's "Design not clear" — a red card, Chat · Mockup · It is clear now. */}
          {floor.unclear.map((row) => (
            <RowCard
              key={row.callId}
              tone="red"
              problem
              picture={basketPicture(row)}
              title={askWords(row.what)}
              sub={floorSub(row, null)}
            >
              {row.orderId ? talk({ kind: 'ORDER', id: row.orderId }, row.orderNumber ?? '', floorStart(row), basketMockupOf(model.prefix, row)) : null}
              {model.mayAnswer ? (
                <Button size="sm" variant="secondary" heldReason={model.clearing ? t('busy') : null} onClick={() => actions?.onClear?.(row.callId)}>
                  <Check size={14} aria-hidden /> {t('floor.clear')}
                </Button>
              ) : null}
            </RowCard>
          ))}
        </RowCards>
      )}
    </OfficeCard>
  )
  return (
    <div className="fw-desk">
      <OfficeTiles
        label={t('tileTip')}
        tiles={deskTilesOf(read, prints).map((tile) => ({ key: tile.key, count: tile.count, label: t(`tile.${tile.key}`), icon: TILE_ICON[tile.key], tone: TILE_TONE[tile.key], title: t('tileTip'), onClick: () => go(tile.to) }))}
      />
      {/* owr-s2-18 (look round 2, M-19; prototype office.js:89 `.note.info`): ONE paragraph — the bold lead, then the rest on its line.
          gh-b-45 (V02-P06#2): only for a reader who sees no price (it says so); one who holds the price grain reads no note. */}
      {model.seesPrices ? null : (
        <Note tone="info" icon={<ImageIcon aria-hidden />} lead={t('intro.lead')}>
          {`${t('intro.body')} ${prints ? t('intro.production') : t('intro.noProduction')}`}
        </Note>
      )}
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      {model.linkOnce ? (
        <Banner tone="warning" title={t('design.linkOnce')}>
          <LinkOnce url={model.linkOnce} />
        </Banner>
      ) : null}

      {read.floor.length > 0 ? floorCard : null}

      <OfficeCard id={deskAnchorOf('asked')} icon={ImageIcon} tone="pink" quiet={helped === 0} title={t('asked.title')} count={helped}>
        {helped === 0 ? (
          <OfficeEmpty>{t('asked.none')}</OfficeEmpty>
        ) : (
          <RowCards>
            {read.asked.map((row) => (
              <RowCard
                key={`${row.kind}:${row.id}`}
                tone="pink"
                picture={picture(row.id, row.number ?? t('asked.newOrder'), row.kind === 'ORDER' ? 'order' : 'portalOrder')}
                href={deskHrefOf(model.prefix, row)}
                title={`${row.number ?? t('asked.newOrder')} · ${subjectOf(row.subject)}`}
                sub={deskJobSubOf(row, jobWords) ?? `${row.party.name} · ${t(`why.${row.why}`)} · ${t('since', { date: when(row.since) })}`}
                chip={
                  <OfficeFlag tone="pink" icon={ImageIcon}>
                    {t('design.help')}
                  </OfficeFlag>
                }
              >
                {talk(row, row.number ?? t('asked.newOrder'))}
                {sendDoor({ orderId: row.id, record: row.kind, number: row.number ?? row.subject ?? '', send: row.send, toOffice: row.toOffice, customer: row.party.name, waits: row.waits }) /* owr-s1-r5-3: a Draft / Sent order's card too (a draft: its subject in the words) */}
              </RowCard>
            ))}
            {changes.map((row) => (
              <RowCard
                key={row.approvalId}
                tone="orange"
                picture={picture(row.orderId, row.number || t('asked.newOrder'), row.record === 'REQUEST' ? 'portalOrder' : 'order')}
                href={deskHrefOf(model.prefix, { kind: row.record ?? 'ORDER', id: row.orderId }) /* owr-s1-r5-3: a Draft / Sent order opens its page */}
                title={`${row.number || t('asked.newOrder')} · ${subjectOf(row.subject)}`}
                sub={[deskJobSubOf(row, jobWords) ?? `${t(`kind.${row.kind}`)} · ${t('sent', { date: when(row.sentAt) })}`, ...(row.change ? [t('design.changeWords', { words: row.change })] : [])].join(' · ')}
                chip={
                  <OfficeFlag tone="orange" icon={ArrowLeftRight}>
                    {t('design.change')}
                  </OfficeFlag>
                }
              >
                {talk({ kind: row.record ?? 'ORDER', id: row.orderId }, row.number || t('asked.newOrder'))}
                {sendDoor({ orderId: row.orderId, record: row.record, number: row.number || (row.subject ?? ''), send: row.send, toOffice: row.toOffice, customer: row.party?.name ?? '', waits: row.waits })}
              </RowCard>
            ))}
          </RowCards>
        )}
      </OfficeCard>

      <OfficeCard id={deskAnchorOf('approvals')} icon={Hourglass} tone="blue" quiet={waiting.length === 0} title={t('approvals.title')} count={waiting.length} sub={t('approvals.sub')}>
        {waiting.length === 0 ? (
          <OfficeEmpty>{t('approvals.none')}</OfficeEmpty>
        ) : (
          <RowCards>
            {waiting.map((row) => (
              <RowCard
                key={row.approvalId}
                tone="blue"
                picture={picture(row.orderId, row.number || t('asked.newOrder'), row.record === 'REQUEST' ? 'portalOrder' : 'order')}
                href={row.record === 'REQUEST' ? deskHrefOf(model.prefix, { kind: 'REQUEST', id: row.orderId }) : `${orderHref(row.orderId)}?tab=changes#confirmation` /* owr-s1-r5-3 */}
                title={`${row.number || t('asked.newOrder')} · ${subjectOf(row.subject)}`}
                sub={deskJobSubOf(row, jobWords) ?? `${t(`kind.${row.kind}`)} · ${t('sent', { date: when(row.sentAt) })}`}
                chip={
                  <OfficeFlag tone="blue" icon={Hourglass}>
                    {t('design.waiting')}
                  </OfficeFlag>
                }
              >
                {talk({ kind: row.record ?? 'ORDER', id: row.orderId }, row.number || t('asked.newOrder'))}
              </RowCard>
            ))}
          </RowCards>
        )}
      </OfficeCard>

      <OfficeCard id={deskAnchorOf('codes')} icon={ScanLine} tone="violet" quiet={!read.codes || read.codes.length === 0} title={t('codes.title')} count={read.codes ? read.codes.length : null} sub={t('codes.sub')}>
        {read.codes === null ? (
          <OfficeEmpty>{t('codes.notYet')}</OfficeEmpty>
        ) : read.codes.length === 0 ? (
          <OfficeEmpty>{t('codes.none')}</OfficeEmpty>
        ) : (
          <RowCards>
            {read.codes.map((row) => {
              const placed = placedOf(row)
              return (
                <RowCard key={row.orderId} tone="violet" picture={picture(row.orderId, row.number)} href={orderHref(row.orderId)} title={`${row.number} · ${subjectOf(row.subject)}`}>
                  {talk({ kind: 'ORDER', id: row.orderId }, row.number)}
                  <OfficeFlag tone={placed.done ? 'emerald' : 'yellow'} icon={placed.done ? Check : ScanLine}>
                    {t('codes.placed', { placed: placed.placed, pages: placed.pages })}
                  </OfficeFlag>
                  {model.mayPlace ? (
                    <Button size="sm" variant="secondary" onClick={() => actions?.onPlace?.(row.orderId)}>
                      <ScanLine size={14} aria-hidden /> {t('codes.place')}
                    </Button>
                  ) : null}
                  {prints ? (
                    <Button size="sm" variant="secondary" onClick={() => actions?.onPrint?.(row.orderId)}>
                      <Printer size={14} aria-hidden /> {t('codes.print')}
                    </Button>
                  ) : null}
                </RowCard>
              )
            })}
          </RowCards>
        )}
      </OfficeCard>
      {read.floor.length === 0 ? floorCard : null}

      {/* Done — tell the worker: one line the worker reads ("An answer for you"), if you want. */}
      <WindowShell
        open={model.answer !== null}
        onClose={() => actions?.onAnswerClose?.()}
        title={t('floor.window')}
        act={model.answer ? { words: t('floor.send'), onAct: () => actions?.onAnswerSend?.(), busy: model.answer.busy } : null}
        closeHeld={model.answer?.busy ? t('busy') : null}
      >
        {model.answer?.failed ? <Banner tone="danger" title={model.answer.failed} /> : null}
        <Field label={t('floor.words')} hint={t('floor.wordsHint')}>
          <Textarea value={model.answer?.words ?? ''} rows={3} maxLength={500} onChange={(event) => actions?.onAnswerWords?.(event.target.value)} />
        </Field>
      </WindowShell>
      {/* S3's windows (the base's stubs, L10): where the scan code sits on each design page · Print and start the work. */}
      {model.companyId ? <PlaceScanCodeWindow open={model.place !== null} onClose={() => actions?.onPlace?.(null)} companyId={model.companyId} orderId={model.place ?? ''} /> : null}
      {model.companyId && prints ? <PrintStartWindow open={(model.print ?? null) !== null} onClose={() => actions?.onPrint?.(null)} companyId={model.companyId} orderId={model.print ?? ''} /> : null}
      {/* owr-s2-5 (O6): Mockup — the order's picture big (lib/record-picture's ONE viewer), the order's page beside it. */}
      {model.mockup ? <PictureViewer source={model.mockup.source} recordId={model.mockup.id} number={model.mockup.number} {...(model.mockup.held ? { picture: null, held: model.mockup.held } : { read: model.pictures })} prefix={model.prefix} recordHref={model.mockup.href} onClose={() => actions?.onMockup?.(null)} /> : null}
      {/* owr-s5-f1 (P fplus.js:177-179 fansModal): "The customer's answer" — the order page's own window, on the desk's ask. */}
      <FloorAnswerWindow
        model={{ asks: { value: [], problem: null }, busy: null, answering: model.relayAnswer ?? null }}
        actions={{ onAskCustomer: () => {}, onAnswerOpen: () => {}, onAnswerText: (text) => actions?.onGiveText?.(text), onAnswerSend: () => actions?.onGiveSend?.(), onAnswerClose: () => actions?.onGiveClose?.(), onRetry: () => {} }}
      />
    </div>
  )
}
