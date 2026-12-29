import { inWords, DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { locatedKeyOf, quantityText, type LocatedKey } from '@nexus/factory-domain/inventory/ledger/moves'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools } from '../../../core/command'
import { adjustmentCodes, changed, countNumber, startInCommand, submitInCommand } from '../counts/counts'
import { heldByOtherCounts } from '../counts/ledger-at'
import { COUNT_COLUMNS, insertCount, insertLine, LINE_COLUMNS, lockSiteCounts, readLines, updateLine } from '../counts/store'
import { lockStock, readBalances } from '../ledger/post-moves'
import { lockReservations } from '../reservations/store'

/**
 * THE WAY BACK OF A COUNT THAT NEEDED A SECOND PERSON needs one too: its press writes a count of the same places with what lay there before
 * it, and that count waits for a yes like every big one (Stock › Counts). Nothing moves until then; what was used or moved since stays used
 * and moved, because only the difference goes back. The audit row on the first count names the second, so the history says that it waits.
 */
export const COUNT_BACK_ASKED = 'inventory.countBackAsked'
const DEFAULT_REASONS = ['COUNT_ERROR', 'COUNT', 'RECOUNT'] as const

const refused = (code: string, words: string, it: string, issues: readonly Issue[] = []): DomainError => new DomainError('conflict', words, [{ path: `refusal/${code}`, ...inWords(words, it) }, ...issues], { en: words, it })

export async function askCountBack(tools: CommandTools, by: { readonly tenantId: string; readonly actorId: string }, countId: string, moves: readonly { readonly id: string; readonly toLocationId: string | null; readonly baseQuantity: { toString(): string } }[], note: string | null): Promise<{ id: string; number: string }> {
  const { tx, now } = tools
  const { tenantId, actorId } = by
  const count = await tx.stockCount.findUniqueOrThrow({ where: { id: countId }, select: COUNT_COLUMNS })
  const lines = await tx.stockCountLine.findMany({ where: { countId, moveId: { in: moves.map((move) => move.id) } }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } })
  const goesBack = new Map(moves.map((move) => [move.id, new Dec(move.baseQuantity.toString()).times(move.toLocationId ? -1 : 1)]))
  const keyOf = (line: LocatedKey): string => locatedKeyOf(line)
  const keys = lines.map((line): LocatedKey => ({ siteId: count.siteId, locationId: line.locationId, itemId: line.itemId, itemColourId: line.itemColourId, lotId: line.lotId, hideId: line.hideId }))
  const wanted = new Map<string, Decimal>(lines.map((line, index) => [keyOf(keys[index]!), goesBack.get(line.moveId!)!]))

  await lockSiteCounts(tx, tenantId, count.siteId)
  await lockReservations(tx, tenantId, keys)
  await lockStock(tx, tenantId, keys)
  const others = await heldByOtherCounts(tx, count.siteId, newId(), keys)
  if (others.length > 0) throw refused('BEING_COUNTED', `Count ${others[0]!.number} counts some of it now.`, `La conta ${others[0]!.number} ne sta contando una parte proprio ora.`)
  const balances = await readBalances(tx, keys)
  const counted = (key: string): Decimal => (balances.get(key) ?? ZERO).plus(wanted.get(key)!)
  if ([...wanted.keys()].some((key) => counted(key).lt(0))) throw new DomainError('conflict', 'Some of what this count found was used or moved since.', [{ path: 'body', ...inWords('Used or moved since.', 'Usato o spostato nel frattempo.') }], { en: 'Some of what this count found was used or moved since.', it: 'Una parte di ciò che questa conta ha trovato è stata usata o spostata nel frattempo.' })

  const id = newId()
  const { formatted: number } = await countNumber(tools, count.companyId, id, null)
  const draft = await insertCount(tools, { id, companyId: count.companyId, siteId: count.siteId, number, kind: 'CYCLE', locationId: count.locationId, itemId: count.itemId, lotId: count.lotId, itemKind: count.itemKind, inventoryDate: null, countTeam: null, note: `Takes back count ${count.number}${note ? `: ${note}` : '.'}`, createdById: actorId, freezeMoves: false })
  changed(tools, draft, 'CREATED', null, 0)
  const started = await startInCommand(tools, draft, null, (key) => wanted.has(keyOf(key)))
  const codes = await adjustmentCodes(tx)
  const reasonCode = DEFAULT_REASONS.find((code) => codes.has(code)) ?? [...codes].sort()[0] ?? null
  const held = await readLines(tx, started.id)
  const seen = new Set<string>()
  for (const line of held) {
    const key = keyOf({ ...line, siteId: count.siteId })
    seen.add(key)
    // Moves dated after this moment (another clock) would be written twice: ask again a moment later.
    if (!new Dec(line.expectedQuantity.toString()).eq(balances.get(key) ?? ZERO)) throw refused('CHANGED', 'Something of it was moved in this moment. Try again.', 'Una parte è stata spostata in questo momento. Riprova.')
    await updateLine(tools, line, { countedQuantity: quantityText(counted(key)), countedAt: now, countedById: actorId, reasonCode }, undefined)
  }
  let seq = held.at(-1)?.seq ?? 0
  for (const [index, line] of lines.entries()) {
    const key = keyOf(keys[index]!)
    if (seen.has(key)) continue
    seq += 10
    await insertLine(tools, { id: newId(), siteId: count.siteId, countId: started.id, seq, locationId: line.locationId, itemId: line.itemId, itemColourId: line.itemColourId, lotId: line.lotId, hideId: line.hideId, origin: 'ADDED', expectedQuantity: quantityText('0'), countedQuantity: quantityText(counted(key)), countedAt: now, countedById: actorId, reasonCode, reasonNote: null, createdById: actorId })
  }
  await submitInCommand(tools, started, actorId, { second: true })
  tools.audit({ action: COUNT_BACK_ASKED, recordType: 'StockCount', recordId: count.id, companyId: count.companyId, siteId: count.siteId, after: { countId: started.id, number }, ...(note ? { reason: note } : {}) })
  return { id: started.id, number }
}
