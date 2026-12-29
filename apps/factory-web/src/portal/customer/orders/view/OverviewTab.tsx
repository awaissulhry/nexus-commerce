'use client'

import type { ReactNode } from 'react'
import { isHiddenAddress } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { shares } from '@nexus/factory-domain/production-brand/levels'
import { ArrowLeftRight, Check, ImageIcon, List } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import type { OrderLine, OrderRecord } from '../api'
import { bandHealthOf } from '../band'
import { countedLinesOf, depositsDueNow, designHelpOf, orderNameOf, pricesToComeOf, recordHref } from '../model'
import { lifeOf, lifeSteps, nextStepOf, whereAnswerOf, workCountsOf, type OrderLife } from '../overview/look'
import { linesWaitRowShown, waitingLinesOf, linesWaitWordsOf } from '../line-waits' // owr-s1-p3 (FINISH PORTAL H5)
import { dueNowOf } from '../money' // owr-s1-p3 (FINISH PORTAL H5)
import { openWaitsOf, waitsOf } from '../asks-count' // N14
import { cancelledOfOrder, overviewOf, paidOfOrder, piecesOfOrder, type RequestsModel } from '../overview/model'
import { useOrderWords, type OrderWords } from '../words'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { ProductionQualityCard } from './QualityCard'
import { AsksLook, DatesLook, DesignHelpLook, FactsLook, GraphicsLook, LinkedLook, PayLook, ProgressLook, type WaitRow } from './overview/LookCards'
import { MessageLook } from './MessageLook' // N32 (owner round 2026-12-17, Session 3)
import { HiddenWords } from '../../designers/view/HiddenWords' // N22 (session 6)
import { BookFact } from './BookFact' // owr-s2-7 step 1: For your customer (owr-s2-28 step 6: its own row, the design's fact)
import { AskDoorButton } from '../../../../lib/order-waits/view/AskDoorButton'
import { todayIn } from '../../../../lib/order-draft/model'
import { linesToLookAt } from '../approved-design'
import { lineName, WhereLook, type WhereLookModel } from './overview/LookWhere'
import { AnswerLine, Flow, SECTION_TONES, type SectionTone } from './sections'
import { departmentOfWords } from '../../../../lib/department/model' // owr-s2-where-tiles
import { DeptPictures, type DeptTile } from '../../../../lib/department/view/DeptStrip'

/**
 * owb-po-lm3 (LOOK MATCH; design `rec.js orderBody('portal', o)` › overview; LM.md "exactly like the prototype") — Order › Overview in
 * the prototype's order: ONE notice line (the factory changed your order: See the lines · Accept the new order) · Where your order is (wide: the design
 * of a line with every line's picture · the five steps · NEXT STEP with Pieces / Promised / Open points · PROGRESS BY LINE) · in
 * production its own Progress by line · then the sections FLOW in two columns: Asks & changes · Next dates · What you pay · Quality and
 * photos · Order facts · and, before the work starts, "Need help with the graphics?". Built from the page's own reads (overview/model.ts
 * for the facts it had, overview/look.ts for the prototype's terms). What the design has and the build leaves out (two-way chat, agreed
 * prices, your own customers) is not drawn: no dead door.
 */

const LIFE_TONE: Readonly<Record<OrderLife, SectionTone>> = { sent: 'blue', confirmed: 'emerald', production: 'orange', ready: 'cyan', shipped: 'violet', delivered: 'emerald', gone: 'red' }

