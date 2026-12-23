import type { OrderLine, OrderRecord } from '../api'
import type { OrderWords } from '../words'

/**
 * owb-po-lm3 (LOOK MATCH; design `ui.js lifeLine()`, `rec.js nextBox()`, `orderBody('portal')`, `linesTab()`) — the facts the order
 * page's look needs, in the prototype's own terms, from the page's reads only. Pure.
 *
 *   life       the order's place in the customer's FIVE steps: Sent · Confirmed · In production · Shipped · Delivered (a cancelled
 *              order has none: `gone`); ready shares the production step ("Ready to ship"), partly shipped is on Shipped
 *   lifeline   each step done / now / to come, its sub-line ("Done", "Now", "To come", the department while in production at the share
 *              level Progress or more, "Ready to ship", "2 of 7 shipped")
 *   next step  ONE sentence per life (the customer's words), with Pieces · Promised · Open points
 */

export type OrderLife = 'sent' | 'confirmed' | 'production' | 'ready' | 'shipped' | 'delivered' | 'gone'
export const LIFE_STEPS = ['sent', 'confirmed', 'production', 'shipped', 'delivered'] as const
export type LifeStep = (typeof LIFE_STEPS)[number]

/** owb-po-lm6: a partly shipped order stands on Shipped, as its chip says ("Shipped · 2 of 7"); the pieces still made show under In
 * production (`lifeSteps`' `productionNow`). */
export function lifeOf(status: OrderRecord['order']['status']): OrderLife {
  switch (status) {
    case 'REQUESTED':
      return 'sent'
    case 'CONFIRMED':
      return 'confirmed'
    case 'IN_PRODUCTION':
      return 'production'
    case 'READY':
      return 'ready'
    case 'PARTLY_SHIPPED':
    case 'SHIPPED':
      return 'shipped'
    case 'DELIVERED':
      return 'delivered'
    default:
      return 'gone'
  }
}

const STEP_AT: Readonly<Record<OrderLife, number>> = { sent: 0, confirmed: 1, production: 2, ready: 2, shipped: 3, delivered: 4, gone: -1 }

export interface LifeStepModel {
  readonly key: LifeStep
  readonly state: 'done' | 'now' | 'next'
  readonly label: string
  readonly sub: string
}

/**
 * The five steps; `stage` = the department's name while in production (null at the share level Status, or unknown); `stageNote` = the
 * same with its count from + Progress ("Sewing · 32 of 40 sewn · 1 line ahead"), said under "In production" when known.
 */
export function lifeSteps(input: { life: OrderLife; stage: string | null; stageNote?: string | null; shipped: number; total: number; partly: boolean; /** owb-po-lm6: part shipped while the rest is still made: In production is "now" too, with its note. */ productionNow?: boolean }, words: Pick<OrderWords, 't'>): LifeStepModel[] {
  const { t } = words
  const at = STEP_AT[input.life]
  const delivered = input.life === 'delivered'
  return LIFE_STEPS.map((key, index) => {
    if (key === 'production' && input.productionNow && input.life === 'shipped') {
      return { key, state: 'now', label: t('look.life.production'), sub: input.stageNote ?? input.stage ?? t('look.step.now') }
    }
    const done = index < at || delivered
    const now = !done && index === at
    const sub = done
      ? t('look.step.done')
      : !now
        ? t('look.step.toCome')
        : key === 'production'
          ? input.life === 'ready'
            ? t('look.step.ready')
            : (input.stageNote ?? input.stage ?? t('look.step.now'))
          : key === 'shipped' && input.partly
            ? t('look.step.partly', { shipped: input.shipped, total: input.total })
            : t('look.step.now')
    return { key, state: done ? 'done' : now ? 'now' : 'next', label: t(`look.life.${key}`), sub }
  })
}

/** "Confirmed." — the bold head of Where your order is; then its one sentence ("The factory prepares the work."). */
export function whereAnswerOf(
  input: {
    life: OrderLife
    stage: string | null
    /** owb-po-lm6: part shipped — the chip's words "Shipped · 2 of 7". */ partly?: { readonly shipped: number; readonly total: number } | null
    /** owr-s2-6 (walk 47; P/rec.js orderBody › where: "1 piece in work, 0 ready."): in production at the share level Progress+; null: not said. */
    counts?: { readonly inWork: number; readonly ready: number } | null
  },
  words: Pick<OrderWords, 't'>,
): { readonly head: string; readonly line: string | null } {
  const { t } = words
  const head = input.life === 'production' && input.stage ? `${t('look.life.production')} · ${input.stage}` : input.life === 'shipped' && input.partly ? t('look.where.partly', { shipped: input.partly.shipped, total: input.partly.total }) : t(`look.place.${input.life}`)
  const line = input.life === 'confirmed' ? t('look.where.confirmed') : input.life === 'production' && input.counts ? t('look.where.inWork', { count: input.counts.inWork, ready: input.counts.ready }) : null
  return { head, line }
}

/** owr-s2-6 (walk 47): the pieces in work and ready from the order's production figures (ready = packed and not shipped); null: not shared. */
export function workCountsOf(whole: { readonly ordered: number; readonly packed: number | null } | null | undefined, shipped: number): { readonly inWork: number; readonly ready: number } | null {
  if (!whole || whole.packed === null) return null
  return { inWork: Math.max(0, whole.ordered - whole.packed), ready: Math.max(0, whole.packed - shipped) }
}

/** The NEXT STEP box's ONE sentence (the customer's words); in production at the share level Status no department is named. */
export function nextStepOf(life: OrderLife, statusLevel: boolean, words: Pick<OrderWords, 't'>, /** Some pieces left, the rest did not. */ partly = false, /** One piece is made first; `of`: only this line's product waits for it. */ first: { readonly step: 'MAKING' | 'WAITS' | 'YES' | 'CHANGED' | 'CHANGE'; readonly of: string | null; /** This person may say it: their word is one of the things that wait. */ readonly mine: boolean } | null = null): string {
  const { t } = words
  // The piece itself may be what left already: they have it, and the rest still waits for their word.
  if (first && (life === 'confirmed' || life === 'production' || (life === 'shipped' && partly))) return `${first.of ? `${first.of} · ` : ''}${t(`look.next.first.${first.step === 'WAITS' && first.mine ? 'WAITS_YOU' : first.step}`)}`
  if (life === 'shipped' && partly) return t('look.next.shippedPartly')
  if (life === 'production') return t(statusLevel ? 'look.next.productionStatus' : 'look.next.production')
  return t(`look.next.${life}`)
}

// ---- Lines (linesTab) --------------------------------------------------------------------------------------------------------
/** The order's charges: its charge lines (FEE) with their amounts (minor units, price grain only). */
export function chargesOf(lines: readonly OrderLine[]): { readonly id: string; readonly label: string; readonly amount: number | null }[] {
  return lines.filter((line) => line.kind === 'FEE').map((line) => ({ id: line.id, label: line.description?.trim() || line.style?.name || '—', amount: typeof line.netAmount === 'number' ? line.netAmount : null }))
}
