'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { FileText, Link2, Lock, Route, Shirt, Users } from 'lucide-react'
import { materialWords } from '@nexus/factory-domain/sales/orders-sheet/rules' // owr-s2-16b: the ONE sheet's material words (colour + picked choices)
import type { LifeNote, OrderLife } from '@nexus/factory-domain/sales/order-life'
import { Button } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import { Overview, OverviewCard, OverviewFlow } from '../../../../../lib/record-overview/Overview'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import type { SectionTone } from '../../../../../lib/record-sections/Kit' // owr-s1-fx18: a group's count chip (P rec.js:532 .s2n)
import { lifeChipOf } from '../../../../../lib/order-cells/model'
import { useCellWords } from '../../../../../lib/order-cells/words'
import { productRowsOf, rowLabelOf, shipToOptions, type ProductRow, saysNothing } from '../../../../../lib/order-draft/model'
import { MessageSection } from '../../record/view/overview/MessageSection' // N32 (owner round 2026-12-17, Session 3): the message card, for the old text card
import type { OrderPageModel } from '../../record/page/use-order-page'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { useFlowWords } from '../../record/flow-words'
import { linesLeftOut } from '../../../../../lib/mockup-view/where-lines'
import { CardInfo, LinesWhere, PeopleDoors, RestrictDoor, WhereHero, type NextFacts } from '../../record/view/overview/FlowParts' // owr-s2-16b: + the card's ⓘ; owr-s2-38: + People's "+ Add people"
import { NoCustomFieldCard } from '../../record/view/overview/FlowParts' // owr-buildc-f6 (row 18): the ONE empty Custom fields card, both pages
import { remakeLinkOf, remakeOfWordsOf } from '../../record/view/overview/FlowParts' // owr-buildc-f5f6s (row 13): the remade order (only with its number)
import { AgreedPricesLinkRow, LinkRow, RemakeLinkRow } from '../../record/view/overview/FlowParts' // owr-buildc-lk1: the ONE Linked row, both pages
import { useRecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame' // owr-s2-38 step 1: the page thread's Followers door
import { useChatPanel } from '../../../../../lib/record-frame/chat-panel' // owr-s2-42 item 3: the office's ONE chat panel (S1's), when there is one
import { askChatInfo } from '../../../../../lib/chat-panel/profile/bus' // owr-s2-42 item 3: the confirmed order's door — the order chat's info (S1's)
import type { ChatKey } from '../../../../../lib/chat-panel/model'
import type { RequestBand } from '../../record/band/api' // owr-s2-16b: the request's followers (O14)
import { RequestPeople } from './RequestPeople' // owr-s2-16b: the People card lists them
import { BandDoorsRow, BandLive } from '../../record/band/view/BandDoors' // owb-of-lm20; owr-s2-27b: + the band's More actions in Order facts
import './draft-overview.css'
import '../../record/view/overview/people.css' // FR-12 (R2 #1): the People card's narrow-card rule (its doors wrap inside the card at 390 px)

/**
 * owb-of-lm14 (LOOK MATCH B11; prototype rec.js orderBody for a Sent order, SEED-SO-0108) — a Draft or Sent order on its office page
 * (`/sales/orders/new?draft=`, L3) opens on the order page's Overview, drawn with the same parts, as far as the draft's data goes:
 * "Where it is now" (the picture | the five steps, the next box with Pieces · Promised · Open points, the lines and "Not started"),
 * then "Before the work starts" (../../before-work), what the customer wrote, Linked records (the customer) and Order facts. Read only: every write of the draft stays on its Lines tab (the draft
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
  /** A person of the office started this draft: it waits for us. */
  readonly ours?: boolean
  readonly record: DraftRecord
  readonly life: OrderLife
  /** What makes it so: our no and our offer say so themselves. */
  readonly note?: LifeNote | null
  /** Who may open our offer (OPEN), and who may make a new one (NEW); null: neither. */
  readonly offerDoor?: 'OPEN' | 'NEW' | null
  readonly number: string | null
  readonly customer: { readonly id: string; readonly name: string } | null
  /** N32 (Session 3): the message card right under "Where it is now"; absent: a design case. */
  readonly page?: OrderPageModel | null
  readonly prefix: string
  /** The picture's batch read (null: no picture read on this page). */
  readonly picture: ReadPictures | null
  /** "Before the work starts": the design, the price, the pieces and the day, each with who has it (../../before-work; the page gives it, for it reads). */
  readonly beforeWork?: ReactNode
  /** The Lines tab's address (the draft form: every write). */
  readonly linesHref: string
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
   * already follows it (the band's withDesigner), or the design is with the customer, answered or approved, as on a confirmed order — "Give the graphics to the
   * designer" is not offered then. Absent: not read (no door).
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

export function DraftOverview({ record, ours = false, page = null, life, note = null, offerDoor = null, number, customer, prefix, picture, linesHref, beforeWork = null, people = null, styles = [], mayAddPeople = false, onPeopleChanged, withDesigner, designerGive = null, restrict = null, agreedPrices = false }: DraftOverviewProps): ReactNode {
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
  const chip = lifeChipOf({ life, note })
  // Answered: our no, or our offer and how it stands, with the way to it (a no, or its last day over: a new version is made there).
  const offer = record.request.status === 'ACCEPTED' && !record.request.salesOrder ? (record.request.offer ?? null) : null
  const answered: NextFacts | null =
    note?.kind === 'REFUSED'
      ? { answered: 'REFUSED' }
      : offer
        ? {
            answered: offer.state,
            ...(offerDoor ? { door: <Button size="sm" variant="secondary" asChild><Link href={`${prefix}/sales/quotes/${encodeURIComponent(offer.id)}`}>{f(offerDoor === 'NEW' && (offer.state === 'DECLINED' || offer.state === 'EXPIRED') ? 'next.offerNew' : 'next.offerOpen')}</Link></Button> } : {}),
          }
        : null
  const state = [chip.word, chip.tail].flatMap((phrase) => (phrase ? [cells.life(phrase.key, phrase.params)] : [])).join(' · ')
  const locale = useLocale()
  const rows = productRowsOf(record.request)
  const facts = [
    { label: f('lm.facts.pieces'), value: String(record.request.summary.pieces) },
    { label: f('lm.facts.promised'), value: '—' },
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
      <OverviewCard lead icon={<Route aria-hidden />} tone={TONE[life] ?? 'slate'} title={f('lm.draft.where')} answer={<b>{state}.</b>} aside={<BandLive /> /* owb-of-lm20: the shell's Live, out of the band */}>
        <WhereHero
          orderId={record.request.id}
          source="portalOrder"
          number={number ?? record.request.id}
          read={picture}
          life={life}
          departments={null}
          {...(answered ? { next: answered } : ours ? { next: { draft: saysNothing(rows) ? 'EMPTY' : 'FILLED' } } : {})}
          facts={facts}
          tone={TONE[life] ?? 'slate'}
          lines={
            <LinesWhere
              lines={lines}
              life={life}
              note={note}
              onAll={
                <Button size="sm" variant="secondary" asChild>
                  <Link href={linesHref}>{linesLeftOut(lines.length) ? f('lm.where.allLinesCount', { count: lines.length }) : f('lm.where.allLines')}</Link>
                </Button>
              }
            />
          }
        />
      </OverviewCard>
      {beforeWork}
      {page ? <MessageSection model={page.message.model} actions={page.message.actions} mayReply={page.mayReply} /> : null}
      <OverviewFlow>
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
