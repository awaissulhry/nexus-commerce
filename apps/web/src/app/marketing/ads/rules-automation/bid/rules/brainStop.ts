/**
 * Bid page, Rules view — the Brain's "Stop the brain" and "Start again" (Owner 2026-10-12), pure and tested in Node.
 *
 * This file only builds the bodies; ruleApi.ts `askBrainKill` sends them with a key through sendCommand.
 *
 * Stop: POST /api/advertising/automation/brain/kill `{ op: 'kill', lever: 'bids', market }` — the brain's kill switch on its
 * `bids` lever for EVERY product of the market in view (All markets: no market, so every market). That is the narrowest
 * stop of the brain's bid writes there: one lever (its keyword bids), every product, one market. The door runs it at once on
 * the person's click (recorded, undoable); nothing is sent to Amazon by the stop itself — bids stay where they are, and what the
 * brain had put low comes back when the reason is over — and the
 * brain's other levers, a person's own bids and every other engine are as before.
 *
 * Start again: the same door with `op: 'end'` for the stop the row names (`row.stop`: its market, or every market), asked
 * and approved in one click (no authenticator code since 2026-10-12, Owner "B"). Only when the API still asks the
 * approver's code for it (`needsCode`) does the request wait for the DS StepUpModal; the code is passed once, never kept.
 *
 * The page's words only: Brain, Stop, Start again, bids, campaigns. No sentences on the page beyond the confirm's one line.
 */
import { marketName } from '../../../_where/whereModel'
import { whenWords } from '../_shared/format'
import { brainAskWords, isBrain, plural, worksOn, type BidRuleRow, type BrainStop } from './bidRulesModel'

export type { BrainStop }

/** The brain's lever the Bid page stops: its keyword bids. */
export const BRAIN_STOP_LEVER = 'bids'
export const STOP_WHY = 'Stopped on the Bid page'
export const START_WHY = 'Started again on the Bid page'

/** Why a Stop / Start again cannot be used, in the page's words. */
export const STOP_HELD = {
  watching: 'The brain changes no bids here: it only watches',
  stopped: 'Already stopped on all its campaigns: start it again in its market',
  unread: 'Not read: reload the page',
} as const

export type BrainStopAction = 'stop' | 'start'
export interface BrainStopView {
  action: BrainStopAction
  label: string
  variant: 'danger' | 'secondary'
  /** Why it cannot be used now (the button is held with it), or null. */
  held: string | null
  /** Start again: when and where the brain was stopped (on hover and focus). */
  hint: string | null
}

/**
 * Which button the Brain's detail shows, and why it is held. `held`: the page's reason for every brain write (a missing
 * ads automation permission, a market Nexus only reads); `busy`: a Start again approved and waiting to run.
 *   a stop stands      → Start again
 *   no stop            → Stop the brain (held while the brain runs no campaign on Auto here: it changes no bids; and
 *                        while other stops already hold every one of its campaigns — a market's own stop seen from All
 *                        markets, or stops of its products: the mode's "Brain off")
 *   the stop not read  → Stop the brain, held (an older answer, or the read failed: the page cannot say which)
 */
export function brainStopView(row: BidRuleRow, ctx: { held: string | null; busy?: string | null }): BrainStopView | null {
  if (!isBrain(row)) return null
  const stop = row.stop
  if (stop) {
    return {
      action: 'start', label: 'Start again', variant: 'secondary',
      held: ctx.held ?? ctx.busy ?? null,
      hint: `Stopped ${whereWords(stop.market)} · ${whenWords(stop.at)}`,
    }
  }
  const held = ctx.held ?? ctx.busy
    ?? (stop === undefined ? STOP_HELD.unread : row.mode.set !== 'AUTO' ? STOP_HELD.watching : allStopped(row) ? STOP_HELD.stopped : null)
  return { action: 'stop', label: 'Stop the brain', variant: 'danger', held, hint: null }
}

/** Other stops hold every campaign it runs on Auto here: the mode's first hold is the API's "Brain off" (HOLDS.brainOff). */
const allStopped = (row: BidRuleRow): boolean => row.mode.heldBy?.kind === 'stopped' && row.mode.heldBy.label === 'Brain off'

/** "in Italy" · "in every market". */
function whereWords(market: string | null): string {
  return market && market !== 'all' ? `in ${marketName(market)}` : 'in every market'
}

export interface StopConfirmWords {
  title: string
  line: string
  /** What the others do meanwhile. */
  rest: string
  cancel: string
  confirm: string
  /** The confirm button's words while it is sent. */
  busy: string
  /** The confirm button's look: a stop is the red one. */
  tone: 'danger' | 'primary'
}

