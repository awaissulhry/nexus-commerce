/**
 * FBA v3 FB-20 — what Amazon really charged a Send-to-FBA plan, read from its settlement reports (board F58 Costs tab,
 * column "Settled (Amazon)", re-rating shown; F33 "Any Amazon fee above €0 always stops"). Pure: no I/O, no clock.
 *
 * Source: the V2 settlement flat file Nexus already stores whole (SettlementReport.rawBody, Phase 6.B ingester). Its
 * per-transaction lines carry `amount-description` (what the charge is), `amount` (charges negative) and id columns.
 *
 * Matching: a line belongs to the plan when one of its id columns (every header ending in "-id": shipment-id, order-id,
 * merchant-order-id, adjustment-id, …) equals, exactly, an id the plan owns: Amazon's FBA15… shipment confirmation id,
 * Amazon's sh… shipment id, or the inbound plan id (wf…). Exact equality only: a line that names none of them is not the
 * plan's, never a guess by date or amount.
 *
 * Kinds, from the description (lower case): "placement" → placement; "transport", "inbound pickup" or "partnered carrier"
 * → transport; "label" → labels; "prep", "polybag", "bubble", "tap(e|ing)" → prep; anything else → other.
 *
 * Re-rated up: settled − expected > FBA_SETTLED_TOLERANCE_CENTS. Expected is what Nexus booked or quoted (or €0 where no
 * Amazon service was asked for); unknown expected → diffCents and reRatedUp null. A kind with no settled line: null.
 */
import type { FbaComingLater } from './fba-send.js'

export const FBA_SETTLED_KINDS = ['placement', 'transport', 'prep', 'labels', 'other'] as const
export type FbaSettledKind = (typeof FBA_SETTLED_KINDS)[number]

/**
 * How far above what Nexus expected a settled charge may come before it counts as re-rated up, in cents. Nothing in
 * fba-limits / fba-exceptions sets one (the €0 fee stop is a pre-send check); €1.00 is a named default, an Owner question.
 */
export const FBA_SETTLED_TOLERANCE_CENTS = 100

/** One settlement line Nexus matched to the plan. `cents` > 0 = a charge, < 0 = a refund of one. */
export interface FbaSettlementLine {
  kind: FbaSettledKind
  description: string
  cents: number
  currency: string
  /** posted-date(-time) of the line, else the report's deposit / end date (ISO); null when none parses. */
  postedAt: string | null
  /** The plan's id the line named. */
  matchedId: string
  reportId: string
}

/** Where the expected number of a kind comes from. */
export type FbaSettledExpectedBasis = 'BOOKED' | 'QUOTED' | 'NO_AMAZON_SERVICE'

export interface FbaSettledExpected {
  cents: number | null
  /** null = any (an expected €0). */
  currency: string | null
  basis: FbaSettledExpectedBasis | null
}

export interface FbaSettledKindView {
  kind: FbaSettledKind
  /** Σ the kind's matched lines, a charge positive; null = no line yet (or mixed currencies). */
  settledCents: number | null
  currency: string | null
  /** The latest posted date among the kind's lines (ISO); null = none. */
  settledAt: string | null
  lines: number
  expectedCents: number | null
  expectedBasis: FbaSettledExpectedBasis | null
  /** settled − expected; null when either is not known. */
  diffCents: number | null
  /** diffCents > the tolerance; null when diffCents is null. */
  reRatedUp: boolean | null
}

/** FbaPlanView.settled (GET /api/fba/inbound/plans/:id only). */
export interface FbaPlanSettled {
  kinds: FbaSettledKindView[]
  /** Σ the kinds settled; null when nothing settled or the currencies differ. */
  totalCents: number | null
  currency: string | null
  /** The latest settledAt of any kind; null = nothing settled. */
  settledAt: string | null
  /** Settlement reports with their lines that were read for the plan. */
  reportsRead: number
  /** The kinds re-rated up, in kind order. */
  reRatedUp: FbaSettledKind[]
  toleranceCents: number
  /** Why a number is null, in plain words. */
  comingLater: FbaComingLater[]
}

/** The kind of a settlement line from its description (see the header). */
export function fbaSettledKindOf(description: string): FbaSettledKind {
  const d = description.toLowerCase()
  if (d.includes('placement')) return 'placement'
  if (d.includes('transport') || d.includes('inbound pickup') || d.includes('partnered carrier')) return 'transport'
  if (d.includes('label')) return 'labels'
  if (d.includes('prep') || d.includes('polybag') || d.includes('bubble') || /\btap(e|ing)\b/.test(d)) return 'prep'
  return 'other'
}