export function OverviewTab({ model, record, actions }: { model: OrderRecordViewModel; record: OrderRecord; actions?: OrderRecordActions }): ReactNode {
  const words = useOrderWords()
  const { t, locale, day } = words
  const cards = overviewOf({ ...model, record, words })
  const order = record.order
  const production = model.production?.state === 'ready' ? model.production.read : null
  const life = lifeOf(order.status)
  const partly = order.status === 'PARTLY_SHIPPED' ? { shipped: record.pieces.shipped, total: record.pieces.ordered } : null
  // Pieces are still being made: in production, or part shipped while the rest is made (Progress by line is then its own section).
  const making = life === 'production' || (partly !== null && production?.inProduction === true)
  // The share level the factory set: the record's, and the production read's own (a section not shared is not drawn).
  const statusLevel = record.productionLevel === 'STATUS' || production?.level === 'STATUS'
  // owr-s2-28 (look M-47; P/rec.js:84 + :103-104): the steps of Next dates only from + Gates & dates (`lvl >= 2`), PROGRESS BY LINE in Where
  // only from + Progress (`lvl >= 1`) — at the level Status the design draws neither.
  const gatesLevel = shares(record.productionLevel, 'gates') && (!production || shares(production.level, 'gates'))
  // owr-s2-where-tiles (the Owner's picture; P/rec.js:33 placeWords, ui.js:70 deptStrip): from + Progress the read names the department of the
  // basket least far on — "In production · Patch & print", the step's word and the card's tone — and the order's departments as tiles.
  const department = !statusLevel && production?.inProduction && production.stage?.department ? departmentOfWords(production.stage.department, locale) : null
  const stage = department ? department.shortName : !statusLevel && production?.inProduction && production.stage ? production.stage.words[locale] : null
  const tiles: DeptTile[] | null =
    life === 'production' && !statusLevel && production?.departments && production.departments.length > 0
      ? production.departments.map((tile) => ({
          dept: departmentOfWords(tile, locale),
          count: tile.pieces,
          ...(tile.pictures.length > 0 ? { pictures: <DeptPictures pictures={tile.pictures.map((picture, index) => ({ key: `${tile.no}:${index}`, src: picture.small.url }))} /> } : {}),
        }))
      : null
  const lines = countedLinesOf(record.lines) // s2-lines-tabs (R6): a line a change took out is shown on the Lines tab only
  const linesHref = recordHref(model.prefix, order.id, 'lines')
  const book = model.book ?? null // owr-s2-7 step 1: the brand's own book (never read in the office's preview)
  const customerHref = (customerId: string) => `${model.prefix}/customers/${encodeURIComponent(customerId)}`
  // owr-s2-28 step 5 (look C-P3; P/rec.js nextBox + datesRows, the design's `o.promised` set by Confirm): before the factory confirms
  // (Sent) the order has no promise for the customer — "No promised date yet. · Set when the order is confirmed", "—" in NEXT STEP.
  const promise = order.status === 'REQUESTED' ? null : order.promiseDate
  // The order it remakes: Linked records' row.
  const remake = order.remakeOf ? { href: recordHref(model.prefix, order.remakeOf.id, 'overview'), name: order.remakeOf.yourNumber ? order.remakeOf.yourNumber.words[locale] : t('look.linked.anOrder') } : null

  // ── what waits, and on whom (the lead card's strips of before: now rows of Asks & changes; the re-confirm is the notice line) ──
  const strips = cards.where.strips
  const reconfirm = strips.find((strip) => strip.id === 'reconfirm') ?? null
  const designWaits = order.design === 'WAITING_YOU' // owb-po-lm3: the read asked of the S1 lead (absent today: nothing drawn)
  const designWords = designWordsOf(order, words)
  const { you, factory } = waitRowsOf(model, cards.where.strips, words) // owr-s2-6 (walk 7): the same rows in "Asks & changes"
  const requestGroups = cards.requests?.state === 'ready' ? cards.requests.groups : []
  const waits = waitsOf(model.page) // N14: the header's own list
  const open = openWaitsOf(waits) ?? you.length + factory.length + requestGroups.filter((group) => group.id !== 'answered').reduce((sum, group) => sum + group.rows.length, 0)

  // owr-s2-6 (walk 47): "In production · <stage>. 1 piece in work, 0 ready." — the figures only where the level shares the pieces.
  const answer = whereAnswerOf({ life, stage, partly, counts: !statusLevel && production?.inProduction ? workCountsOf(production.progress?.whole, record.pieces.shipped) : null }, words)
  // One piece is made first and the customer's word is asked: the next step says so, and of which line when it is not the whole order.
  const firstPiece = order.firstPiece ?? null
  const firstLine = firstPiece && !firstPiece.whole ? record.lines.find((line) => line.id === firstPiece.lineId) : undefined
  const first = firstPiece ? { step: firstPiece.step, of: firstLine ? lineName(firstLine, t) : null, mine: waits?.rows.forYou.some((row) => row.kind === 'FIRST_PIECE') ?? false } : null
  const where: WhereLookModel = {
    life,
    tone: life === 'production' && department && (SECTION_TONES as readonly string[]).includes(department.tone) ? (department.tone as SectionTone) : LIFE_TONE[life],
    head: answer.head,
    line: answer.line,
    cancelled: life === 'gone' ? cards.where.headline : null,
    steps: lifeSteps({ life, stage, stageNote: statusLevel || department ? null : cards.where.stageNote, shipped: record.pieces.shipped, total: record.pieces.ordered, partly: partly !== null, productionNow: partly !== null && production?.inProduction === true }, words),
    next: nextStepOf(life, statusLevel, words, partly !== null, first),
    facts: { pieces: piecesOfOrder(record), promised: promise ? day(promise) : '—', open }, // owr-s2-28 step 5: none before Confirm; next round B11: less closed short
    lines: linesToLookAt(lines, order.approvedDesigns),
    // In production: Progress by line is its own section (share level Progress+), and at the level Status no line's place is said.
    // owb-po-lm6 (design `whereTable()`: every order with lines): PROGRESS BY LINE is here unless its own section (Progress+, being made)
    // draws it. owr-s2-28 (look M-47; P/rec.js:104 `!tiles && lvl >= 1`): at the share level Status it is not drawn.
    where: statusLevel || (making && cards.progress) ? null : (line) => placeOf(line, life, words),
    failed: cards.where.failed,
    linesHref,
    info: t(statusLevel ? 'look.where.infoStatus' : 'look.where.info'),
    sheets: model.sheets ?? null, // owr-s2-where: the lines' design pages drawn (the page's read)
    tiles, // owr-s2-where-tiles
  }

  const quality =
    cards.quality && production && model.quality ? (
      <ProductionQualityCard quality={{ state: model.quality.state === 'hidden' ? 'ready' : model.quality.state, read: model.quality.read }} refreshSeconds={production.progress?.refreshSeconds ?? null} offline={model.offlineSince !== null} fileHeld={model.fileHeld} actions={actions} />
    ) : null
  // Next dates: our published plan, the gates and the approvals as the read gives them (share level Gates+: the server sends them then).
  const dateRows = cards.dates?.rows ?? []
  const plan = dateRows.find((row) => row.id === 'planned') ?? null
  const gates = dateRows.filter((row) => row.id.startsWith('gate-') || row.id.startsWith('approval-'))
  const late = bandHealthOf(production?.health ?? null)?.computed === 'LATE' && order.status !== 'DELIVERED' && order.status !== 'CANCELLED'
  const pay = paySentenceOf(record, words)
  // owr-b-83 (F16, W2; prototype rec.js:118 `leatherWord(i, 'Not decided yet')`): Order facts › Material = the lines' leathers, never a colour.
  // Once the pieces are in work or made, a leather nobody named here is no open question any more: only the named ones are said.
  const toDecide = order.status === 'REQUESTED' || order.status === 'CONFIRMED'
  const materials = [...new Set(lines.flatMap((line) => line.material?.name ?? (toDecide ? [t('look.facts.notDecided')] : [])))]
  const shipTo = shipToWords(order.shipTo)

  return (
    <div className="fw-pord-tab is-lm fw-plk-overview">
      {reconfirm && reconfirm.door?.kind === 'reconfirm' ? (
        // owr-s2-6 (G2, walks 44 + 50; P/rec.js:89): "The factory changed your order. Please accept the new order." · See the lines ·
        // Accept the new order — its window KEEPS the typed name (D14: her proof that she accepted a changed order).
        <AnswerLine
          icon={<ArrowLeftRight size={16} aria-hidden />}
          tone="yellow"
          doors={
            <>
              <Button asChild size="sm" variant="secondary">
                <a href={linesHref}>
                  <List size={14} aria-hidden /> {t('look.notice.seeLines')}
                </a>
              </Button>
              <AskDoorButton what="accept" icon={<Check size={14} aria-hidden />} heldReason={reconfirm.door.held} onClick={() => actions?.onReconfirm?.()}>
                {t('reconfirm.review')}
              </AskDoorButton>
            </>
          }
        >
          <strong>{t('look.notice.changed')}</strong> {t('look.notice.accept')}
        </AnswerLine>
      ) : reconfirm ? (
        <AnswerLine icon={<ArrowLeftRight size={16} aria-hidden />} tone="yellow">
          <strong>{reconfirm.title}</strong> {reconfirm.lines.join(' ')}
        </AnswerLine>
      ) : designWaits ? (
        <AnswerLine
          icon={<ImageIcon size={16} aria-hidden />}
          tone="yellow"
          doors={
            order.designApproval && actions?.onDesign ? (
              // owr-s1-p1 (FINISH PORTAL H4; P/rec.js:90): "Look at the design" opens the design window, no longer a link to Waiting.
              <AskDoorButton what="design" icon={<ImageIcon size={14} aria-hidden />} onClick={() => actions.onDesign?.()}>
                {t('look.notice.lookDesign')}
              </AskDoorButton>
            ) : model.waitingHref ? (
              <Button asChild size="sm" variant="secondary">
                <a href={model.waitingHref}>
                  <ImageIcon size={14} aria-hidden /> {t('look.notice.lookDesign')}
                </a>
              </Button>
            ) : undefined
          }
        >
          {designWords ? (
            <strong>{designWords}.</strong>
          ) : (
            <>
              <strong>{t('look.notice.design')}</strong> {t('look.notice.designLine')}
            </>
          )}
        </AnswerLine>
      ) : null}
      {/* owr-s2-19 step 2: the stage opens the line's design file big (the ONE file viewer) where the page wires it. */}
      <WhereLook model={where} {...(actions?.onPicture ? { onPicture: actions.onPicture } : {})} {...(actions?.onRetryProduction ? { onRetry: actions.onRetryProduction } : {})} {...(actions?.onMockupBig ? { onOpenBig: actions.onMockupBig } : {})} />
      {/* N32 (owner round 2026-12-17; pictures 04–06): "Your message" right under it — the whole text, the files big, Reply. */}
      <MessageLook page={model.page} />
      {making && !statusLevel && cards.progress ? <ProgressLook model={cards.progress} lines={lines.length} pieces={piecesOfOrder(record)} linesHref={linesHref} fresh={cards.where.fresh} onRetry={cards.progress.from === 'progress' ? actions?.onRetryProgress : actions?.onRetryProduction} /> : null}
      {/* owb-po-lm6 (design `secFlow()`: two columns, each from the top) → owr-s2-36 (look round 6 M-47; P/rec.js:120 `secFlow(reqs, dates,
          pay, photos, facts, linked)`, the design draws What you pay on the LEFT under Next dates at every share level): LEFT Asks & changes
          → Next dates → What you pay; RIGHT Quality and photos → Order facts → Linked records. On a phone one column in the same order. */}
      <Flow>
        <div className="fw-plk-col">
        <AsksLook requests={cards.requests} items={model.requests.items} you={you} factory={factory} waits={waits} actions={actions} />
        {order.status !== 'CANCELLED' ? <DatesLook model={{ late, promised: promise ? day(promise) : null, confirmed: order.status !== 'REQUESTED' /* gh-s1-walk (E5): REQUESTED = before the factory's confirm */, wanted: order.requestedDate ? day(order.requestedDate) : null, moved: cards.where.moves, plan, gates, none: cards.dates?.none ?? null, steps: gatesLevel ? stepsOf(order.status, words) : [] }} /> : null}
        {/* owr-s2-7 step 2 (prototype rec.js:115): the head says "Not equal to your price" / "✓ Equal to your price" from the order's own
            price check (the ONE price function's answer, read by the page; price holders only). */}
        <PayLook sentence={pay} moneyHref={record.seesPrices ? recordHref(model.prefix, order.id, 'money') : null} match={record.seesPrices ? matchOf(model) : null} />
        </div>
        <div className="fw-plk-col">
        {quality}
        <FactsLook
          rows={[
            [t('look.facts.yourOrder'), orderNameOf(order, locale, t)],
            ...(order.customerRef ? [[t('look.facts.yourRef'), order.customerRef] as const] : []),
            [t('look.facts.pieces'), String(piecesOfOrder(record))], // next round B11: less closed short
            ...(materials.length > 0 || toDecide ? [[t('look.facts.material'), materials.join(' · ') || t('look.facts.notDecided')] as const] : []),
            [t('look.facts.delivery'), order.delivery ? t(`look.facts.way.${order.delivery}`) : isHiddenAddress(order.shipTo) ? <HiddenWords>{t('look.facts.hiddenByAdmin')}</HiddenWords> : (shipTo ?? t('look.facts.notChosen'))],
          ]}
          // owr-s2-7 step 1 (prototype crm.js orderCustFact): the brand's own customer this order is for — only while its book is open.
          // owr-s2-28 step 6 (look S2-7; P/rec.js:118 `kv(…) + orderCustFact(o)`): its own row under the grid, as the design draws it.
          // N22 (session 6): under it "Designers see", for a person who sees private details (the page's own part).
          after={
            <>
              {book && book.state === 'ready' ? <BookFact model={book} customerHref={customerHref} onPick={actions?.onBookPick} currency={order.currency} /> : null}
              {model.designersSee}
            </>
          }
        />
        {/* owr-s2-7 (prototype rec.js:110-113): Remake of · For your customer · Deliver directly to · Agreed prices <year> (price holders). */}
        <LinkedLook
          remake={remake}
          customer={book?.customer ? { href: customerHref(book.customer.id), name: book.customer.name } : null}
          deliver={book?.deliver ?? null}
          agreed={record.seesPrices && model.agreedHref ? { href: model.agreedHref, year: todayIn().slice(0, 4) } : null}
        />
        </div>
      </Flow>
      {/* owr-s1-p2 (FINISH PORTAL H9; P/rec.js:121 + core.js designHelp): "Ask for help with the graphics" asks at once (no longer only the chat). */}
      {actions?.onDesignerHelp && !order.design && !order.designApproved && (order.status === 'REQUESTED' || order.status === 'CONFIRMED') ? <GraphicsLook onAsk={actions.onDesignerHelp} held={model.offlineSince ? t('held.offline') : null} /> : null}
      {/* owr-s2-6 (P4; P/rec.js:131): the factory has the graphics (HELP), or the ask for help with them (ASKED); never a name. */}
      {designHelpOf(order) ? <DesignHelpLook asked={designHelpOf(order) === 'ASKED'} {...(actions?.onAsk ? { onChat: actions.onAsk } : {})} held={model.offlineSince ? t('held.offline') : null} /> : null}
    </div>
  )
}

