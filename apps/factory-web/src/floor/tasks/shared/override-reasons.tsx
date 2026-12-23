import type { ReactNode } from 'react'
import { BadgeCheck, Clock, Hourglass, ListChecks, MessageSquareText, UserRoundCheck, UserRoundX, UsersRound, Wrench, Zap } from 'lucide-react'
import type { ReasonTile } from '@nexus/ui/floor/ReasonGrid/index'
import { OVERRIDE_REASONS, overrideReasonLabel } from '@nexus/factory-domain/production/guards/rules'

/**
 * owr-b-64 — the floor's override reason TILES, ONE copy for every floor override window (the tablet's team-leader override, the phone's
 * "Do it anyway…"): the domain's OVERRIDE_REASONS (design operation.override: "a reason tile"), each with its icon and its words in the
 * person's language (en, it, ur — a list without Urdu words shows English). The icon map moved here from scans/view/OverrideDialog.tsx.
 */
export const OVERRIDE_TILE_ICONS: Readonly<Record<string, ReactNode>> = {
  COUNTED_AGAIN: <ListChecks />,
  EARLIER_LATE: <Clock />,
  COVERING_LINE: <UsersRound />,
  BACK_FROM_REWORK: <Wrench />,
  OTHER: <MessageSquareText />,
  LEADER_SAID: <UserRoundCheck />,
  QUALITY_SAID: <BadgeCheck />,
  QUALITY_COMES: <Hourglass />,
  NOT_THIS_ONE: <ListChecks />,
  GOOD_HERE: <BadgeCheck />,
  NOT_HERE: <UserRoundX />,
  URGENT: <Zap />,
  OTHER_WAITS: <Hourglass />,
  KNOWS_WORK: <BadgeCheck />,
  WITH_SOMEBODY: <UsersRound />,
  NOBODY_FREE: <UserRoundX />,
}

/** One ready answer of the window (the record keeps its English words). */
export interface ReadyReason {
  readonly code: string
  readonly label: { readonly it: string; readonly en: string; readonly ur: string }
  readonly needsNote: boolean
}

const ready = (code: string, en: string, it: string, ur: string): ReadyReason => ({ code, label: { en, it, ur }, needsNote: false })
const OTHER: ReadyReason = OVERRIDE_REASONS.find((reason) => reason.code === 'OTHER')!
const LEADER_SAID = ready('LEADER_SAID', 'The team leader asked for it', 'Lo ha chiesto il capo squadra', 'ٹیم لیڈر نے کہا ہے')
const URGENT = ready('URGENT', 'This one is urgent', 'Questo è urgente', 'یہ جلدی کا کام ہے')

const HELD = [ready('QUALITY_SAID', 'Quality said it may go on', 'La Qualità ha detto che può andare avanti', 'کوالٹی نے کہا ہے کہ یہ آگے جا سکتی ہے'), ready('NOT_THIS_ONE', 'The problem is not in this basket', 'Il problema non è in questo cesto', 'مسئلہ اس ٹوکری میں نہیں ہے'), LEADER_SAID, OTHER]
const FIRST_PIECE = [ready('GOOD_HERE', 'The first piece was looked at and is good', 'Il primo capo è stato guardato e va bene', 'پہلا کپڑا دیکھ لیا گیا ہے اور ٹھیک ہے'), ready('QUALITY_COMES', 'Quality is on the way', 'La Qualità sta arrivando', 'کوالٹی والے آ رہے ہیں'), LEADER_SAID, OTHER]
const TAKE_OVER = [ready('NOT_HERE', 'That person is not here now', 'Quella persona ora non c’è', 'وہ شخص ابھی یہاں نہیں ہے'), LEADER_SAID, URGENT, OTHER]
const ANOTHER_FIRST = [URGENT, ready('OTHER_WAITS', 'The other basket has to wait', 'L’altro cesto deve aspettare', 'دوسری ٹوکری کو انتظار کرنا ہے'), LEADER_SAID, OTHER]
const LEARNING = [ready('WITH_SOMEBODY', 'Somebody who knows this work is there too', 'C’è anche chi conosce questo lavoro', 'یہ کام جاننے والا بھی ساتھ ہے'), ready('KNOWS_WORK', 'This work is known from before', 'Questo lavoro è già conosciuto', 'یہ کام پہلے سے آتا ہے'), ready('NOBODY_FREE', 'Nobody else is free', 'Nessun altro è libero', 'اور کوئی فارغ نہیں ہے'), OTHER]

/**
 * What a person can answer with one tap depends on what stopped them: "The earlier operation is recorded later" says nothing about a first piece that
 * nobody looked at. A stop with no answers of its own keeps the general ones.
 */
const REASONS_OF: Readonly<Record<string, readonly ReadyReason[]>> = {
  QUALITY_HOLD: HELD,
  WORK_ORDER_ON_HOLD: HELD,
  FIRST_PIECE_PENDING: FIRST_PIECE,
  TAKE_OVER_OTHER_TEAM: TAKE_OVER,
  TAKE_OVER_RUNNING: TAKE_OVER,
  OTHER_RUNNING: ANOTHER_FIRST,
  BUNDLE_RUNNING: TAKE_OVER,
  OVERRIDE_REASON_NEEDED: LEARNING,
}
/** Every ready answer there is, to say a kept one in the reader's language. */
export const ALL_REASONS: readonly ReadyReason[] = [...OVERRIDE_REASONS, ...new Set(Object.values(REASONS_OF).flat())].filter((reason, index, all) => all.findIndex((other) => other.code === reason.code) === index)

export const readyReasonsOf = (codes: readonly string[]): readonly ReadyReason[] => codes.map((code) => REASONS_OF[code]).find((reasons) => reasons !== undefined) ?? OVERRIDE_REASONS

/** The tiles for the floor's ReasonGrid. */
export const overrideTiles = (reasons: readonly { readonly code: string; readonly label: { readonly it: string; readonly en: string; readonly ur?: string } }[], locale: string): ReasonTile[] =>
  reasons.map((reason) => ({ id: reason.code, label: overrideReasonLabel(reason, locale), icon: OVERRIDE_TILE_ICONS[reason.code] ?? <MessageSquareText />, tone: 'primary' }))
