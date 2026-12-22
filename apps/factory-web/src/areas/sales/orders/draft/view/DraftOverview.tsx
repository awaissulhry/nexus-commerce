'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, CalendarDays, Check, Clock, FileText, Hourglass, Image as ImageIcon, Link2, Lock, Mail, Pause, Route, Send, Shirt, Tag as PriceTag, Users, type LucideIcon } from 'lucide-react'
import { materialWords } from '@nexus/factory-domain/sales/orders-sheet/rules' // owr-s2-16b: the ONE sheet's material words (colour + picked choices)
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { draftAsksCountOf, draftAsksYoursOf, type RequestWaitRow } from '../../record/overview/request-waits' // owr-s1-f4d: P's rows (ONE rule)
import { Overview, OverviewCard, OverviewFlow } from '../../../../../lib/record-overview/Overview'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import { SectionCount, type SectionTone } from '../../../../../lib/record-sections/Kit' // owr-s1-fx18: a group's count chip (P rec.js:532 .s2n)
import { useCellWords } from '../../../../../lib/order-cells/words'
import { productRowsOf, rowLabelOf, shipToOptions, stillOpenEntries, type ProductRow } from '../../../../../lib/order-draft/model'
import { MessageSection } from '../../record/view/overview/MessageSection' // N32 (owner round 2026-12-17, Session 3): the message card, for the old text card
import type { OrderPageModel } from '../../record/page/use-order-page'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { useFlowWords } from '../../record/flow-words'
import { linesLeftOut } from '../../../../../lib/mockup-view/where-lines'
import { CardInfo, LinesWhere, PeopleDoors, RestrictDoor, WhereHero } from '../../record/view/overview/FlowParts' // owr-s2-16b: + the card's ⓘ; owr-s2-38: + People's "+ Add people"
import { NoCustomFieldCard } from '../../record/view/overview/FlowParts' // owr-buildc-f6 (row 18): the ONE empty Custom fields card, both pages
import { remakeLinkOf, remakeOfWordsOf } from '../../record/view/overview/FlowParts' // owr-buildc-f5f6s (row 13): the remade order (only with its number)
import { AgreedPricesLinkRow, LinkRow, RemakeLinkRow } from '../../record/view/overview/FlowParts' // owr-buildc-lk1: the ONE Linked row, both pages
import { useRecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame' // owr-s2-38 step 1: the page thread's Followers door
import { useChatPanel } from '../../../../../lib/record-frame/chat-panel' // owr-s2-42 item 3: the office's ONE chat panel (S1's), when there is one
import { askChatInfo } from '../../../../../lib/chat-panel/profile/bus' // owr-s2-42 item 3: the confirmed order's door — the order chat's info (S1's)
import type { ChatKey } from '../../../../../lib/chat-panel/model'
import { designSendKey } from '../../record/band/model' // the designer's wall: to the office, or for the customer's approval
import type { RequestBand } from '../../record/band/api' // owr-s2-16b: the request's followers (O14)
import { RequestPeople } from './RequestPeople' // owr-s2-16b: the People card lists them
import { BandDoorsRow, BandLive } from '../../record/band/view/BandDoors' // owb-of-lm20; owr-s2-27b: + the band's More actions in Order facts
import { CustomerOverrideSlot } from '../../../../_shared/customer-override/slot' // owr-s1-r5-3: "Decide for <customer>…" on the design's row (as the confirmed order's)
import './draft-overview.css'
import '../../record/view/overview/people.css' // FR-12 (R2 #1): the People card's narrow-card rule (its doors wrap inside the card at 390 px)

/**
 * owb-of-lm14 (LOOK MATCH B11; prototype rec.js orderBody for a Sent order, SEED-SO-0108) — a Draft or Sent order on its office page
 * (`/sales/orders/new?draft=`, L3) opens on the order page's Overview, drawn with the same parts, as far as the draft's data goes:
 * "Where it is now" (the picture | the five steps, the next box with Pieces · Promised · Open points, the lines and "Not started"),
 * then Asks & changes (the order waits for your confirmation — ONE door, the band's Confirm the order… window; what is still open),
 * Next dates, Linked records (the customer) and Order facts. Read only: every write of the draft stays on its Lines tab (the draft
 * form, L2/L3). Draws its props; fetches nothing.
 */

const TONE: Partial<Record<OrderLife, SectionTone>> = { DRAFT: 'slate', SENT: 'blue' }

/** owr-s2-27b: the style statuses that have words (`dw.status.*`); another says none. */
const STYLE_STATUS: ReadonlySet<string> = new Set(['DRAFT', 'ACTIVE', 'ARCHIVED'])

/** A row's pieces in words for the lines: the total when known (sizes or a total), else none. */
export function rowPiecesOf(row: Pick<ProductRow, 'pieces'>): number {
  return row.pieces.mode === 'TOTAL' || row.pieces.mode === 'SIZES' ? row.pieces.total : row.pieces.mode === 'PEOPLE' ? row.pieces.people : 0
}

export interface DraftOverviewProps {
  readonly record: DraftRecord
  readonly life: OrderLife
  readonly number: string | null
  readonly customer: { readonly id: string; readonly name: string } | null
  /** N32 (Session 3): the message card right under "Where it is now"; absent: a design case. */
  readonly page?: OrderPageModel | null
  readonly prefix: string
  /** The picture's batch read (null: no picture read on this page). */
  readonly picture: ReadPictures | null
  /**
   * The ONE door: the band's Confirm the order… (null: this reader may not confirm, or nothing to confirm). Next round look fault (row 5):
   * `inBand` false — the band shows another act (the designer's send) — keeps the button on the Asks row; else the row only points to the
   * band's (one Confirm on the page at every width).
   */
  readonly confirm: { readonly held: string | null; readonly onOpen: () => void; readonly inBand?: boolean } | null
  /** The Lines tab's address (the draft form: every write). */
  readonly linesHref: string
  /** owr-s2-16b: the Changes tab's address (Asks & changes › All changes); absent: no door. */
  readonly changesHref?: string
  /** owr-s2-16b (O14): the request's followers (the band's read); null: not read — no People card. */
  readonly people?: NonNullable<RequestBand['people']> | null
  /** owr-s2-27b: the style drafts made from this order (the office read's `styles`, Make style draft…) — rows of Linked records; absent: none. */
  readonly styles?: readonly { readonly id: string; readonly code: string; readonly name: string; readonly status: string }[]
  /** owr-s2-38 step 1 (S2-17): this reader may put people on the order (orders.manage, as the confirmed page's People): "+ Add people". */
  readonly mayAddPeople?: boolean
  /** owr-s2-38 step 1: the people changed in the thread's Followers (an add, a follow, a leave) — the page reads its band again. */
  readonly onPeopleChanged?: () => void
  /**
   * owr-s2-fl2 (full list row 7, the Owner's yes 2026-12-02; prototype rec.js:104 People `!o.design`): the customer's Factory designer
   * already follows it (the band's withDesigner) — "Give the graphics to the designer" is not offered then. Absent: not read (no door).
   */
  readonly withDesigner?: boolean
  /** owr-s2-f1 (finish row 3): "Give the graphics to the designer" — ONE press (to the customer's Factory designer); null: not for this reader. */
  readonly designerGive?: { readonly busy: boolean; readonly problem: string | null; readonly onGive: () => void } | null
  /**
   * owr-s2-fl4 (full list row 10, the Owner's yes 2026-12-02; prototype rec.js:117-118, :81): "Restrict on the floor" / "Open it to the
   * department" in the Order facts head, and On the floor says it — the order's own door (FlowParts RestrictDoor), now on a Draft or Sent
   * order too (POST /sales/order-requests/:id/restrict; carried at Confirm). `now`: by whom and when; null: open. Absent: not read.
   */
  readonly restrict?: { readonly now: { readonly by: string; readonly at: string } | null; readonly may: boolean; readonly busy: boolean; readonly onRestrict: (restricted: boolean) => void } | null
  /**
   * owr-s1-f4d (F4 row 8; P rec.js:499-525): P's rows of Asks & changes (record/overview/request-waits) and the doors the page has; absent
   * (an older caller): today's one row, "The order waits for your confirmation".
   */
  readonly waits?: { readonly rows: readonly RequestWaitRow[]; readonly hrefs: { readonly hold: string | null; readonly sheet: string | null; readonly files: string | null } }
  /**
   * owr-s1-r5-3 (no-stops row 5; P rec.js:505-506, :510): the design rows' doors — "Send the design for approval" (held in words: no
   * picture, a send running; null: not this reader's) and the open request a design waits on ("Decide for <customer>…"); absent: none.
   */
  readonly designDoors?: { readonly send: { readonly held: string | null; readonly onSend: () => void; readonly toOffice?: boolean } | null; readonly waitingId: string | null }
  /**
   * owr-buildc-f6 (row 20; prototype rec.js:112 `money ? … 'Agreed prices ' + S.priceYear`): this reader reads prices (money.price AND
   * pricelists.view — the confirmed page's rule, LinkedCard): Linked records' "Agreed prices <year> ›" (Finance's Agreed prices page).
   */
  readonly agreedPrices?: boolean
}

/**
 * owr-s2-38 step 1 (look round 6 S2-17; prototype rec.js:104 People `mayPeople(o.id) ? sbtn('chatPeople', o.id, 'Add people', 'plus')`):
 * "+ Add people" opens the page thread's Followers through the record frame's door — the confirmed order's People does the same
 * (PeopleCard → `openDoor('followers')`); the add itself is the thread's own command (`POST /threads/PortalOrderRequest/:id/followers`,
 * the RecordFollower rows the band's `people` lists): no new write path. Null: not for this reader, or no frame to open it in.
 */
export function addPeopleOf(may: boolean, frame: Pick<RecordFrameState, 'openDoor' | 'showThread'> | null, chat: ChatKey | null = null): (() => void) | null {
  if (!may || !frame) return null
  // owr-s2-42 (item 3, look round 8 S2-17; prototype rec.js:104 `sbtn('chatPeople', …)` → app.js:119 `chatPeople`): a Sent order whose chat
  // lives in the office's ONE chat panel opens the SAME door as the confirmed order's band (areas/_shared/record-frame/BandPeopleFaces.tsx
  // onOpen): the panel at the page's record (the frame's showThread), then that chat's info with its Add people box open (S1's
  // `askChatInfo`: the members, the customer's and the factory's candidates; the add is S1's people command — no new write path).
  // owr-s2-44 (item 4a, look round 9 S2-17; prototype app.js:119 `chatPeople(key){ … UI.chat.info = true; UI.chat.addp = false; }`): the info
  // opens with its Add people box CLOSED — "N people on this order · + Add people" — the person presses "+ Add people" there.
  const show = frame.showThread
  if (chat && show) {
    return () => {
      show()
      askChatInfo(chat, { opened: true })
    }
  }
  // A Draft (S1's chat reads no draft) or no chat panel (a window page): the page thread's Followers, as before.
  const open = frame.openDoor
  return open ? () => open('followers') : null
}

/**
 * owr-s2-42 (item 3): the order chat the panel shows for this page — a SENT request (S1's chat reads no draft: `chat-reader.ts`), and only
 * where the office's chat panel is (the frame then hosts the page's chat in it: OfficeDraftView passes the frame its `record`). Pure.
 */
export function requestChatOf(request: { readonly id: string; readonly status: string }, panel: boolean): ChatKey | null {
  return panel && request.status === 'SENT' ? { recordType: 'PortalOrderRequest', recordId: request.id } : null
}

/** owr-s2-38 step 1: the thread's follower count MOVED (not its first report): the People card's list is read again. */
export const followersMovedOf = (before: number | null, now: number | null): boolean => before !== null && now !== null && before !== now

/**
 * owr-s2-16b (prototype rec.js:118 Material, the ONE sheet's words): each row's material once (its colour, then each picked choice); null:
 * not decided yet. owr-b-83 (F16, W6): a catalogue row's material is its LEATHER (the server's, as Confirm reads it), never its colour; a
 * row in the customer's own words keeps its words.
 */
export function draftMaterialsOf(rows: readonly (Pick<ProductRow, 'colour' | 'choices'> & Partial<Pick<ProductRow, 'catalogue' | 'leather'>>)[]): (string | null)[] {
  const out: (string | null)[] = []
  for (const row of rows) {
    const words = row.catalogue && row.leather !== undefined ? row.leather : materialWords(row.colour, row.choices)
    if (!out.includes(words)) out.push(words)
  }
  return out
}

export function DraftOverview({ record, page = null, life, number, customer, prefix, picture, confirm, linesHref, changesHref, waits, designDoors, people = null, styles = [], mayAddPeople = false, onPeopleChanged, withDesigner, designerGive = null, restrict = null, agreedPrices = false }: DraftOverviewProps): ReactNode {
  // owr-s2-38 step 1 (S2-17): People's "+ Add people" (the thread's Followers) and, once its count moved, the band read again.
  const frame = useRecordFrame()
  const panel = useChatPanel() // owr-s2-42 item 3
  const addPeople = addPeopleOf(mayAddPeople, frame, requestChatOf(record.request, panel !== null))
  const followers = frame?.followers ?? null
  const seenFollowers = useRef<number | null>(null)
  useEffect(() => {
    const before = seenFollowers.current
    if (followers !== null) seenFollowers.current = followers
    if (followersMovedOf(before, followers)) onPeopleChanged?.()
  }, [followers, onPeopleChanged])
  const { t } = useDraftWords()
  const f = useFlowWords()
  const cells = useCellWords()
  const locale = useLocale()
  const rows = productRowsOf(record.request)
  const open = stillOpenEntries(record.request.stillOpen, rows, t)
  // owr-s1-f4d: P's rows (the page's, else today's one row) — ONE number: the card's count = Open points = the Changes tab's count.
  const waitRows: readonly RequestWaitRow[] = waits?.rows ?? (confirm ? [{ p: 1, kind: 'CONFIRM', on: 'US', words: { ns: 'flow', key: 'lm.draft.waitsConfirm' }, door: 'confirm', mine: true }] : [])
  const waitsOnUs = draftAsksYoursOf(waitRows)
  const count = draftAsksCountOf(waitRows, open.length)
  const onUs = waitRows.filter((row) => row.on === 'US')
  const onCustomer = waitRows.filter((row) => row.on === 'BRAND')
  const day = (value: string | null) => (value ? formatDate(`${value.slice(0, 10)}T12:00:00Z`, { locale }) : null)
  const facts = [
    { label: f('lm.facts.pieces'), value: String(record.request.summary.pieces) },
    { label: f('lm.facts.promised'), value: '—' },
    { label: f('lm.facts.open'), value: String(count) },
  ]
  const materials = draftMaterialsOf(rows) // owr-s2-16b
  // owr-s2-27b (the lead's decision (a): the Sent order's Lines tab draws no draft form any more): the header's facts read here, where the
  // design shows them — the customer's message and files in the message card (N32, Session 3), their PO
  // and the delivery address kept in Order facts (real facts of the order; the design's Delivery is the way).
  // owr-buildc-f5f6s (OFFICE-ORDERS row 13; P ui.js:239-240, rec.js:110): a remake — Linked records' first row; the door only with the office number (the office read gives it to a reader
  // with orders.view over that order; none: no door, no row).
  const remake = remakeLinkOf(prefix, record.request.remakeOf)
  const remakeWords = remakeOfWordsOf(f)
  const shipTo = shipToOptions(record.addresses, record.request.shipToAddressId).find((option) => option.id === record.request.shipToAddressId) ?? null
  const lines = rows.map((row) => ({ id: row.id, name: [rowLabelOf(row, t), row.colour].filter(Boolean).join(' · '), pieces: rowPiecesOf(row), picture: null }))
  return (
    <Overview>
      <OverviewCard lead icon={<Route aria-hidden />} tone={TONE[life] ?? 'slate'} title={f('lm.draft.where')} answer={<b>{cells.life(`life.${life}`)}.</b>} aside={<BandLive /> /* owb-of-lm20: the shell's Live, out of the band */}>
        <WhereHero
          orderId={record.request.id}
          source="portalOrder"
          number={number ?? record.request.id}
          read={picture}
          life={life}
          departments={null}
          facts={facts}
          tone={TONE[life] ?? 'slate'}
          lines={
            <LinesWhere
              lines={lines}
              life={life}
              onAll={
                <Button size="sm" variant="secondary" asChild>
                  <Link href={linesHref}>{linesLeftOut(lines.length) ? f('lm.where.allLinesCount', { count: lines.length }) : f('lm.where.allLines')}</Link>
                </Button>
              }
            />
          }
        />
      </OverviewCard>
      {page ? <MessageSection model={page.message.model} actions={page.message.actions} mayReply={page.mayReply} /> : null}
      <OverviewFlow>
        <OverviewCard
          icon={<ArrowLeftRight aria-hidden />}
          tone={waitsOnUs > 0 ? 'yellow' : count > 0 ? 'blue' : 'slate'}
          count={count}
          title={f('lm.draft.asks')}
          answer={waitsOnUs > 0 ? <b>{f('lm.asks.yours', { count: waitsOnUs })}</b> : count > 0 ? null : f('lm.asks.nothing')}
          aside={
            <>
              {/* owr-s2-16b (look round 2 S2-17; prototype rec.js:107): "All changes" and the card's ⓘ in its head. */}
              {changesHref ? (
                <Button size="sm" variant="secondary" asChild>
                  <Link href={changesHref}>
                    <Clock size={14} aria-hidden /> {f('lm.asks.all')}
                  </Link>
                </Button>
              ) : null}
              <CardInfo title={f('lm.draft.asks')}>{f('owr.info.asks')}</CardInfo>
            </>
          }
        >
          {onUs.length > 0 ? (
            <div className="fw-dov-group">
              <span className="fw-dov-gh">{f('lm.draft.onUs')} <SectionCount count={onUs.length} /></span>
              {onUs.map((row) =>
                row.kind === 'CONFIRM' && confirm ? (
                  <div key={row.kind} className="fw-dov-row is-yours">
                    <Check size={14} aria-hidden />
                    <span className="fw-dov-grow">{f('lm.draft.waitsConfirm')}</span>
                    <Tag tone="info">{f('lm.draft.yourTurn')}</Tag>
                    {/* Next round look fault (row 5): the band's Confirm the order… is the page's one; the row says where it is. */}
                    {confirm.inBand === false ? (
                      <Button size="sm" variant="secondary" heldReason={confirm.held} onClick={confirm.onOpen}>
                        {f('act.confirm')}
                      </Button>
                    ) : (
                      <span className="fw-dov-where">{f('lm.draft.confirmAtTop')}</span>
                    )}
                  </div>
                ) : (
                  <WaitLine key={row.kind} row={row} hrefs={{ ...(waits?.hrefs ?? { hold: null, sheet: null, files: null }), lines: linesHref }} design={designDoors} customer={customer?.name ?? ''} />
                ),
              )}
            </div>
          ) : null}
          {/* owr-s1-f4d (P rec.js:521): what waits on the customer — the lines that still wait for a mockup or the sizes · Open Files. */}
          {onCustomer.length > 0 ? (
            <div className="fw-dov-group">
              <span className="fw-dov-gh">{f('owr.waiting.onCustomer', { customer: customer?.name ?? '' })} <SectionCount count={onCustomer.length} /></span>
              {onCustomer.map((row) => (
                <WaitLine key={row.kind} row={row} hrefs={{ ...(waits?.hrefs ?? { hold: null, sheet: null, files: null }), lines: linesHref }} design={designDoors} customer={customer?.name ?? ''} />
              ))}
            </div>
          ) : null}
          {open.length > 0 ? (
            <div className="fw-dov-group">
              <span className="fw-dov-gh">{f('lm.draft.stillOpen')} <SectionCount count={open.length} /></span>
              {open.map((entry) => (
                <div key={entry.id} className="fw-dov-row">
                  <span className="fw-dov-grow">
                    <b>{entry.label}</b>
                    {entry.what ? `: ${entry.what}` : ''}
                  </span>
                  <Button size="sm" variant="secondary" asChild>
                    <Link href={linesHref}>{f('lm.draft.openLines')}</Link>
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </OverviewCard>
        {/* owr-s2-16b (look round 2 S2-17; prototype rec.js:104): People — the request's followers (office people and the customer's own).
            owr-s2-38 step 1: "+ Add people" in its head for who may (the thread's Followers; see addPeopleOf). */}
        {people ? (
          <OverviewCard
            className="fw-so-people" /* FR-12 (R2 #1): the confirmed order's People card hook, so people.css keeps its doors inside the card */
            icon={<Users aria-hidden />}
            tone="blue"
            count={people.length || null}
            title={f('owr.peopleCard')}
            answer={people.length > 0 ? null : f('lm.people.nobody')}
            aside={
              <>
                {addPeople ? <PeopleDoors onFollowers={addPeople} designer={withDesigner === false /* owr-s2-fl2 row 7: on a Draft or Sent order not yet with the designer (rec.js:104) */} {...(designerGive ? { onGive: designerGive.onGive } : {})} give={designerGive} /> : null}
                <CardInfo title={f('owr.peopleCard')}>{f('owr.info.people')}</CardInfo>
              </>
            }
          >
            {people.length > 0 ? <RequestPeople people={people} /> : null}
          </OverviewCard>
        ) : null}
        <OverviewCard icon={<CalendarDays aria-hidden />} tone="emerald" title={f('lm.draft.dates')} answer={f('lm.dates.none')} aside={<CardInfo title={f('lm.draft.dates')}>{f('owr.info.dates')}</CardInfo>}>
          <dl className="fw-dov-kv">
            <div>
              <dt>{f('lm.draft.wanted')}</dt>
              <dd>{day(record.request.requestedDate) ?? f('lm.draft.notGiven')}</dd>
            </div>
            <div>
              <dt>{f('lm.facts.promised')}</dt>
              <dd>{f('lm.draft.promisedLater')}</dd>
            </div>
          </dl>
        </OverviewCard>
        {remake || customer || styles.length > 0 || agreedPrices ? (
          <OverviewCard icon={<Link2 aria-hidden />} tone="violet" count={(remake ? 1 : 0) + (customer ? 1 : 0) + styles.length + (agreedPrices ? 1 : 0)} title={f('lm.draft.linked')} aside={<CardInfo title={f('lm.draft.linked')}>{f('owr.info.linked')}</CardInfo>}>
            {/* owr-buildc-f5f6s (row 13; prototype rec.js:110): Remake of <number> › — the order this one remakes, first.
                owr-buildc-lk1: every row is the ONE Linked row of both order pages (FlowParts LinkRow; P's .linkrow). */}
            {remake ? <RemakeLinkRow remake={remake} words={remakeWords} /> : null}
            {customer ? (
              <LinkRow icon={Users} href={`${prefix}/sales/customers/${encodeURIComponent(customer.id)}`}>
                {f('lm.draft.customer')} <b>{customer.name}</b>
              </LinkRow>
            ) : null}
            {/* owr-s2-27b: each style draft made from this order (Make style draft… in Order facts' More ▾) — a record of the order, its page. */}
            {styles.map((style) => (
              <LinkRow key={style.id} icon={Shirt} href={`${prefix}/products/styles/${encodeURIComponent(style.id)}`}>
                {t('line.styleDraft', { code: style.code, name: style.name, status: STYLE_STATUS.has(style.status) ? t(`dw.status.${style.status}`) : '' })}
              </LinkRow>
            ))}
            {/* owr-buildc-f6 (row 20; prototype rec.js:112): Agreed prices <year> › — the same door as the confirmed page's (price readers). */}
            {agreedPrices ? <AgreedPricesLinkRow prefix={prefix} /> : null}
          </OverviewCard>
        ) : null}
        {/* owr-s2-16b (look round 2 S2-17; prototype rec.js:117-118): the six facts in the design's two columns — Order · Customer · Pieces ·
            Material · Delivery · On the floor — and the card's ⓘ; the customer's PO kept after them (their words, a real fact of the order).
            owr-s2-38 (S2-17) → owr-s2-fl4 (full list row 10, the Owner's yes 2026-12-02): the design's "Restrict on the floor" in this head
            (rec.js:117) — a Draft / Sent order has its own restriction now (POST /sales/order-requests/:id/restrict, carried at Confirm); On
            the floor says it. */}
        <OverviewCard
          icon={<FileText aria-hidden />}
          tone="slate"
          title={f('lm.draft.facts')}
          // owr-s2-25 (research A4): no Print and no Keyboard line in the head — the design's Order facts head has only its ⓘ (P/rec.js:117).
          // owr-s2-27b (D12): the band's More actions placed here as on the confirmed page (owb-of-lm20) — drawn only when the page gives one
          // (a SENT order's Make style draft…, for who may).
          aside={
            <>
              {restrict?.may ? <RestrictDoor restricted={restrict.now !== null} busy={restrict.busy} onRestrict={restrict.onRestrict} /> : null}
              <BandDoorsRow />
              <CardInfo title={f('lm.draft.facts')}>{f('owr.info.facts')}</CardInfo>
            </>
          }
        >
          {/* owr-s2-38 step 1b (look round 6 S2-17 "Order facts in three columns"; prototype rec.js:118 kv): two by two, as the confirmed page
              (owr-s2-37a's `fw-flow-kv2`, flow-parts.css). */}
          <dl className="fw-flow-kv fw-flow-kv2">
            <div>
              <dt>{f('lm.draft.order')}</dt>
              <dd>{number ?? cells.life('life.DRAFT')}</dd>
            </div>
            <div>
              <dt>{f('lm.draft.customer')}</dt>
              <dd>{customer ? customer.name : '—'}</dd>
            </div>
            <div>
              <dt>{f('lm.facts.pieces')}</dt>
              <dd>{record.request.summary.pieces}</dd>
            </div>
            <div>
              <dt>{f('owr.facts.material')}</dt>
              <dd>{materials.length > 0 ? materials.map((words) => words ?? f('owr.facts.notDecided')).join(' · ') : '—'}</dd>
            </div>
            <div>
              <dt>{f('owr.facts.delivery')}</dt>
              <dd>{f('owr.facts.way.NONE')}</dd>
            </div>
            <div>
              <dt>{f('floor.label')}</dt>
              <dd>
                {restrict?.now ? (
                  <span className="fw-flow-restricted" title={f('floor.by', { name: restrict.now.by, at: formatDate(restrict.now.at, { locale }) })}>
                    <Lock size={12} aria-hidden /> {f('floor.restricted')}
                  </span>
                ) : (
                  f('floor.open')
                )}
              </dd>
            </div>
            {record.request.customerRef ? (
              <div>
                <dt>{f('lm.draft.theirPo')}</dt>
                <dd>{record.request.customerRef}</dd>
              </div>
            ) : null}
            {record.addressesHidden ? (
              // N22 (session 6): the brand does not share its addresses with the designers
              <div>
                <dt>{t('row.shipTo')}</dt>
                <dd>
                  <span className="fw-flow-hidden">
                    <Lock size={14} aria-hidden /> {t('head.shipToHidden')}
                  </span>
                </dd>
              </div>
            ) : shipTo ? (
              <div>
                <dt>{t('row.shipTo')}</dt>
                <dd>{[shipTo.name, shipTo.line].filter(Boolean).join(' — ')}</dd>
              </div>
            ) : null}
          </dl>
        </OverviewCard>
        {/* owr-s2-16b (prototype rec.js:119): Custom fields — the design's own card; no custom field exists for an order yet. owr-buildc-f6
            (row 18): the ONE card the confirmed page draws too (FlowParts NoCustomFieldCard). */}
        <NoCustomFieldCard />
      </OverviewFlow>
    </Overview>
  )
}

/** owr-s1-f4d (P rec.js:499-525 waitingOf, its icons): the row's mark — on hold · the text order · the price · the lines that wait. */
// owr-s1-r5-3 (P rec.js:505-510: 'image' on every design row).
const WAIT_ICON: Readonly<Record<RequestWaitRow['kind'], LucideIcon>> = { CONFIRM: Check, CUSTOMER_HOLD: Pause, NO_PRODUCT: Mail, NO_PRICE: PriceTag, LINES_WAIT: Hourglass, DESIGN_HELP: ImageIcon, DESIGN_CHANGE: ImageIcon, DESIGN_BEFORE: ImageIcon, DESIGN_WAITS: ImageIcon }

/** One of P's rows: its mark, its words, "your turn" for this reader, its ONE door (only when the page has it). */
function WaitLine({ row, hrefs, design, customer }: { row: RequestWaitRow; hrefs: { readonly hold: string | null; readonly sheet: string | null; readonly files: string | null; readonly lines: string }; design?: DraftOverviewProps['designDoors']; customer: string }) {
  const f = useFlowWords()
  const o = useT('orders')
  const Icon = WAIT_ICON[row.kind]
  const said = row.words.ns === 'flow' ? f(row.words.key, row.words.params) : o(row.words.key, row.words.params)
  const door = row.door === 'hold' ? { href: hrefs.hold, words: o('waits.door.hold') } : row.door === 'sheet' ? { href: hrefs.sheet, words: f('owr.sentLines.openSheet') } : row.door === 'lines' ? { href: hrefs.lines, words: f('lm.draft.openLines') } : row.door === 'files' ? { href: hrefs.files, words: o('waits.door.files') } : null
  // owr-s1-r5-3: the design rows' doors — Send the design for approval (an act, held in words), Decide for <customer>… (the shared part).
  const send = row.door === 'sendDesign' ? (design?.send ?? null) : null
  const decide = row.door === 'decide' && design?.waitingId ? design.waitingId : null
  const yours = row.mine && (door?.href || send)
  return (
    <div className={`fw-dov-row${yours ? ' is-yours' : ''}`}>
      <Icon size={14} aria-hidden />
      <span className="fw-dov-grow">{said}</span>
      {yours ? <Tag tone="info">{f('lm.draft.yourTurn')}</Tag> : null}
      {send ? (
        <Button size="sm" variant="secondary" heldReason={send.held} onClick={send.onSend}>
          <Send size={14} aria-hidden /> {f(designSendKey(send.toOffice))}
        </Button>
      ) : null}
      {decide ? <CustomerOverrideSlot source={{ requestId: decide }} customer={customer} layout="row" /> : null}
      {door?.href ? (
        <Button size="sm" variant="secondary" asChild>
          <Link href={door.href}>{door.words}</Link>
        </Button>
      ) : null}
    </div>
  )
}