/** A line's place, in the customer's words (design `orderFacts().pieceWhere`). */
function placeOf(line: OrderLine, life: OrderLife, words: OrderWords): { readonly words: string; readonly tone: 'neutral' | 'info' | 'success' | 'warning' } {
  const { t } = words
  if (life === 'sent') return { words: t('look.place.notStarted'), tone: 'neutral' }
  if (life === 'confirmed') return { words: t('look.place.prepares'), tone: 'neutral' }
  if (life === 'gone') return { words: t('look.place.gone'), tone: 'neutral' }
  if (life === 'delivered') return { words: t('look.place.delivered'), tone: 'success' }
  if (line.pieces.shipped > 0 && line.pieces.shipped >= line.pieces.ordered) return { words: t('look.place.shipped'), tone: 'success' }
  if (line.pieces.shipped > 0) return { words: t('look.place.partly', { shipped: line.pieces.shipped, total: line.pieces.ordered }), tone: 'info' }
  if (life === 'ready') return { words: t('look.place.ready'), tone: 'success' }
  return { words: t('look.place.production'), tone: 'info' }
}

/**
 * "Order total € 1,080 · paid € 0 · still to pay € 1,080." — the price grain only (the figures What you pay read before). Next round
 * 2026-12-18 (Owner Q1 = A): the total stays the agreed one; what was cancelled of it stands right after it, each part in its own words —
 * "cancelled pieces − € 120", "cancelled charges − € 30" (the read's own figure) — so total − cancelled − paid comes to still to pay.
 * Nothing cancelled: no such part.
 * FR-3 (fix round 2026-12-21, R1 l.111): "Order total", the Money tab's word, because it is the Money tab's figure: the record's
 * grossAmount and Money's totals.order are both the order's gross + the VAT its invoices added (an order without tax details), in the API
 * (portal-orders/orders.ts, money.ts; pinned by fr21-one-total.pg). A VAT-later order says so after it, in both places.
 */
