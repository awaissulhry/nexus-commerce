/**
 * Outbound › Removals — the words and the sample of board O28Removals (plan U11). Framework-free: the tests import it.
 *
 * Coming later: the FBA removal tables exist, but no service or route reads or sends them. The page reads nothing and
 * writes nothing; every control that would write is held with its reason. The one sample row is the board's (FIXTURES
 * `removals.example`, a MOSS product — never AIRMESH) and is marked "Sample row, not live data" on screen.
 */
import type { Tone } from '@/design-system/primitives'
import { statusTone } from '../../../_ui/statusTone'

export type RemovalsView = 'open' | 'done'
export type RemovalType = 'RETURN' | 'DISPOSAL'
export type RemovalStatus =
  | 'DRAFT' | 'SENDING' | 'SENT' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'REJECTED' | 'FAILED'

export const REMOVALS_TITLE = 'Removals'
export const LATER_TAG = 'Coming later'
export const REMOVALS_SUBTITLE = 'Take units back from Amazon FBA, or have Amazon dispose of them'

/** Why New removal is held (the header's primary). */
export const NEW_REMOVAL_HELD = 'Coming later: FBA removals have no service or route yet'
/** Why Send to Amazon is held (the last step of "How it will work"). */
export const SEND_HELD = 'Coming later: no route sends a removal yet'

/** Visual pass (board O28): one line, the rest in its InfoTip. */
export const LATER_BANNER = {
  title: 'Coming later: removals are not read yet',
  description: 'Removals cannot be made or read here yet. The removal tables exist, but no service or route reads or sends them. Sending a removal is a live change '
    + 'to Amazon FBA stock and Amazon charges a removal fee per unit; Nexus shows it once Amazon has processed the order. '
    + 'Until then, removals are made in Seller Central.',
} as const

export const TOOLBAR_COUNT = 'Preview of the list'
export const SAMPLE_TAG = 'Sample row, not live data'
export const FOOT_WORDS = 'Coming later: this list reads nothing yet'
export const EMPTY_WORDS = { title: 'Nothing here in the preview', description: 'Completed and cancelled removals will show here.' } as const

export const REMOVALS_TABS: readonly { id: RemovalsView; label: string; key: string }[] = [
  { id: 'open', label: 'Open', key: '1' },
  { id: 'done', label: 'Done', key: '2' },
]
/** The page's ONE key hint (GridCard pager). */
export const REMOVALS_KEY_HINTS = [{ keyLabel: '1–2', label: 'Tabs' }] as const

/** The status words (the board's; the API's FBA removal statuses). */
export const STATUS_WORDS: Record<RemovalStatus, string> = {
  DRAFT: 'Draft', SENDING: 'Sending to Amazon', SENT: 'Sent', PENDING: 'Pending at Amazon', IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed', CANCELLED: 'Cancelled', REJECTED: 'Rejected by Amazon', FAILED: 'Failed',
}
/** Open = Amazon has it and has not finished; everything else is Done. */
export const OPEN_STATUSES: readonly RemovalStatus[] = ['SENT', 'PENDING', 'IN_PROGRESS']

export const TYPE_WORDS: Record<RemovalType, string> = { RETURN: 'Return to our warehouse', DISPOSAL: 'Dispose at Amazon' }

export interface SampleRemoval {
  id: string
  type: RemovalType
  sku: string
  title: string
  variant: string
  qty: number
  from: string
  to: string
  status: RemovalStatus
  source: string
  created: string
}

/** The board's one sample row (FIXTURES.json `removals.example`; product MOSS-BAG-GRN-12). */
export const SAMPLE_REMOVALS: readonly SampleRemoval[] = [{
  id: 'RMV-2291', type: 'RETURN', sku: 'MOSS-BAG-GRN-12', title: 'MOSS Tank Bag 12 L', variant: 'Green', qty: 4,
  from: 'Amazon IT FBA', to: 'IT-MAIN', status: 'IN_PROGRESS', source: 'Made in Seller Central', created: 'Thu 3 Dec',
}]

/** Where a removal is (visual pass, board O28): Amazon's steps, without dates (none is read). */
export const WHERE_STEPS: readonly { id: string; label: string }[] = [
  { id: 'requested', label: 'Requested' }, { id: 'shipped', label: 'Shipped by Amazon' }, { id: 'received', label: 'Received' }, { id: 'checked', label: 'Checked' },
]
/** The step a status is at: Sent / Pending = Requested, In progress = Shipped by Amazon, Completed = Checked; before
 *  Amazon (draft, sending) or stopped: -1. */
const STEP_OF: Partial<Record<RemovalStatus, number>> = { SENT: 0, PENDING: 0, IN_PROGRESS: 1, COMPLETED: 3 }

export interface WhereStep { id: string; label: string; state: 'done' | 'current' | 'todo'; since?: string }
export function whereSteps(status: RemovalStatus): WhereStep[] {
  const at = STEP_OF[status] ?? -1
  return WHERE_STEPS.map((x, i) => ({
    ...x,
    state: i < at ? 'done' : i === at ? 'current' : 'todo',
    ...(i === at ? { since: STATUS_WORDS[status].toLowerCase() } : {}),
  }))
}

export interface RemovalRow extends SampleRemoval {
  typeText: string
  statusText: string
  statusTone: Tone
  itemSub: string
  route: string
  where: WhereStep[]
}

export function removalRows(view: RemovalsView, rows: readonly SampleRemoval[] = SAMPLE_REMOVALS): RemovalRow[] {
  return rows
    .filter((r) => (view === 'open') === OPEN_STATUSES.includes(r.status))
    .map((r) => ({
      ...r,
      typeText: TYPE_WORDS[r.type],
      statusText: STATUS_WORDS[r.status],
      statusTone: statusTone(STATUS_WORDS[r.status]),
      itemSub: ` · ${r.variant} · × ${r.qty}`,
      route: `${r.from} → ${r.to}`,
      where: whereSteps(r.status),
    }))
}

export const STEPS_TITLE = 'New removal: how it will work'
export const STEPS_SUBTITLE = 'Coming later. Nothing on this preview sends anything.'
export const LAST_STEP = 2

const STEPS: readonly { label: string; detail: string }[] = [
  { label: 'Draft: SKUs, units, Return or Dispose', detail: 'Return comes back to IT-MAIN as an Inbound arrival.' },
  { label: 'Preview: Amazon checks the SKUs and units', detail: 'Up to 200 lines; units must be free at FBA.' },
  { label: 'A person sends it to Amazon', detail: 'Live Amazon change with removal fees. Never sent by a rule.' },
]

/** The steps as the board draws them: the current one in info, the ones before it done, the ones after it a hollow
 *  ring (`at: null`, with no "not yet" words: the board shows none). */
export function removalSteps(step: number): { key: string; label: string; detail: string; tone: Tone; at?: null }[] {
  return STEPS.map((s, i) => ({
    key: `step-${i}`, label: s.label, detail: s.detail, tone: i === step ? 'info' : i < step ? 'success' : 'neutral',
    ...(i > step ? { at: null } : {}),
  }))
}

export const clampStep = (n: number) => Math.max(0, Math.min(LAST_STEP, n))
