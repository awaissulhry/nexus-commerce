import type { FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import { linesOf, type GateLine, type GateMarket, type GateTarget } from '@nexus/factory-domain/compliance/gates/gate'
import { checkOf, notApplying, byGateOrder, ownerOf, type RequirementRow } from '@nexus/factory-domain/compliance/requirements/rules'
import { boardRowMeets, cellOf, cellWords, expiryMonths, needsAction, windowEnd, type ActionInput, type BoardStatus, type CellSummary } from '@nexus/factory-domain/compliance/status/board'
import { checkInBoth, notApplyingInBoth } from '@nexus/factory-domain/compliance/gates/in-italian'
import { gapTypeOf, type GapType } from '@nexus/factory-domain/compliance/reports/rules'
import { QUALITY_LOTS_VIEW } from '@nexus/factory-domain/quality/lab/permissions'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { categorySaid } from '@nexus/factory-domain/product/styles/rules'
import { STATUS_BOARD_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { actorOf, type OfficeContext } from '../../../core/context'
import { dayToSay, groupToday, ownDay } from '../../../core/today'
import { asksOf, choiceOf } from '../../../platform/list-filters/where'
import { officeOf, rulesClock, type Reader } from '../register-of-rules/common'
import { gateRequirements } from '../requirements/store'
import { searchWhere } from '../gates/events' // N33
import { checkerFor, checksAsked, readGateStyle, readMarkets, styleLabelTemplateId, type GateStyle } from '../gates/facts'
import { crViGapLots, expiriesOf } from '../reports/facts'
// B-W2b-288 (FU2:02): the markets a style is sold in (Style.marketCodes): a market it leaves out is "Not sold there".
import { boardMarketsOf, notSoldCell, rowStateOf, standingOf } from './markets'
import { CERTIFICATE_SCOPE } from '../certificates/certificates'
import { optionalStyleWall, styleReached } from '../wall' // fix-pr-8

/**
 * The compliance status board's reads (B-W2b-254; PRD-277, PRD-271; design compliance.status SCR-119, screens B-W2b-266):
 *
 *   GET /compliance/status/board     readiness tiles, the style × market matrix (each cell Ready / Missing n / Blocked /
 *                                    Expiring with what to fix first) and the top five "Needs action" lines
 *   GET /compliance/status/cell      one style × market: the requirement checklist (cs-cell) — every requirement with its
 *                                    state (Present / Missing / Expiring / Not needed / checked by a person), the evidence,
 *                                    who can fix it, the fix and the law
 *   GET /compliance/status/actions   every "Needs action" line (the board's "See all")
 *   GET /compliance/status/expiries  what expires in the next months (certificates), per month (cs-expiry)
 *
 * B-W2b-288 (FU2:02): a style that names the markets it is sold in (Style.marketCodes) is asked only there; a market it leaves
 * out is "Not sold there" (state NOT_SOLD: no line, never a gap); a style that names none is asked everywhere, as before. The
 * gate refusals feed is GET /compliance/gates/events. Reading needs
 * compliance.certificates.view; the styles of the companies a person's grants reach.
 */

const STYLES_MAX = 200
const DAY_MS = 24 * 60 * 60 * 1000


async function boardMarkets(db: Reader, codes: readonly string[] | undefined): Promise<GateMarket[]> {
  const all = [...(await readMarkets(db)).values()]
  return codes && codes.length > 0 ? all.filter((market) => codes.includes(market.code)) : all.filter((market) => market.switchedOn)
}

const cellTarget = (market: GateMarket): GateTarget => ({ key: market.code, label: '', colourwayId: null, colourwayCode: null, size: null, destination: market.code, market, sellsThere: true })

/** One style's lines per market (one checker for the style: its facts read once). */
async function styleLines(db: Reader, style: GateStyle, requirements: readonly RequirementRow[], markets: readonly GateMarket[], day: BusinessDate, now: Date): Promise<Map<string, GateLine[]>> {
  const check = await checkerFor(db, { style, labelTemplateId: await styleLabelTemplateId(db, style.row.id), day, checks: checksAsked(requirements, checkOf), marketCodes: markets.map((market) => market.code), targets: markets.map(cellTarget), subject: null })
  const out = new Map<string, GateLine[]>()
  for (const market of markets) {
    // The board is not a gate: `blocks` is read from each requirement; no override applies to a style × market cell.
    out.set(market.code, linesOf({ gate: 'SHIPMENT', style: style.subject, requirements, check, overrides: [], day, now }, cellTarget(market)))
  }
  return out
}

/** N33: the styles of the board a person reads (the bar's choices too). */
export const boardWall = (actor: Actor): Prisma.StyleWhereInput => ({
  AND: [
    scopeWhere(actor, CERTIFICATES_VIEW, { company: { field: 'companyId', nullable: true }, party: { field: 'brandPartyId', nullable: true } }) as Prisma.StyleWhereInput, // B-PR-10: by brand too
    // Styles in development and in production (an archived one sells nowhere).
    { status: { not: 'ARCHIVED' } },
  ],
})

interface StyleTerms {
  readonly companyId?: string | undefined
  readonly q?: string | undefined
  readonly brandId?: string | undefined
}
const styleWhere = (context: OfficeContext, query: StyleTerms, bar: BoardBar): Prisma.StyleWhereInput => ({
  AND: [
    boardWall(actorOf(context)),
    bar.brands ? { brandPartyId: { in: [...bar.brands] } } : {},
    bar.products ? { id: { in: [...bar.products] } } : {},
    query.companyId ? { companyId: query.companyId } : {},
    // B-W2b-266: one brand's styles (the board's brand picker).
    query.brandId ? { brandPartyId: query.brandId } : {},
    query.q ? { OR: [{ code: { contains: query.q, mode: 'insensitive' } }, { name: { contains: query.q, mode: 'insensitive' } }] } : {},
  ],
})

export interface BoardQuery {
  readonly companyId?: string | undefined
  readonly markets?: string | undefined
  readonly q?: string | undefined
  readonly limit?: number | undefined
  /** B-W2b-266: one brand's styles; one gap type (cells and "Needs action" over its lines only: `gapView`). */
  readonly brandId?: string | undefined
  readonly gap?: GapType | undefined
  readonly f?: string | undefined
}

/** N33: what the bar asks of the board (undefined: not asked). Gap and status are worked out per row, so a row is decided after its cells. */
interface BoardBar {
  readonly markets: readonly string[] | undefined
  readonly brands: readonly string[] | undefined
  readonly products: readonly string[] | undefined
  readonly gaps: readonly GapType[] | undefined
  readonly statuses: readonly BoardStatus[] | undefined
}
function barOf(context: OfficeContext, query: BoardQuery): BoardBar {
  const asks = asksOf(actorOf(context), STATUS_BOARD_FILTERS, query.f)
  return {
    markets: choiceOf(asks, 'market') ?? marketCodesOf(query.markets),
    brands: choiceOf(asks, 'brand'),
    products: choiceOf(asks, 'product'),
    gaps: (choiceOf(asks, 'gap') as readonly GapType[] | undefined) ?? (query.gap ? [query.gap] : undefined),
    statuses: choiceOf(asks, 'status') as readonly BoardStatus[] | undefined,
  }
}

const marketCodesOf = (value: string | undefined): string[] | undefined =>
  value
    ? value
        .split(',')
        .map((code) => code.trim())
        .filter((code) => code.length > 0)
    : undefined

function cellView(marketCode: string, cell: CellSummary) {
  return { marketCode, state: cell.state, words: cellWords(cell), missing: cell.missing, blocking: cell.blocking, expiring: cell.expiring, manual: cell.manual, blockedGates: [...cell.blockedGates], first: cell.first }
}

interface MatrixRow {
  readonly style: { readonly id: string; readonly code: string; readonly name: string; readonly companyId: string | null; readonly ppeCategory: string; readonly productType: string; readonly brand: { readonly id: string; readonly code: string; readonly name: string } | null; readonly soldUnderOurName: boolean; readonly marketCodes: string[] }
  readonly cells: (ReturnType<typeof cellView> & { readonly summary: CellSummary })[]
  readonly ready: boolean
  readonly blocked: boolean
}

/**
 * N33: a row as the bar asks it, or null when it is not one of its rows. A gap type (B-W2b-272's gap bars open the board with it): every
 * cell over the lines of the types asked only (`gapTypeOf`, the reports' own rule), a style with nothing of them left out; a market the
 * style is not sold in stays "Not sold there" (B-W2b-288). Then the row's state over those cells.
 */
function asAsked(row: MatrixRow, linesOfMarket: (marketCode: string) => readonly GateLine[], bar: Pick<BoardBar, 'gaps' | 'statuses'>): MatrixRow | null {
  let shown = row
  if (bar.gaps) {
    const gaps = bar.gaps
    const cells = row.cells.map((cell) => {
      if (cell.state === 'NOT_SOLD') return cell
      const summary = cellOf(linesOfMarket(cell.marketCode).filter((line) => gaps.includes(gapTypeOf(line))))
      return { ...cellView(cell.marketCode, summary), summary }
    })
    if (!cells.some((cell) => cell.state !== 'READY' && cell.state !== 'NOT_SOLD')) return null
    shown = { ...row, cells, ready: false, blocked: cells.some((cell) => cell.state === 'BLOCKED') }
  }
  return !bar.statuses || bar.statuses.some((status) => boardRowMeets(shown, status)) ? shown : null
}

/**
 * The matrix and its tiles (shared by the board and the actions list; B-W2b-272's compliance reports read it too). `rows`: every style
 * read; `shown`: the ones the bar asks (N33). A gap or a state is known only once a style's cells are worked out: the styles are then
 * read on, page after page, until the list is full — never a filter over the first page alone.
 */
export async function readMatrix(db: Reader, context: OfficeContext, query: BoardQuery) {
  const now = rulesClock().now()
  const day = await ownDay(db, query.companyId ?? null, now)
  const bar = barOf(context, query)
  const markets = await boardMarkets(db, bar.markets)
  const limit = Math.min(Math.max(query.limit ?? 100, 1), STYLES_MAX)
  const requirements = await gateRequirements(db)
  const rows: MatrixRow[] = []
  const shown: MatrixRow[] = []
  // B-W2b-272 (compliance reports): every cell's lines, for the coverage KPI (ANA-025) and the gaps by type.
  const cellLines: { readonly styleId: string; readonly marketCode: string; readonly lines: readonly GateLine[] }[] = []
  let missingLanguages = 0
  let more = false
  for (let last: string | null = null; ; ) {
    const styles: StyleRow[] = await db.style.findMany({ where: styleWhere(context, query, bar), select: STYLE_SELECT, orderBy: [{ code: 'asc' }, { id: 'asc' }], take: limit + 1, ...(last ? { cursor: { id: last }, skip: 1 } : {}) })
    const page = styles.slice(0, limit)
    more = styles.length > limit
    const brandIds = [...new Set(page.flatMap((style) => (style.brandPartyId ? [style.brandPartyId] : [])))]
    const brands = new Map((brandIds.length > 0 ? await db.party.findMany({ where: { id: { in: brandIds } }, select: { id: true, code: true, legalName: true, tradeName: true } }) : []).map((party) => [party.id, party]))
    for (const style of page) {
      const facts = await readGateStyle(db, style.id)
      if (!facts) continue
      // B-W2b-288 (FU2:02): only the markets the style is sold in are asked; the others are "Not sold there".
      const { asked, notSold } = boardMarketsOf(style.marketCodes, markets)
      const lines = asked.length > 0 ? await styleLines(db, facts, requirements, asked, day, now) : new Map<string, GateLine[]>()
      const cells = markets.map((market) => {
        if (notSold.has(market.code)) return { ...cellView(market.code, notSoldCell()), summary: notSoldCell() }
        const marketLines = lines.get(market.code) ?? []
        const summary = cellOf(marketLines)
        // B-W2b-266: the design's tile "Missing DoC or user-information languages" (= the cells `?gap=docLanguage` shows; a label's languages are the label gap).
        if (marketLines.some((line) => line.state === 'MISSING' && (line.check === 'doc.languages' || line.check === 'userInfo.languages'))) missingLanguages += 1
        cellLines.push({ styleId: style.id, marketCode: market.code, lines: marketLines })
        return { ...cellView(market.code, summary), summary }
      })
      const brand = style.brandPartyId ? brands.get(style.brandPartyId) : undefined
      const row: MatrixRow = {
        style: { id: style.id, code: style.code, name: style.name, companyId: style.companyId, ppeCategory: categorySaid(style), productType: style.productType, brand: brand ? { id: brand.id, code: brand.code, name: brand.tradeName ?? brand.legalName } : null, soldUnderOurName: style.soldUnderOurName, marketCodes: [...style.marketCodes] },
        cells,
        // B-W2b-288 (FU2:02): ready and blocked over the markets it is sold in.
        ...rowStateOf(cells),
      }
      rows.push(row)
      const kept = asAsked(row, (code) => lines.get(code) ?? [], bar)
      if (kept) shown.push(kept)
    }
    last = page[page.length - 1]?.id ?? null
    if (!more || !last || !(bar.gaps || bar.statuses) || shown.length >= limit) break
  }
  return { now, day, markets, rows, shown: shown.slice(0, limit), missingLanguages, more: more || shown.length > limit, unread: more, cellLines }
}

const STYLE_SELECT = { id: true, code: true, name: true, companyId: true, brandPartyId: true, soldUnderOurName: true, ppeCategory: true, protectionSaid: true, productType: true, marketCodes: true } as const satisfies Prisma.StyleSelect
type StyleRow = Prisma.StyleGetPayload<{ select: typeof STYLE_SELECT }>

/** Shipments not gone yet with a shipment refusal of the last 30 days and no override in force (the "held by a gate" tile). */
async function shipmentsHeld(db: Reader, context: OfficeContext, now: Date, words: string | undefined): Promise<number> {
  const refused = await db.gateEvent.findMany({
    where: { AND: [scopeWhere(actorOf(context), CERTIFICATES_VIEW, { company: 'companyId' }) as Prisma.GateEventWhereInput, { gate: 'SHIPMENT', outcome: 'REFUSED', createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } }, await searchWhere(db, words)] },
    select: { id: true, subjectId: true },
  })
  if (refused.length === 0) return 0
  const overridden = new Set(
    (await db.gateEvent.findMany({ where: { refusedEventId: { in: refused.map((row) => row.id) }, outcome: 'OVERRIDDEN', overrideUntil: { gt: now } }, select: { refusedEventId: true } })).map((row) => row.refusedEventId),
  )
  const subjects = [...new Set(refused.filter((row) => !overridden.has(row.id)).map((row) => row.subjectId))]
  if (subjects.length === 0) return 0
  // gh-c WS-CO-1 (wall sweep 12-07): the tile counts the shipments of the customers the person reaches (as gates/events.ts).
  return db.shipment.count({ where: { AND: [{ id: { in: subjects }, status: { in: ['DRAFT', 'PACKED'] } }, scopeWhere(actorOf(context), CERTIFICATES_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.ShipmentWhereInput] } })
}

type Matrix = Awaited<ReturnType<typeof readMatrix>>

/** What "Needs action" reads: the cells of the rows shown (N33: the bar narrows it as it narrows the matrix). */
function actionsOf(matrix: Matrix): ActionInput[] {
  const names = new Map(matrix.markets.map((market) => [market.code, market.name]))
  return matrix.shown.flatMap((row) => row.cells.filter((cell) => cell.state !== 'NOT_SOLD').map((cell) => ({ styleId: row.style.id, styleCode: row.style.code, marketCode: cell.marketCode, marketName: names.get(cell.marketCode) ?? cell.marketCode, cell: cell.summary })))
}

const certificateWhere = (context: OfficeContext): Prisma.CertificateWhereInput => scopeWhere(actorOf(context), CERTIFICATES_VIEW, CERTIFICATE_SCOPE) as Prisma.CertificateWhereInput

/** GET /compliance/status/board */
export async function statusBoard(request: FastifyRequest, query: BoardQuery) {
  const context = officeOf(request)
  return request.withClient(async (db) => {
    const matrix = await readMatrix(db, context, query)
    const within90 = windowEnd(matrix.day, 3)
    const expiring = await db.certificate.count({ where: { AND: [certificateWhere(context), { status: 'VALID', validTo: { gte: new Date(`${matrix.day}T00:00:00Z`), lte: new Date(`${within90}T00:00:00Z`) } }] } })
    const held = await shipmentsHeld(db, context, matrix.now, query.q) // N33: under the page's search, as the refusals its press shows
    // B-W2b-266: lots in stock without Cr VI evidence = the reports' open Cr VI gaps
    // (B-W2b-272 crViGapLots), counted for a reader of lots only (else null: the tile says it is not in the role).
    const actions = needsAction(actionsOf(matrix), 5)
    const actor = actorOf(context)
    const lotsWithoutCrVi = can(actor, QUALITY_LOTS_VIEW) ? await crViGapLots(db, { actor, company: null }) : null
    return {
      markets: matrix.markets.map((market) => ({ code: market.code, name: market.name, switchedOn: market.switchedOn })),
      tiles: {
        stylesReady: matrix.rows.filter((row) => row.ready).length,
        stylesBlocked: matrix.rows.filter((row) => row.blocked).length,
        certificatesExpiring90: expiring,
        lotsWithoutCrVi,
        missingLanguages: matrix.missingLanguages,
        shipmentsHeld: held,
      },
      tilesAtLeast: matrix.unread,
      rows: matrix.shown.map((row) => ({ ...row, cells: row.cells.map(({ summary: _summary, ...cell }) => cell) })),
      more: matrix.more,
      needsAction: actions,
      asOf: toUtcIso(matrix.now),
    }
  })
}

/** GET /compliance/status/actions — every "Needs action" line (at most 200). */
export async function statusActions(request: FastifyRequest, query: BoardQuery) {
  const context = officeOf(request)
  return request.withClient(async (db) => {
    const matrix = await readMatrix(db, context, query)
    return { ...needsAction(actionsOf(matrix), 200), asOf: toUtcIso(matrix.now) }
  })
}

/** GET /compliance/status/cell?styleId&market — the requirement checklist of one style × market (cs-cell). */
export async function statusCell(request: FastifyRequest, query: { readonly styleId: string; readonly market: string }) {
  const context = officeOf(request)
  const actor = actorOf(context)
  return request.withClient(async (db) => {
    const style = await readGateStyle(db, query.styleId)
    if (!style || !(style.row.companyId === null || can(actor, CERTIFICATES_VIEW, { companyId: style.row.companyId }))) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
    if (!(await styleReached(db, actor, CERTIFICATES_VIEW, style.row.id))) throw new NotFoundError('Style not found.', 'Il modello non si trova.') // fix-pr-8: the brand wall
    const market = (await readMarkets(db)).get(query.market)
    if (!market) throw new NotFoundError(`There is no market ${query.market}.`, `Il mercato ${query.market} non esiste.`)
    const now = rulesClock().now()
    const day = await ownDay(db, style.row.companyId, now)
    // B-W2b-288 (FU2:02): a market the style is not sold in asks nothing ("Not sold there"); the pop-up says where it is sold.
    const marketCodes = (await db.style.findUnique({ where: { id: style.row.id }, select: { marketCodes: true } }))?.marketCodes ?? []
    const standing = standingOf(marketCodes, market.code)
    if (standing === 'NOT_SOLD_THERE') {
      return {
        style: { id: style.row.id, code: style.row.code, name: style.row.name, ppeCategory: categorySaid(style.row), productType: style.row.productType, marketCodes: [...marketCodes] },
        market: { code: market.code, name: market.name, switchedOn: market.switchedOn },
        standing,
        cell: cellView(market.code, notSoldCell()),
        items: [],
        asOf: toUtcIso(now),
      }
    }
    const requirements = await gateRequirements(db)
    const lines = (await styleLines(db, style, requirements, [market], day, now)).get(market.code) ?? []
    const shown = new Set(lines.map((line) => line.requirement.code))
    const notNeeded = byGateOrder(requirements)
      .filter((requirement) => !shown.has(requirement.code))
      .map((requirement) => ({ requirement, why: notApplying(requirement, style.subject, market.code, day) ?? 'Does not apply.' }))
      .filter((entry) => entry.requirement.status === 'ACTIVE')
    const cell = cellOf(lines)
    const owner = (requirement: RequirementRow) => ownerOf(requirement)
    return {
      style: { id: style.row.id, code: style.row.code, name: style.row.name, ppeCategory: categorySaid(style.row), productType: style.row.productType, marketCodes: [...marketCodes] },
      market: { code: market.code, name: market.name, switchedOn: market.switchedOn },
      standing,
      cell: cellView(market.code, cell),
      items: [
        ...lines.map((line) => ({
          requirement: { id: line.requirement.id, code: line.requirement.code, name: line.requirement.name, nameI18n: { ...line.requirement.nameI18n }, legalReference: line.requirement.legalReference, explanationI18n: { ...line.requirement.explanationI18n }, blocks: [...line.requirement.blocks], lockedBlocks: [...line.requirement.lockedBlocks] },
          check: line.check,
          state: line.state,
          message: line.message,
          fix: line.fix,
          said: checkInBoth(line),
          evidence: line.evidence,
          who: line.who,
          fixPlace: line.fixPlace,
        })),
        ...notNeeded.map(({ requirement, why }) => ({
          requirement: { id: requirement.id, code: requirement.code, name: requirement.name, nameI18n: { ...requirement.nameI18n }, legalReference: requirement.legalReference, explanationI18n: { ...requirement.explanationI18n }, blocks: [...requirement.blocks], lockedBlocks: [...requirement.lockedBlocks] },
          check: checkOf(requirement),
          state: 'NOT_NEEDED' as const,
          message: why,
          fix: null,
          said: { message: notApplyingInBoth(why, requirement), fix: null },
          evidence: null,
          who: owner(requirement).who,
          fixPlace: owner(requirement).fix,
        })),
      ],
      asOf: toUtcIso(now),
    }
  })
}

/**
 * GET /compliance/status/expiries?months — what stops within the months (1-24, default 12), per month. B-W2b-266: the compliance
 * reports' calendar (B-W2b-272 `expiriesOf`): certificates in force (a brand's own stops with its base) and accepted supplier
 * declarations, each with its first valid day; and approved sustainability claims whose evidence stops (B-W2b-264: validUntil,
 * the claim's first day = its approval); within the reader's certificate view, every company it reaches. LWG comes later.
 */
export async function statusExpiries(request: FastifyRequest, query: { readonly months?: number | undefined }) {
  const context = officeOf(request)
  const months = Math.min(Math.max(query.months ?? 12, 1), 24)
  return request.withClient(async (db) => {
    const days = await groupToday(db, rulesClock().now())
    const day = dayToSay(days)
    const actor = actorOf(context)
    const answer = await expiriesOf(db, { actor, company: null, brand: null, today: day, sight: { certificates: true, register: false, lots: false, shipments: false } }, months, null)
    const claims = await db.sustainabilityClaim.findMany({
      where: { AND: [scopeWhere(actor, CERTIFICATES_VIEW, { company: 'companyId' }) as Prisma.SustainabilityClaimWhereInput, optionalStyleWall(actor, CERTIFICATES_VIEW), { status: 'APPROVED', validUntil: { gte: new Date(`${day}T00:00:00Z`), lte: new Date(`${answer.end}T00:00:00Z`) } }] },
      select: { id: true, companyId: true, code: true, kind: true, status: true, validUntil: true, approvedAt: true },
      orderBy: [{ validUntil: 'asc' }, { code: 'asc' }],
      take: 500,
    })
    const items = [
      ...answer.months.flatMap((month) => month.items),
      ...claims.map((row) => ({ recordType: 'SustainabilityClaim', recordId: row.id, label: row.code, validFrom: row.approvedAt ? businessDate(row.approvedAt, days.zone(row.companyId)) : null, validTo: row.validUntil!.toISOString().slice(0, 10), status: row.status, detail: row.kind, party: null, endsWithBase: false })),
    ]
    return { months: expiryMonths(items, day, months) as { month: string; count: number; items: typeof items }[], count: items.length, from: day, to: answer.end, asOf: toUtcIso(rulesClock().now()) }
  })
}