export function paySentenceOf(record: OrderRecord, words: OrderWords): { readonly total: string; readonly cancelledPieces: string | null; readonly cancelledCharges: string | null; readonly paid: string; readonly still: string; /** Every price is still to come: no total, nothing to pay yet. */ readonly toCome: boolean; /** Some are: said after the total. */ readonly waiting: number } | null {
  if (!record.seesPrices) return null
  const prices = pricesToComeOf(record)
  const order = record.order
  const money = (minor: number | null) => (minor === null ? '—' : words.money(minor, order.currency))
  const gross = typeof order.grossAmount === 'number' ? order.grossAmount : null
  const still = order.status === 'CANCELLED' ? 0 : typeof order.stillToPay === 'number' ? order.stillToPay : null
  const paid = paidOfOrder(order) // next round A4: what was paid (the read's own figure), never the total less still to pay
  const cancelled = cancelledOfOrder(record) // next round Q1 = A: what was cancelled of the agreed total, by part
  const part = (minor: number | null | undefined) => (typeof minor === 'number' ? money(minor) : null)
  return { total: order.vatLater ? `${money(gross)} (${words.t('look.pay.vatLater')})` : money(gross), cancelledPieces: part(cancelled?.pieces), cancelledCharges: part(cancelled?.charges), paid: money(paid), still: money(still), toCome: prices.all, waiting: prices.count }
}

