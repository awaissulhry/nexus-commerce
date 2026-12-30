import { inWords, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { MOVE_COMMAND } from '@nexus/factory-domain/inventory/stock-now/acts'
import { Dec, parseDecimal, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { areasOf } from '../locations-depth/areas'
import { COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../../core/command'
import { frozenRefusal } from '../bin-moves/move'
import { placeOfScan } from '../bin-moves/hand'
import { assertWholeAnywhere, assertWholeWarehouse, placeOf, siteFor, stockContextOf } from '../ledger/access'
import { postMoves, type MoveDraft } from '../ledger/post-moves'
import { settleMoveTasksInCommand } from '../tasks/lifecycle'
import { lyingAt, oldestFirst } from './lying'
import { lockWhich, whichParts, type Which } from './which'

/**
 * "MOVE…" in one press (inventory.transfer; office and a floor device at its own site): all or a part of a material leaves one place for
 * another, whatever number of lots it is; the part comes from the oldest lot first. Leather moves hide by hide: all of them, or the ones
 * chosen. What is on hold moves only from hold place to hold place, until Quality says it is good. The put-away tasks it does are done with
 * it. It goes back whole for its Undo and later from the history (./acts).
 */

export interface MoveBody {
  readonly siteId: string
  readonly itemId: string
  readonly itemColourId?: string | null | undefined
  readonly fromLocationId: string
  /** The place by its id (picked), or by its code or label (typed, scanned). */
  readonly toLocationId?: string | null | undefined
  readonly toPlace?: string | null | undefined
  /** In the material's base unit; left out: all of it that lies there. */
  readonly quantity?: string | null | undefined
  readonly hideIds?: readonly string[] | null | undefined
  /** One lot only (a row that is one lot). */
  readonly lotId?: string | null | undefined
  /** The stock on hold there, not the usable one. */
  readonly onHold?: boolean | undefined
  /** Finished garments that wait for Quality: which of them go (./which). */
  readonly which?: readonly Which[] | null | undefined
  readonly note?: string | null | undefined
  readonly override?: OverrideInput | null | undefined
}

export type MoveRefusal = 'NOTHING_THERE' | 'NOT_ENOUGH' | 'SAME_PLACE' | 'HOLD_ONLY' | 'IN_ROLLS'
const refused = (code: MoveRefusal, words: string, it: string, facts: Readonly<Record<string, string>> = {}): DomainError =>
  new DomainError('conflict', words, [{ path: `refusal/${code}`, ...inWords(words, it) }, ...Object.entries(facts).map(([key, value]) => ({ path: `facts/${key}`, message: value }))], { en: words, it })

export async function moveStock(caller: CommandCaller, body: MoveBody, idempotencyKey?: string) {
  const context = stockContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_TRANSFER)
  const site = await siteFor(caller, body.siteId, INVENTORY_TRANSFER, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_TRANSFER, placeOf(site))
  const itemColourId = body.itemColourId ?? null
  const hideIds = [...new Set(body.hideIds ?? [])]
  const asked = body.quantity ? parseDecimal(body.quantity) : null
  if (body.quantity && (asked === null || !asked.gt(0))) throw new ValidationError('How much is above 0.', [{ path: 'body/quantity', ...inWords('A number above 0.', 'Un numero maggiore di 0.') }], 'La quantità è maggiore di 0.')
  if (!body.toLocationId && !body.toPlace?.trim()) throw new ValidationError('Say where it goes.', [{ path: 'body/toPlace', ...inWords('Name the place.', 'Indica il posto.') }], 'Di’ dove va.')
  const base = `${MOVE_COMMAND}:${idempotencyKey ?? `g-${newId()}`}`

  const { result } = await runCommand(
    caller,
    { name: MOVE_COMMAND, idempotencyKey, input: body },
    async (tools) => {
      const { tx } = tools
      const byId = body.toLocationId ? await tx.location.findUnique({ where: { id: body.toLocationId }, select: { id: true, code: true, name: true, kind: true, status: true, siteId: true } }) : null
      if (body.toLocationId && byId?.siteId !== site.id) throw new ValidationError('Not a place of this site.', [{ path: 'body/toLocationId', ...inWords('Not a place of this site.', 'Non è un posto di questo stabilimento.') }])
      const to = byId ?? (await placeOfScan(tx, site.id, body.toPlace!, 'body/toPlace'))
      if (to.id === body.fromLocationId) throw refused('SAME_PLACE', `It is in ${to.code} already.`, `È già in ${to.code}.`)
      if (to.status !== 'ACTIVE') throw new ValidationError(`${to.code} is not in use any more.`, [{ path: 'body/toPlace', ...inWords('Not in use any more.', 'Non è più in uso.') }], `${to.code} non è più in uso.`)
      const lying = (await lyingAt(tx, site.id, { itemId: body.itemId, itemColourId, ...(body.lotId ? { lotId: body.lotId } : {}) }))
        .filter((part) => part.place.id === body.fromLocationId && !part.place.away && (part.hold !== null) === (body.onHold === true) && (hideIds.length === 0 || (part.balance.hideId !== null && hideIds.includes(part.balance.hideId))))
        .sort(oldestFirst)
      if (lying.length === 0 || (hideIds.length > 0 && lying.length !== hideIds.length)) throw refused('NOTHING_THERE', 'It does not lie there any more. Look at the list again.', 'Non si trova più lì. Guarda di nuovo l’elenco.')
      // A lot on hold goes only to another hold place; a material without lots says the same in the ledger (or lets Quality pass).
      if (!(await areasOf(tx, [to.id])).get(to.id)?.hold && lying.some((part) => part.hold !== null && part.lot !== null)) throw refused('HOLD_ONLY', 'It is on hold: until Quality says it is good it goes only to a hold place.', 'È in sospeso: finché la Qualità non dice che è buono va solo in un posto di sospeso.')
      const lots = [...new Set(lying.flatMap((part) => (part.lot ? [part.lot.id] : [])))]
      if (lots.length > 0 && (await tx.fabricRoll.count({ where: { lotId: { in: lots }, locationId: body.fromLocationId } })) > 0) throw refused('IN_ROLLS', 'It lies there in rolls with their own tags: each roll moves by its tag.', 'Lì è in rotoli con il loro cartellino: ogni rotolo si sposta con il suo cartellino.')
      await frozenRefusal(tx, site.id, body.itemId, [lying[0]!.place, to].map((place) => ({ id: place.id, code: place.code, name: place.name, kind: place.kind, status: 'ACTIVE', labelCode: null })))
      const there = lying.reduce<Decimal>((sum, part) => sum.plus(part.balance.onHand), ZERO)
      const whole = lying.some((part) => part.balance.hideId !== null)
      if (whole && asked !== null && !asked.eq(there)) throw new ValidationError('Hides move whole: choose which ones.', [{ path: 'body/hideIds', ...inWords('Choose the hides.', 'Scegli le pelli.') }], 'Le pelli si spostano intere: scegli quali.')
      if (asked !== null && asked.gt(there)) throw refused('NOT_ENOUGH', `Only ${quantityText(there)} lie there.`, `Lì ce ne sono solo ${quantityText(there)}.`, { there: quantityText(there) })
      const finished = (await tx.item.findUnique({ where: { id: body.itemId }, select: { kind: true } }))?.kind === 'FINISHED'
      const fromFinished = (await areasOf(tx, [body.fromLocationId])).get(body.fromLocationId)?.finished === true
      if (finished && !fromFinished) await lockWhich(tx, site.id, [body.itemId])
      let left = asked ?? there
      const drafts: MoveDraft[] = []
      for (const part of lying) {
        const quantity = Dec.min(left, part.balance.onHand)
        if (!quantity.gt(0)) break
        left = left.minus(quantity)
        // A finished garment that waits for Quality: which one it is, when several of its size lie there.
        const garments = finished && part.balance.lotId === null && !fromFinished ? await whichParts(tx, { siteId: site.id, itemId: body.itemId, locationId: body.fromLocationId }, quantity.toNumber(), body.which, { asks: context.audience === 'office', path: 'body/which' }) : null
        const draft = { siteId: site.id, reason: 'TRANSFER', itemId: body.itemId, itemColourId, lotId: part.balance.lotId, hideId: part.balance.hideId, fromLocationId: body.fromLocationId, toLocationId: to.id, quantity: quantityText(quantity), note: body.note?.trim() || null } satisfies MoveDraft
        for (const garment of garments ?? [null]) drafts.push(garment ? { ...draft, quantity: String(garment.quantity), ofMoveId: garment.ofMoveId, garmentSerial: garment.garmentSerial } : draft)
      }
      if (drafts.length > 500) throw new ValidationError('That is more than one press can move. Move it in parts.', [{ path: 'body/hideIds', ...inWords('At most 500 at once.', 'Al massimo 500 in una volta.') }], 'È più di quanto si può spostare in una volta. Spostalo in più volte.')
      const posted = await postMoves(tools, drafts, { key: base, issuePath: () => 'body', byHand: true, ...(context.audience === 'office' ? { override: body.override ?? null } : {}) })
      await settleMoveTasksInCommand(tools, site.id, drafts.map((draft) => ({ itemId: draft.itemId, lotId: draft.lotId ?? null, hideId: draft.hideId ?? null, fromLocationId: draft.fromLocationId!, toLocationId: draft.toLocationId! })), null)
      const moved = posted.reduce<Decimal>((sum, move) => sum.plus(move.baseQuantity), ZERO)
      return { actId: posted[0]!.id, moved: quantityText(moved), hides: whole ? posted.length : null, to: { id: to.id, code: to.code, name: to.name } }
    },
    { ...COMMAND_SETTINGS, timeoutMs: 60_000 },
  )
  return result
}
