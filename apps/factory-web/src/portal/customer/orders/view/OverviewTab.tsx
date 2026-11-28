'use client'

import type { ReactNode } from 'react'
import { ArrowLeftRight, ImageIcon } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import type { OrderLine, OrderRecord } from '../api'
import { bandHealthOf } from '../band'
import { orderNameOf, recordHref, shownLinesOf } from '../model'
import { lifeOf, lifeSteps, nextStepOf, whereAnswerOf, type OrderLife } from '../overview/look'
import { overviewOf } from '../overview/model'
import { useOrderWords, type OrderWords } from '../words'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { ProductionQualityCard } from './QualityCard'
import { AsksLook, DatesLook, FactsLook, GraphicsLook, LinkedLook, PayLook, ProgressLook, type WaitRow } from './overview/LookCards'
import { WhereLook, type WhereLookModel } from './overview/LookWhere'
import { AnswerLine, Flow, type SectionTone } from './sections'

/**
 * owb-po-lm3 (LOOK MATCH; design `rec.js orderBody('portal', o)` › overview; LM.md "exactly like the prototype") — Order › Overview in
 * the prototype's order: ONE notice line (the factory changed your order: Review and confirm) · Where your order is (wide: the design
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
  const life = lifeOf(order.status, production?.inProduction === true)
  // The share level the factory set: the record's, and the production read's own (a section not shared is not drawn).
  const statusLevel = record.productionLevel === 'STATUS' || production?.level === 'STATUS'
  const stage = !statusLevel && production?.inProduction && production.stage ? production.stage.words[locale] : null
  const lines = shownLinesOf(record.lines)
  const linesHref = recordHref(model.prefix, order.id, 'lines')

  // ── what waits, and on whom (the lead card's strips of before: now rows of Asks & changes; the re-confirm is the notice line) ──
  const strips = cards.where.strips
  const reconfirm = strips.find((strip) => strip.id === 'reconfirm') ?? null
  const approvals = production?.gates?.approvals.filter((answer) => answer.state === 'WAITING_YOU') ?? []
  const designWaits = order.design === 'WAITING_YOU' // owb-po-lm3: the read asked of the S1 lead (absent today: nothing drawn)
  const you: WaitRow[] = [
    ...(designWaits ? [{ id: 'design', mark: 'approval' as const, text: t('look.asks.design'), door: model.waitingHref ? { kind: 'waiting' as const, href: model.waitingHref } : null }] : []),
    ...strips.filter((strip) => strip.id === 'waiting' || strip.id === 'deposit').map((strip): WaitRow => ({ id: strip.id, mark: strip.id === 'deposit' ? 'deposit' : 'waiting', text: strip.title, lines: strip.lines, door: strip.door })),
    ...approvals.map((answer, index): WaitRow => ({ id: `approval-${answer.kind}-${index}`, mark: 'approval', text: t('look.asks.approval', { what: answer.words[locale] }), door: model.waitingHref ? { kind: 'waiting', href: model.waitingHref } : null })),
  ]
  const factory: WaitRow[] = strips.filter((strip) => strip.id === 'hold' || strip.id === 'problem').map((strip): WaitRow => ({ id: strip.id, mark: strip.id === 'hold' ? 'hold' : 'problem', text: strip.title, lines: strip.lines, door: strip.door }))
  const requestGroups = cards.requests?.state === 'ready' ? cards.requests.groups : []
  const open = you.length + factory.length + requestGroups.filter((group) => group.id !== 'answered').reduce((sum, group) => sum + group.rows.length, 0)

  const answer = whereAnswerOf({ life, stage }, words)
  const where: WhereLookModel = {
    life,
    tone: LIFE_TONE[life],
    head: answer.head,
    line: answer.line,
    cancelled: life === 'gone' ? cards.where.headline : null,
    steps: lifeSteps({ life, stage, stageNote: statusLevel ? null : cards.where.stageNote, shipped: record.pieces.shipped, total: record.pieces.ordered, partly: order.status === 'PARTLY_SHIPPED' }, words),
    next: nextStepOf(life, statusLevel, words),
    facts: { pieces: record.pieces.ordered, promised: order.promiseDate ? day(order.promiseDate) : '—', open },
    lines,
    // In production: Progress by line is its own section (share level Progress+), and at the level Status no line's place is said.
    where: life === 'production' && (statusLevel || cards.progress) ? null : (line) => placeOf(line, life, words),
    failed: cards.where.failed,
    linesHref,
    info: t(statusLevel ? 'look.where.infoStatus' : 'look.where.info'),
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
  const materials = [...new Set(lines.map((line) => line.colourway?.name ?? t('look.facts.notDecided')))]
  const shipTo = shipToWords(order.shipTo)

  return (
    <div className="fw-pord-tab is-lm fw-plk-overview">
      {reconfirm && reconfirm.door?.kind === 'reconfirm' ? (
        <AnswerLine
          icon={<ArrowLeftRight size={16} aria-hidden />}
          tone="yellow"
          doors={
            <Button size="sm" variant="secondary" heldReason={reconfirm.door.held} onClick={() => actions?.onReconfirm?.()}>
              {t('reconfirm.review')}
            </Button>
          }
        >
          <strong>{t('look.notice.changed')}</strong> {reconfirm.title}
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
            model.waitingHref ? (
              <Button asChild size="sm" variant="secondary">
                <a href={model.waitingHref}>
                  <ImageIcon size={14} aria-hidden /> {t('look.notice.lookDesign')}
                </a>
              </Button>
            ) : undefined
          }
        >
          <strong>{t('look.notice.design')}</strong> {t('look.notice.designLine')}
        </AnswerLine>
      ) : null}
      <WhereLook model={where} {...(actions?.onPicture ? { onPicture: actions.onPicture } : {})} {...(actions?.onRetryProduction ? { onRetry: actions.onRetryProduction } : {})} />
      {life === 'production' && !statusLevel && cards.progress ? <ProgressLook model={cards.progress} lines={lines.length} pieces={record.pieces.ordered} linesHref={linesHref} fresh={cards.where.fresh} onRetry={cards.progress.from === 'progress' ? actions?.onRetryProgress : actions?.onRetryProduction} /> : null}
      <Flow>
        <AsksLook requests={cards.requests} items={model.requests.items} you={you} factory={factory} actions={actions} />
        {order.status !== 'CANCELLED' ? <DatesLook model={{ late, promised: order.promiseDate ? day(order.promiseDate) : null, wanted: order.requestedDate ? day(order.requestedDate) : null, moved: cards.where.moves, plan, gates, none: cards.dates?.none ?? null }} /> : null}
        <PayLook sentence={pay} moneyHref={record.seesPrices ? recordHref(model.prefix, order.id, 'money') : null} />
        {quality}
        <FactsLook
          rows={[
            [t('look.facts.yourOrder'), orderNameOf(order, locale, t)],
            ...(order.customerRef ? [[t('look.facts.yourRef'), order.customerRef] as const] : []),
            [t('look.facts.pieces'), String(record.pieces.ordered)],
            [t('look.facts.material'), materials.join(' · ') || t('look.facts.notDecided')],
            [t('look.facts.delivery'), order.delivery ? t(`look.facts.way.${order.delivery}`) : (shipTo ?? t('look.facts.notChosen'))],
          ]}
        />
        {order.remakeOf ? <LinkedLook remake={{ href: recordHref(model.prefix, order.remakeOf.id, 'overview'), name: order.remakeOf.yourNumber ? order.remakeOf.yourNumber.words[locale] : t('look.linked.anOrder') }} /> : null}
      </Flow>
      {actions?.onAsk && !order.design && (order.status === 'REQUESTED' || order.status === 'CONFIRMED') ? <GraphicsLook onAsk={actions.onAsk} held={model.offlineSince ? t('held.offline') : null} /> : null}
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

/** "Factory total € 1,080 · paid € 0 · still to pay € 1,080." — the price grain only (the figures What you pay read before). */
function paySentenceOf(record: OrderRecord, words: OrderWords): { readonly total: string; readonly paid: string; readonly still: string } | null {
  if (!record.seesPrices) return null
  const order = record.order
  const money = (minor: number | null) => (minor === null ? '—' : words.money(minor, order.currency))
  const gross = typeof order.grossAmount === 'number' ? order.grossAmount : null
  const still = order.status === 'CANCELLED' ? 0 : typeof order.stillToPay === 'number' ? order.stillToPay : null
  const paid = gross !== null && still !== null ? Math.max(0, gross - still) : null
  return { total: money(gross), paid: money(paid), still: money(still) }
}

/** The delivery place in one short line: its name and its town (the address is the order's; nothing of an office note). */
function shipToWords(shipTo: OrderRecord['order']['shipTo']): string | null {
  const text = (key: string) => (typeof shipTo[key] === 'string' && (shipTo[key] as string).trim() ? (shipTo[key] as string).trim() : null)
  const parts = [text('name'), text('city')].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}