/** The delivery place in one short line: its name and its town (the address is the order's; nothing of an office note). */
function shipToWords(shipTo: OrderRecord['order']['shipTo']): string | null {
  if (!shipTo) return null // owr-s2-ov3 (BLOCKS A18): the delivery address is still to follow
  const text = (key: string) => (typeof shipTo[key] === 'string' && (shipTo[key] as string).trim() ? (shipTo[key] as string).trim() : null)
  const parts = [text('name'), text('city')].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

/** The status order, for the six steps of Next dates. */
const STATUS_RANK: readonly OrderRecord['order']['status'][] = ['REQUESTED', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED']

/**
 * owb-po-lm6 (design `stepsLine()`): Next dates' six steps — Confirmed · Printed · In production · Quality check · Packed · Shipped — done
 * from what the record says (its status: printed and in production once in production, checked and packed once ready, shipped once all
 * left); a step with no fact is "to come". None before the factory confirms, none for a cancelled order.
 */
function stepsOf(status: OrderRecord['order']['status'], words: OrderWords): readonly { readonly id: string; readonly words: string; readonly done: boolean }[] {
  const rank = STATUS_RANK.indexOf(status)
  if (rank < 1) return []
  const step = (id: string, from: number) => ({ id, words: words.t(`look.gate.${id}`), done: rank >= from })
  return [step('confirmed', 1), step('printed', 2), step('production', 2), step('quality', 3), step('packed', 3), step('shipped', 5)]
}

/**
 * owr-s2-6 (walk 7 + 119: the "Asks & changes" window holds the same Waiting as the Overview) — what waits, and on whom. ONE rule for
 * the Overview and the window.
 * owr-s2-28 (look round 3, Batch C S2-7 + M-7; P/rec.js waitingOf `ptext` + waitingGroups 'portal'): ONE row per thing, in the design's
 * words and order, from the page's own reads (the record, the files read's asks, the production read) — no more ONE generic "We are
 * waiting for you on this order":
 *   ON YOU          The design waits for your approval · Look at the design — The factory changed your order: please accept it · Accept
 *                   the new order — The factory asks you for a file · Open Files (its open ask) — The factory sent your file: check it
 *                   (what) · Open Files (your own ask that arrived) — The deposit is open / part paid · Open Money (price holders; the
 *                   online "Pay the deposit" stays its door where the page can take the payment) — each plan approval asked of you;
 *                   the production read's "We are waiting for you" only when none of these says what (never "nothing" while it waits)
 *   ON THE FACTORY  The factory reads your order and confirms it (not confirmed yet) — The factory designer works on your graphics —
 *                   You asked the factory for a file: what · Open Files — a hold, a problem you reported (the requests: their own rows)
 * owr-s1-p3 (FINISH PORTAL H5): + "Send us the shipping label" (the read's `labelWaits`), "N lines still wait for a mockup or the sizes"
 * (line-waits.ts), "The rest of the payment is open / part paid" and "The factory checks the payment you told us about" (the money read,
 * a price holder), "The factory looks at your return / complaint" (the read's `openClaims`). Not here: "The factory still sets a price"
 * (an order line always has a price; after S4's "Price to follow" lands) and "sizes come later" (no such fact on an order line).
 * Never a worker, a basket, an office note or a series.
 * owr-s2-31 (look round 5 M-7 / M-47 / M-40; P/rec.js waitingOf `ptext` + its door): the deposit's door is always "Open Money" (the
 * design's; the online "Pay the deposit" stays in the band's menu); the frame's open tasks of THIS order are rows too, each its own
 * words and verb (`model.waitingTasks`, order-tasks.ts) — a task one of the rows above says already is not said twice; and the generic
 * "We are waiting for you on this order" row is gone: a row always names its thing (the design draws no row without one).
 */
/** owr-s2-31: the approvals of an order a plan approval of the production read never is (a revised order, a proof, a new date, a counter-offer, a price). */
const ORDER_APPROVAL_TASKS: ReadonlySet<string> = new Set(['REVISED_ORDER', 'ARTWORK', 'PROOF', 'REPROMISE', 'COUNTER_OFFER', 'ORDER_PRICE'])

/** Whose yes a design waits for, for who may not give it: "The design waits for the yes of Bianca or Bruna"; null: the reader's own. */
export function designWordsOf(order: Pick<OrderRecord['order'], 'designWaitsFor'>, { t, locale }: Pick<OrderWords, 't' | 'locale'>): string | null {
  const names = order.designWaitsFor
  if (!names) return null
  if (names.length === 0) return t('look.asks.designNobody')
  // Three by name; the others are counted, never left out.
  const said = names.length > 4 ? [...names.slice(0, 3), t('look.asks.designMore', { count: names.length - 3 })] : names
  return t('look.asks.designOf', { names: new Intl.ListFormat(locale, { type: 'disjunction' }).format(said) })
}

export function waitRowsOf(model: OrderRecordViewModel, strips: ReturnType<typeof overviewOf>['where']['strips'], words: OrderWords): { readonly you: WaitRow[]; readonly factory: WaitRow[] } {
  const { t, locale } = words
  const record = model.record ?? null
  const order = record?.order ?? null
  const production = model.production?.state === 'ready' ? model.production.read : null
  const approvals = production?.gates?.approvals.filter((answer) => answer.state === 'WAITING_YOU') ?? []
  const asks = model.files?.portal?.asks ?? []
  const filesDoor = order ? { kind: 'link' as const, words: t('look.asks.openFiles'), href: recordHref(model.prefix, order.id, 'files') } : null
  const moneyDoor = order && record?.seesPrices ? { kind: 'link' as const, words: t('look.asks.openMoney'), href: recordHref(model.prefix, order.id, 'money') } : null
  const money = record?.seesPrices && model.money?.state === 'ready' ? model.money.read : null // owr-s1-p3
  const you: WaitRow[] = []
  // owr-s1-p1 (FINISH PORTAL H4; P/rec.js:519): the row's door opens the design window (the read names its approval), else Waiting as before.
  if (order?.design === 'WAITING_YOU') you.push({ id: 'design', mark: 'approval', text: designWordsOf(order, words) ?? t('look.asks.design'), door: order.designApproval ? { kind: 'design' } : model.waitingHref ? { kind: 'link', words: t('look.notice.lookDesign'), href: model.waitingHref } : null })
  const reconfirm = strips.find((strip) => strip.id === 'reconfirm' && strip.door?.kind === 'reconfirm')
  if (reconfirm) you.push({ id: 'reconfirm', mark: 'reconfirm', text: t('look.asks.accept'), door: reconfirm.door })
  // owr-s1-p3 (FINISH PORTAL H5; P/rec.js:520-521 `ptext`): "Send us the shipping label" (a shipment at our warehouse waits for it) and
  // "N lines still wait for a mockup or the sizes" (the lines with no picture yet; not once the order left the factory).
  if (order && (order.labelWaits ?? 0) > 0) you.push({ id: 'label', mark: 'file', text: t('look.asks.label'), door: { kind: 'link', words: t('look.asks.labelSend'), href: recordHref(model.prefix, order.id, 'shipments') } })
  const waitingLines = record && order && linesWaitRowShown(lifeOf(order.status)) ? waitingLinesOf(record.lines, order.designApproved === true) : []
  if (waitingLines.length > 0) you.push({ id: 'lines', mark: 'file', text: t(linesWaitWordsOf(waitingLines), { count: waitingLines.length }), door: filesDoor })
  for (const ask of asks) {
    if (ask.from === 'FACTORY' && ask.state === 'OPEN') you.push({ id: `file-${ask.id}`, mark: 'file', text: t('look.asks.fileAsked'), door: filesDoor })
    else if (ask.from === 'YOU' && ask.state === 'ARRIVED') you.push({ id: `file-${ask.id}`, mark: 'file', text: t('look.asks.fileSent', { what: ask.words[locale] }), door: filesDoor })
  }
  if (record?.seesPrices) {
    // End check (walk T4): a deposit is "your turn" only once it is asked (its day came, or it is part paid); a later one is not a row.
    for (const deposit of depositsDueNow(record.deposits, record.asOf)) {
      const part = typeof deposit.paidAmount === 'number' && deposit.paidAmount > 0
      you.push({ id: `deposit-${deposit.id}`, mark: 'deposit', text: t(part ? 'look.asks.depositPart' : 'look.asks.deposit'), door: moneyDoor })
    }
    // owr-s1-p3 (FINISH PORTAL H5; P/rec.js:523 PL.due): "The rest of the payment is open / part paid" — a step after the deposit that is
    // due now by the money read's ONE rule (DUE, LATE or PART_PAID; the Overview reads it for a price holder).
    const rest = money ? dueNowOf(money.plan).filter((step) => step.kind !== 'DEPOSIT') : []
    if (rest.length > 0) you.push({ id: 'rest', mark: 'deposit', text: t(rest.some((step) => step.state === 'PART_PAID') ? 'look.asks.restPart' : 'look.asks.rest'), door: moneyDoor })
  }
  you.push(...approvals.map((answer, index): WaitRow => ({ id: `approval-${answer.kind}-${index}`, mark: 'approval', text: t('look.asks.approval', { what: answer.words[locale] }), door: model.waitingHref ? { kind: 'waiting', href: model.waitingHref } : null })))
  // owr-s2-31: the frame's open tasks of this order, each its own row — not one a row above says already (the changed order to accept,
  // the design to approve, the factory's file ask, a plan approval of the production read).
  const said = (id: string) => you.some((row) => row.id === id || row.id.startsWith(`${id}-`))
  for (const task of model.waitingTasks ?? []) {
    if ((task.kind === 'RECONFIRM_ORDER' || task.approval === 'REVISED_ORDER') && said('reconfirm')) continue
    if ((task.approval === 'ARTWORK' || task.approval === 'PROOF') && said('design')) continue
    if (task.kind === 'UPLOAD_DOCUMENT' && you.some((row) => row.mark === 'file')) continue
    if (task.depositRequestId && said(`deposit-${task.depositRequestId}`)) continue
    if (task.approval !== null && !ORDER_APPROVAL_TASKS.has(task.approval) && approvals.length > 0) continue
    you.push({ id: `task-${task.id}`, mark: task.kind === 'UPLOAD_DOCUMENT' ? 'file' : 'approval', text: task.text, door: { kind: 'link', words: task.verb, href: task.href } })
  }
  const factory: WaitRow[] = []
  if (order?.status === 'REQUESTED') factory.push({ id: 'sent', mark: 'sent', text: t('look.asks.reads'), door: null })
  const drawing = designHelpOf(order)
  if (drawing) factory.push({ id: 'designHelp', mark: 'approval', text: t(drawing === 'ASKED' ? 'look.asks.designAsked' : 'look.asks.designHelp'), door: null })
  // owr-s1-ordwait (FINISH PORTAL H5; P/rec.js:508 `ptext`): "The factory still sets a price" — a goods line whose price is to follow (S4's
  // A19 mark, read only by a price holder); not once the order was delivered or ended. No door, as the Draft / Sent order's row.
  if (record?.seesPrices && order && !['delivered', 'gone'].includes(lifeOf(order.status)) && countedLinesOf(record.lines).some((line) => line.priceToFollow === true)) factory.push({ id: 'price', mark: 'waiting', text: t('look.asks.priceToSet'), door: null })
  for (const ask of asks) if (ask.from === 'YOU' && ask.state === 'OPEN') factory.push({ id: `file-${ask.id}`, mark: 'file', text: t('look.asks.fileAskedFactory', { what: ask.words[locale] }), door: filesDoor })
  // owr-s1-p3 (FINISH PORTAL H5; P/rec.js:522 PL.notices): your "I paid" that the factory still checks (a price holder only).
  // End check (walk T10): also once the factory RECORDED it while its step is not paid yet (the Money read's noticeOpen): still the factory's turn.
  if (record?.seesPrices && (money?.notices.some((notice) => notice.state === 'OPEN') || money?.plan.some((step) => step.noticeOpen))) factory.push({ id: 'told', mark: 'deposit', text: t('look.asks.told'), door: null })
  factory.push(...strips.filter((strip) => strip.id === 'hold' || strip.id === 'problem').map((strip): WaitRow => ({ id: strip.id, mark: strip.id === 'hold' ? 'hold' : 'problem', text: strip.title, lines: strip.lines, door: strip.door })))
  // owr-s1-p3 (FINISH PORTAL H5; P/rec.js:527 `ptext`): each open return / complaint — "The factory looks at your return / complaint".
  for (const [index, kind] of (order?.openClaims ?? []).entries()) factory.push({ id: `claim-${index}`, mark: 'problem', text: t(kind === 'RETURN' ? 'look.asks.claimReturn' : 'look.asks.claimComplaint'), door: null })
  return { you, factory }
}

/** owr-s2-6 (walk 7): the Overview's reads the "Asks & changes" window draws (its Waiting: the same rows, the change requests). */
export function asksOf(model: OrderRecordViewModel, record: OrderRecord, words: OrderWords): { readonly you: WaitRow[]; readonly factory: WaitRow[]; readonly requests: RequestsModel | null } {
  const cards = overviewOf({ ...model, record, words })
  return { ...waitRowsOf(model, cards.where.strips, words), requests: cards.requests }
}

/** owr-s2-7 step 2: the order's own price check as the What you pay chip reads it (the page's read; nothing compared yet: null). */
function matchOf(model: OrderRecordViewModel): 'EQUAL' | 'NOT_EQUAL' | null {
  const check = model.priceCheck?.state === 'ready' ? model.priceCheck.check : null
  const match = check?.total.priceMatch ?? null
  return match === 'EQUAL' || match === 'NOT_EQUAL' ? match : null
}