const isoOf = (v: string | undefined | null): string | null => {
  if (!v || !v.trim()) return null
  const t = Date.parse(v.trim())
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/**
 * The lines of one settlement flat file that name one of `ids` (see the header). The summary row (no description, no
 * amount line) and lines with no amount are left out.
 */
export function fbaSettlementLinesFor(
  rawBody: string,
  ids: ReadonlySet<string>,
  report: { reportId: string; currency: string; postedAt: string | null },
): FbaSettlementLine[] {
  if (ids.size === 0 || !rawBody) return []
  const rows = rawBody.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() !== '')
  if (rows.length < 2) return []
  const header = rows[0].split('\t').map((h) => h.trim().toLowerCase())
  const col = (name: string) => header.indexOf(name)
  const idCols = header.map((h, i) => (h.endsWith('-id') && h !== 'settlement-id' ? i : -1)).filter((i) => i >= 0)
  const descCol = col('amount-description')
  const typeCol = col('transaction-type')
  const amountCol = col('amount')
  const currencyCol = col('currency')
  const postedCols = [col('posted-date-time'), col('posted-date')].filter((i) => i >= 0)
  if (amountCol < 0 || idCols.length === 0) return []

  const out: FbaSettlementLine[] = []
  for (const row of rows.slice(1)) {
    const cells = row.split('\t').map((c) => c.trim())
    const matchedId = idCols.map((i) => cells[i] ?? '').find((v) => v !== '' && ids.has(v))
    if (!matchedId) continue
    const raw = cells[amountCol] ?? ''
    if (raw === '') continue
    const amount = Number(raw.replace(',', '.'))
    if (!Number.isFinite(amount) || amount === 0) continue
    const description = (descCol >= 0 ? cells[descCol] : '') || (typeCol >= 0 ? cells[typeCol] : '') || ''
    out.push({
      kind: fbaSettledKindOf(description),
      description,
      cents: -Math.round(amount * 100),
      currency: (currencyCol >= 0 ? cells[currencyCol] : '') || report.currency,
      postedAt: postedCols.map((i) => isoOf(cells[i])).find((v) => v !== null) ?? report.postedAt,
      matchedId,
      reportId: report.reportId,
    })
  }
  return out
}

const NOT_SETTLED_WORDS = "No Amazon settlement read into Nexus names this plan's shipments yet; Amazon settles about every two weeks."
const NO_REPORT_WORDS = 'No Amazon settlement report with its lines is stored for this market since the plan was made.'
const NOT_AT_AMAZON_WORDS = 'The plan has no Amazon id yet, so no settlement line can name it.'

/**
 * The plan's settled block: per kind the settled cents next to what Nexus expected. `idsKnown` false = the plan has no
 * Amazon id yet. Pure.
 */
export function fbaPlanSettled(i: {
  lines: readonly FbaSettlementLine[]
  expected: Readonly<Partial<Record<FbaSettledKind, FbaSettledExpected>>>
  reportsRead: number
  idsKnown: boolean
  toleranceCents?: number
}): FbaPlanSettled {
  const tolerance = i.toleranceCents ?? FBA_SETTLED_TOLERANCE_CENTS
  const comingLater: FbaComingLater[] = []
  const kinds = FBA_SETTLED_KINDS.map((kind): FbaSettledKindView => {
    const mine = i.lines.filter((l) => l.kind === kind)
    const currencies = [...new Set(mine.map((l) => l.currency))]
    const single = currencies.length === 1
    const settledCents = mine.length > 0 && single ? mine.reduce((s, l) => s + l.cents, 0) : null
    const currency = single ? currencies[0] : null
    const settledAt = mine.map((l) => l.postedAt).filter((v): v is string => v !== null).sort().at(-1) ?? null
    const exp = i.expected[kind] ?? { cents: null, currency: null, basis: null }
    if (mine.length > 0 && !single) comingLater.push({ field: `settled.${kind}`, words: `Amazon settled ${kind} in more than one currency; Nexus does not add them up.` })
    const comparable = settledCents !== null && exp.cents !== null && (exp.currency === null || exp.currency === currency)
    if (settledCents !== null && exp.cents !== null && !comparable) {
      comingLater.push({ field: `settled.${kind}.diffCents`, words: `Amazon settled ${kind} in ${currency}, Nexus expected ${exp.currency}: not compared.` })
    }
    const diffCents = comparable ? settledCents! - exp.cents! : null
    return {
      kind, settledCents, currency, settledAt, lines: mine.length,
      expectedCents: exp.cents, expectedBasis: exp.cents === null ? null : exp.basis,
      diffCents, reRatedUp: diffCents === null ? null : diffCents > tolerance,
    }
  })
  if (i.lines.length === 0) {
    comingLater.unshift({ field: 'settled', words: !i.idsKnown ? NOT_AT_AMAZON_WORDS : i.reportsRead === 0 ? NO_REPORT_WORDS : NOT_SETTLED_WORDS })
  }
  const settled = kinds.filter((k) => k.settledCents !== null)
  const currencies = new Set(settled.map((k) => k.currency))
  const mixed = kinds.some((k) => k.lines > 0 && k.settledCents === null) || currencies.size > 1
  return {
    kinds,
    totalCents: settled.length === 0 || mixed ? null : settled.reduce((s, k) => s + k.settledCents!, 0),
    currency: settled.length === 0 || mixed ? null : settled[0].currency,
    settledAt: kinds.map((k) => k.settledAt).filter((v): v is string => v !== null).sort().at(-1) ?? null,
    reportsRead: i.reportsRead,
    reRatedUp: kinds.filter((k) => k.reRatedUp === true).map((k) => k.kind),
    toleranceCents: tolerance,
    comingLater,
  }
}
