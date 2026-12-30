import type { Prisma } from '@nexus/factory-db'
import { inWords, DomainError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_COUNTS_MANAGE } from '@nexus/factory-domain/inventory/counts/permissions'
import { differs, quantityProblem } from '@nexus/factory-domain/inventory/counts/rules'
import { locatedKeyOf, quantityText, type LocatedKey } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_ADJUST } from '@nexus/factory-domain/inventory/permissions'
import { COUNT_NOW, stillSays } from '@nexus/factory-domain/inventory/stock-now/count'
import { AWAY_PLACES } from '@nexus/factory-domain/inventory/stock-now/rows'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { adjustmentCodes, applyInCommand, changed, countNumber, countsCommand, startInCommand, submitInCommand } from '../counts/counts'
import { balancesAt, heldByOtherCounts, siteLocations, subtreeOf } from '../counts/ledger-at'
import { insertCount, insertLine, lockSiteCounts, readLines, updateLine } from '../counts/store'
import { factsOf } from '../counts/views'
import { assertWholeWarehouse, officeContextOf, placeOf, siteFor } from '../ledger/access'
import { PARTY_SELECT, partyName } from '../stock/read-kit'
import { lockStock, readBalances } from '../ledger/post-moves'
import { lockReservations } from '../reservations/store'
import { lyingAt, type Lying } from './lying'

/**
 * "COUNT…" in one press: a place, or one material (at one of its places, or at all of them). The window shows what the app says lies there and
 * the person changes only what is different; the press starts the count, writes its numbers, submits it and corrects the stock, as ONE
 * command and as the same record every count is (../counts): its number, its lines, who counted, its value. Nothing of the four eyes is
 * lost: a big difference, or a rule the Owner set, still waits for a second person, and the stock changes only with their yes.
 *
 *   window   inventory.counts.manage over the site, a person who reaches every customer
 *   write    the same, and inventory.adjust to correct the stock; without it the count waits for a person who may
 */

export interface CountScope {
  readonly siteId: string
  readonly locationId?: string | null | undefined
  readonly itemId?: string | null | undefined
  /** With `itemId`: this colour of it only (null: the material without a colour); left out: every colour. */
  readonly itemColourId?: string | null | undefined
}

export interface CountLine {
  readonly locationId: string
  readonly itemId: string
  readonly itemColourId?: string | null | undefined
  readonly lotId?: string | null | undefined
  readonly hideId?: string | null | undefined
  /** What the window said lies there when it was opened. */
  readonly says: string
  readonly counted: string
}
export interface CountBody extends CountScope {
  readonly lines: readonly CountLine[]
  readonly note?: string | null | undefined
}

/** The reason a difference of a count is given when nobody picks one: the tenant's own "count error", else its first correction reason. */
const DEFAULT_REASONS = ['COUNT_ERROR', 'COUNT', 'RECOUNT'] as const

type CountRefusal = 'CHANGED' | 'TOO_MANY' | 'NOTHING' | 'BEING_COUNTED'
const refused = (code: CountRefusal, words: string, it: string, issues: readonly Issue[] = []): DomainError => new DomainError('conflict', words, [{ path: `refusal/${code}`, ...inWords(words, it) }, ...issues], { en: words, it })

const keyOf = (row: LocatedKey): string => locatedKeyOf(row)
const locatedOf = (siteId: string, line: Omit<CountLine, 'says' | 'counted'>): LocatedKey => ({ siteId, locationId: line.locationId, itemId: line.itemId, itemColourId: line.itemColourId ?? null, lotId: line.lotId ?? null, hideId: line.hideId ?? null })

async function scoped(caller: CommandCaller, scope: CountScope) {
  const context = officeContextOf(caller)
  const site = await siteFor(caller, scope.siteId, INVENTORY_COUNTS_MANAGE, 'siteId')
  assertWholeWarehouse(context, INVENTORY_COUNTS_MANAGE, placeOf(site))
  if (!scope.locationId && !scope.itemId) throw new ValidationError('Say what is counted: a place or a material.', [{ path: 'locationId', ...inWords('A place or a material.', 'Un posto o un materiale.') }], 'Di’ che cosa si conta: un posto o un materiale.')
  return { context, site, mayCorrect: can(actorOf(context), INVENTORY_ADJUST, { companyId: site.companyId, siteId: site.id }) }
}