/** What a stop does with the bids: they stay, but one that the Brain had put low comes back when the reason is over (the server gives it back, bid-brain/live-writer.ts endOfFloor). */
export function lowSaid(low: number | undefined): string {
  if (!low) return 'Bids stay where they are.'
  const it = low === 1
  return `${plural(low, 'bid')} ${it ? 'is' : 'are'} low now, for example because a product is sold out or it is a quiet hour. ${it ? 'It comes' : 'They come'} back when the reason is over. All other bids stay where they are.`
}

/** The confirm before a stop: its campaigns (the ones it runs on Auto here) and the market in view. */
export function stopConfirmWords(row: BidRuleRow, market: string): StopConfirmWords {
  const n = worksOn(row, 'campaigns').total
  return {
    title: 'Stop the Brain?',
    line: `It stops changing bids on its ${plural(n, 'campaign')} ${whereWords(market)} at once. ${lowSaid(row.low)}`,
    // The switch frees no campaign of the Brain for another helper (brain/kill-switch.ts): the rules do not take over there.
    rest: `On ${n === 1 ? 'this campaign' : 'these campaigns'} nobody else sets the bids then, only you. Elsewhere your rules and your plans go on.`,
    cancel: 'Keep running',
    confirm: 'Stop now',
    busy: 'Stopping…',
    tone: 'danger',
  }
}

/** The confirm before Start again: the stop's own market (a stop of every market seen from one market says so). */
export function startConfirmWords(row: BidRuleRow, market: string, stop: BrainStop): StopConfirmWords {
  const same = (stop.market ?? 'all') === (market && market !== 'all' ? market : 'all')
  const what = same ? `bids on its ${plural(worksOn(row, 'campaigns').total, 'campaign')} ${whereWords(stop.market)}` : `bids ${whereWords(stop.market)}`
  return {
    title: 'Start the Brain again?',
    line: `It changes ${what} again, inside your limits.`,
    rest: 'Your rules, your plans and your own changes go on.',
    cancel: 'Keep stopped',
    confirm: 'Start again',
    busy: 'Starting…',
    tone: 'primary',
  }
}

/** The code step's words (the DS StepUpModal), shown only when the API asks the code. */
export function startCodeWords(stop: BrainStop): { title: string; sentence: string; confirm: string } {
  return {
    title: 'Start the Brain again',
    sentence: `The Brain changes bids ${whereWords(stop.market)} again. Approving it takes the code from your authenticator app.`,
    confirm: 'Start again',
  }
}

// ── the requests ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface KillBody {
  op: 'kill' | 'end'
  lever: typeof BRAIN_STOP_LEVER
  why: string
  market?: string
  approve?: true
}

/** Stop: every product's bids in the market in view; All markets names no market (every market). */
export function stopBody(market: string): KillBody {
  return { op: 'kill', lever: BRAIN_STOP_LEVER, why: STOP_WHY, ...(market && market !== 'all' ? { market } : {}) }
}

/** Start again: ends the stop the row names, approved in the same click. */
export function startBody(stop: BrainStop): KillBody {
  return { op: 'end', lever: BRAIN_STOP_LEVER, why: START_WHY, ...(stop.market ? { market: stop.market } : {}), approve: true }
}

// ── the answers ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The kill door's answer (advertising-brain.routes.ts `ask`). */
export interface KillAnswer {
  approvalId: string
  status: string
  executeAfter?: string
  needsCode?: boolean
  approve?: { ok: boolean; code?: string; error?: string }
}

export interface StopNotice {
  tone: 'success' | 'info' | 'warning' | 'danger'
  title: string
  body: string | null
}

/** A stop's answer in words: done at once (what becomes of its bids stands in the box of the stop itself), waiting (it could not run now: the request waits in Approvals), or refused. */
export function stopNotice(out: { ok: true; body: KillAnswer } | { ok: false; words: string }): StopNotice {
  if (!out.ok) return { tone: 'danger', title: 'Not stopped', body: out.words }
  if (out.body.status === 'executed') return { tone: 'success', title: 'Brain stopped', body: null }
  return { tone: 'warning', title: 'Waiting for approval', body: out.body.approve?.error ?? 'It did not run now: the request waits in Approvals.' }
}

/** A Start again's answer in words: approved (and when it runs), or refused. A refused code (when one is asked) stays in the code step. */
export function startNotice(out: { ok: true; executeAfter?: string | null } | { ok: false; words: string }, now = Date.now()): StopNotice {
  if (!out.ok) return { tone: 'danger', title: 'Not started', body: out.words }
  const later = !!out.executeAfter && Date.parse(out.executeAfter) > now
  return { tone: later ? 'info' : 'success', title: later ? 'Starting again' : 'Brain started again', body: brainAskWords(out, now) }
}

/** While an approved Start again waits to run: the held words of the button, until the page reads again after it. */
export function startingHeld(executeAfter: string | null | undefined, now = Date.now()): string | null {
  return executeAfter && Date.parse(executeAfter) > now ? `Starting: ${brainAskWords({ executeAfter }, now).replace(/^Approved · /, '')}` : null
}