/** GET /inventory/now/count: what the app says lies there, line by line. */
export async function countWindow(caller: CommandCaller, scope: CountScope) {
  const { site, mayCorrect } = await scoped(caller, scope)
  return caller.withClient(async (client) => {
    const locations = await siteLocations(client, site.id)
    if (scope.locationId && !locations.has(scope.locationId)) throw new NotFoundError('Place not found.')
    const inside = scope.locationId ? subtreeOf(locations, scope.locationId) : null
    const narrow: Prisma.StockMoveWhereInput = scope.itemId ? { itemId: scope.itemId } : {}
    const every = (await lyingAt(client, site.id, narrow)).filter((part) => !part.place.away && (inside === null || inside.has(part.place.id)))
    const mine = scope.itemColourId === undefined ? every : every.filter((part) => part.balance.itemColourId === scope.itemColourId)
    const items = new Map((await client.item.findMany({ where: { id: { in: [...new Set([...mine.map((part) => part.balance.itemId), ...(scope.itemId ? [scope.itemId] : [])])] } }, select: { id: true, code: true, name: true, kind: true, baseUom: true, tracking: true } })).map((row) => [row.id, row]))
    const colours = new Map((await client.itemColour.findMany({ where: { id: { in: [...new Set(mine.flatMap((part) => (part.balance.itemColourId ? [part.balance.itemColourId] : [])))] } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
    const place = scope.locationId ? locations.get(scope.locationId)! : null
    const placeRow = scope.locationId ? await client.location.findUnique({ where: { id: scope.locationId }, select: { id: true, code: true, name: true } }) : null
    const sort = (a: Lying, b: Lying) => a.place.code.localeCompare(b.place.code) || (items.get(a.balance.itemId)?.name ?? '').localeCompare(items.get(b.balance.itemId)?.name ?? '') || (a.lot?.code ?? '').localeCompare(b.lot?.code ?? '') || (a.hide?.code ?? '').localeCompare(b.hide?.code ?? '')
    const owners = new Map((await client.party.findMany({ where: { id: { in: [...new Set(mine.flatMap((part) => (part.lot?.ownerPartyId ? [part.lot.ownerPartyId] : [])))] } }, select: PARTY_SELECT })).map((row) => [row.id, row]))
    const taken = await heldByOtherCounts(client, site.id, newId(), mine.map((part) => part.balance))
    return {
      site: { id: site.id, code: site.code, name: site.name },
      place: place && placeRow ? placeRow : null,
      item: scope.itemId ? (items.get(scope.itemId) ? { id: scope.itemId, name: items.get(scope.itemId)!.name, colour: scope.itemColourId ? (colours.get(scope.itemColourId) ?? null) : null } : null) : null,
      lines: [...mine].sort(sort).slice(0, COUNT_NOW.lines).map((part) => {
        const item = items.get(part.balance.itemId)!
        return {
          locationId: part.place.id,
          place: part.place.code,
          item: { id: item.id, code: item.code, name: item.name, kind: item.kind as string, baseUom: item.baseUom as Uom },
          colour: part.balance.itemColourId ? { id: part.balance.itemColourId, name: colours.get(part.balance.itemColourId) ?? '' } : null,
          lot: part.lot ? { id: part.lot.id, code: part.lot.code } : null,
          owner: part.lot?.ownerPartyId ? (partyName(owners.get(part.lot.ownerPartyId))?.name ?? null) : null,
          hide: part.hide,
          onHold: part.hold !== null,
          says: quantityText(part.balance.onHand),
        }
      }),
      tooMany: mine.length > COUNT_NOW.lines,
      /** Open counts that hold some of it: finished or cancelled first. */
      countedBy: [...new Set(taken.map((entry) => entry.number))].sort(),
      mayCorrect,
    }
  })
}

/** POST /inventory/now/count: the whole count in one press. */
export async function countNow(caller: CommandCaller, body: CountBody, idempotencyKey?: string) {
  const { context, site, mayCorrect } = await scoped(caller, body)
  if (body.lines.length > COUNT_NOW.lines) throw new ValidationError(`At most ${COUNT_NOW.lines} lines in one press.`, [{ path: 'body/lines', ...inWords(`At most ${COUNT_NOW.lines}.`, `Al massimo ${COUNT_NOW.lines}.`) }], `Al massimo ${COUNT_NOW.lines} righe in una volta.`)
  const typed = new Map<string, { readonly line: CountLine; readonly index: number }>()
  const issues: Issue[] = []
  body.lines.forEach((line, index) => {
    const problem = quantityProblem(line.counted, `body/lines/${index}/counted`, line.hideId ? line.says : null)
    if (problem) issues.push(problem)
    const key = keyOf(locatedOf(site.id, line))
    if (typed.has(key)) issues.push({ path: `body/lines/${index}`, ...inWords('This is in the count twice.', 'È due volte nella conta.') })
    typed.set(key, { line, index })
  })
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  const { result } = await countsCommand(
    caller,
    { name: 'inventory.countNow', idempotencyKey, input: body },
    async (tools) => {
      const { tx, now } = tools
      const locations = await siteLocations(tx, site.id)
      if (body.locationId && !locations.has(body.locationId)) throw new NotFoundError('Place not found.')
      const inside = body.locationId ? subtreeOf(locations, body.locationId) : null
      // The site's counts first, then the number, as the way back of a count does it: two people at once wait for each other in one order.
      await lockSiteCounts(tx, context.tenantId, site.id)
      const id = newId()
      const issued = await countNumber(tools, site.companyId, id, null)
      const draft = await insertCount(tools, { id, companyId: site.companyId, siteId: site.id, number: issued.formatted, kind: 'CYCLE', locationId: body.locationId ?? null, itemId: body.itemId ?? null, lotId: null, itemKind: null, inventoryDate: null, countTeam: null, note: body.note?.trim().slice(0, COUNT_NOW.note) || null, createdById: context.actorId, freezeMoves: false })
      changed(tools, draft, 'CREATED', null, 0)
      // One colour of a material, and never what is outside the house: nothing is written as counted that nobody saw.
      const away = new Set((await tx.location.findMany({ where: { siteId: site.id, kind: { in: [...AWAY_PLACES] as Prisma.EnumLocationKindFilter['in'] } }, select: { id: true } })).map((place) => place.id))
      const counts = (key: LocatedKey): boolean => (body.itemColourId === undefined || key.itemColourId === body.itemColourId) && !away.has(key.locationId)
      // Nobody takes or gives any of it while it is counted: the locks a give and a move take, in their order (the site's counts, the
      // reservations of each material, then each shelf's stock). What another person is writing is waited for, and then it is in the numbers.
      const there = (await balancesAt(tx, { siteId: site.id, locationIds: inside, itemId: body.itemId ?? null }, now)).filter((balance) => balance.onHand.gt(0) && counts(balance))
      const keys = [...new Map([...there, ...[...typed.values()].map(({ line }) => locatedOf(site.id, line))].map((key) => [keyOf(key), key])).values()]
      await lockReservations(tx, context.tenantId, keys)
      await lockStock(tx, context.tenantId, keys)
      const started = await startInCommand(tools, draft, null, counts)
      const lines = await readLines(tx, started.id)
      // The count is written as of its start; a move somebody dated after it is in the shelf's balance alone. Both say the same, or it is told.
      const balances = await readBalances(tx, [...keys, ...lines.map((line) => ({ ...line, siteId: site.id }))])
      const nowAt = (key: string): string => quantityText(balances.get(key) ?? ZERO)
      const codes = await adjustmentCodes(tx)
      const reasonCode = DEFAULT_REASONS.find((code) => codes.has(code)) ?? [...codes].sort()[0] ?? null
      const differences: { name: string; by: string }[] = []
      const moved: Issue[] = []
      const seen = new Set<string>()
      let seq = lines.at(-1)?.seq ?? 0
      for (const line of lines) {
        const key = keyOf(line)
        seen.add(key)
        const given = typed.get(key)
        const says = line.expectedQuantity.toString()
        // Somebody moved or used it since the window was opened: never written as a difference.
        const same = stillSays(says, nowAt(key))
        if (given && !(same && stillSays(given.line.says, says))) moved.push({ path: `body/lines/${given.index}/says`, message: nowAt(key) })
        if (!given) moved.push({ path: `changed/${line.locationId}`, message: nowAt(key) })
        const counted = quantityText(given?.line.counted ?? says)
        const written = await updateLine(tools, line, { countedQuantity: counted, countedAt: now, countedById: context.actorId, ...(new Dec(counted).eq(says) ? {} : { reasonCode }) }, undefined)
        if (differs(factsOf(written))) differences.push({ name: line.itemId, by: quantityText(new Dec(counted).minus(says)) })
      }
      for (const [key, { line, index }] of typed) {
        if (seen.has(key)) continue
        // Nothing of it lay there when the count began: what was said to lie there is gone; what was found there is a line of its own.
        if (!new Dec(line.says).isZero() || !stillSays(nowAt(key), '0')) {
          moved.push({ path: `body/lines/${index}/says`, message: nowAt(key) })
          continue
        }
        if (!new Dec(line.counted).gt(0)) continue
        seq += 10
        differences.push({ name: line.itemId, by: quantityText(line.counted) })
        await foundLine(line, index, seq)
      }
      if (moved.length > 0) throw refused('CHANGED', 'Something there was moved or used while you counted. Look at the new numbers.', 'Lì qualcosa è stato spostato o usato mentre contavi. Guarda i numeri nuovi.', moved)
      if (lines.length === 0 && differences.length === 0) throw refused('NOTHING', 'Nothing lies there and nothing was found there.', 'Lì non c’è nulla e nulla è stato trovato.')
      const { row: submitted, asked } = await submitInCommand(tools, started, context.actorId)
      const waits = asked || submitted.approvalRequired ? ('SECOND_PERSON' as const) : !mayCorrect ? ('CORRECTION' as const) : null
      const applied = waits === null ? await applyInCommand(tools, submitted, context.actorId) : null
      return { count: { id: started.id, number: started.number }, lines: lines.length, differences: differences.length, waits, actId: applied?.moves[0]?.id ?? null }

      async function foundLine(line: CountLine, index: number, at: number): Promise<void> {
        const path = `body/lines/${index}`
        const item = isUuid(line.itemId) ? await tx.item.findUnique({ where: { id: line.itemId }, select: { id: true, tracking: true } }) : null
        if (!item || !locations.has(line.locationId) || (inside && !inside.has(line.locationId)) || (body.itemId && body.itemId !== line.itemId)) throw new ValidationError('This is outside the count.', [{ path, ...inWords('Outside the count.', 'Fuori dalla conta.') }], 'È fuori dalla conta.')
        // A lot or a hide found where none was has its own code to name: the count's page adds it.
        if (item.tracking !== 'NONE' || line.lotId || line.hideId) throw new ValidationError('A lot or a hide that was found is added on the page of the count.', [{ path, ...inWords('Add it on the page of the count.', 'Aggiungilo nella pagina della conta.') }], 'Un lotto o una pelle trovati si aggiungono nella pagina della conta.')
        const key = locatedOf(site.id, line)
        const others = await heldByOtherCounts(tx, site.id, started.id, [key])
        if (others.length > 0) throw refused('BEING_COUNTED', `Count ${others[0]!.number} counts it now.`, `La conta ${others[0]!.number} lo sta contando proprio ora.`)
        await insertLine(tools, { id: newId(), siteId: site.id, countId: started.id, seq: at, locationId: line.locationId, itemId: line.itemId, itemColourId: line.itemColourId ?? null, lotId: null, hideId: null, origin: 'ADDED', expectedQuantity: quantityText('0'), countedQuantity: quantityText(line.counted), countedAt: now, countedById: context.actorId, reasonCode, reasonNote: null, createdById: context.actorId })
      }
    },
    true,
  )
  return result
}
