import type { FactoryClient } from '@nexus/factory-db'
import { SAMPLE_ROUND_RECORD, SAMPLE_SWATCH_RECORD, type Words } from '@nexus/factory-domain/approvals-out/kinds'
import { SWATCH_WORDS, type SwatchKind } from '@nexus/factory-domain/sales/sample-decisions/rules'
import { roundLabel, type SampleKind } from '@nexus/factory-domain/sales/samples/rules'
import type { CommandTx } from '../../../core/command'

/**
 * owr-s3-21: the label of a sample round ("SR-2026-0012 · Pre-production · round 2") and of a swatch ("JKT-01 · fabric LIN-200 GRY")
 * in both languages, built from their facts as their adapter writes them when the approval is asked
 * (modules/sales/sample-decisions/approvals: roundWords, swatchBasics). These records keep one label for every reader — the office
 * and the brand asked read the same number and codes — yet the label says a word of a language ("giro" / "round", "tessuto" /
 * "fabric"), and an approval's task keeps it only in the language it was asked in.
 *
 * `partyId`: the party whose rows alone are read (a partner's read: a round or a swatch of another party is never read, whatever
 * the request names); null: the office's read. A record not found is not labelled (the task's own label stays).
 */

type Client = FactoryClient | CommandTx

/** The records labelled here. */
export const SAMPLE_RECORDS: ReadonlySet<string> = new Set([SAMPLE_ROUND_RECORD, SAMPLE_SWATCH_RECORD])

/** A gate that still waits for its sample: not passed, and the work not started before it. Only then the sample is a wait of its order. */
export const GATE_WAITS = Object.freeze({ passedAt: null, overriddenAt: null })

/**
 * THE order of its customer a sample round is for, by round: the one whose gate waits for it (`waits`), else the one whose gate it was. Two such
 * orders: the first made. The party's own orders only, never a cancelled one. What waits on an order (sales/orders/waits.ts) and the question
 * itself (sales/sample-decisions/approvals.ts) both ask here, so one sample is one wait, of one order.
 */
export async function ordersOfRounds(client: Client, partyId: string, roundIds: readonly string[]): Promise<Map<string, { readonly id: string; readonly customerSeq: number | null; readonly waits: boolean }>> {
  if (roundIds.length === 0) return new Map()
  const gates = await client.orderGate.findMany({
    where: { sampleRoundId: { in: [...roundIds] }, salesOrder: { partyId, status: { not: 'CANCELLED' } } },
    select: { sampleRoundId: true, passedAt: true, overriddenAt: true, salesOrder: { select: { id: true, customerSeq: true, status: true } } },
    orderBy: [{ salesOrder: { createdAt: 'asc' } }, { salesOrderId: 'asc' }],
  })
  const out = new Map<string, { id: string; customerSeq: number | null; waits: boolean }>()
  for (const gate of gates) {
    // A closed order waits for nothing any more (sales/orders/waits.ts says none for it).
    const waits = gate.passedAt === null && gate.overriddenAt === null && gate.salesOrder.status !== 'CLOSED'
    const known = gate.sampleRoundId ? out.get(gate.sampleRoundId) : undefined
    if (gate.sampleRoundId && (!known || (waits && !known.waits))) out.set(gate.sampleRoundId, { id: gate.salesOrder.id, customerSeq: gate.salesOrder.customerSeq, waits })
  }
  return out
}

const present = (values: readonly (string | null)[]): string[] => [...new Set(values.filter((value): value is string => value !== null))]

export async function sampleLabelsOf(client: Client, partyId: string | null, records: readonly { readonly type: string; readonly id: string }[]): Promise<(type: string, id: string) => Words | null> {
  const idsOf = (type: string): string[] => present(records.filter((record) => record.type === type).map((record) => record.id))
  const own = partyId === null ? {} : { partyId }
  const roundIds = idsOf(SAMPLE_ROUND_RECORD)
  const rounds = new Map((roundIds.length === 0 ? [] : await client.sampleRound.findMany({ where: { id: { in: roundIds }, ...own }, select: { id: true, number: true, kind: true, roundNo: true } })).map((row) => [row.id, row] as const))
  const swatchIds = idsOf(SAMPLE_SWATCH_RECORD)
  const swatches = new Map((swatchIds.length === 0 ? [] : await client.sampleSwatch.findMany({ where: { id: { in: swatchIds }, ...own }, select: { id: true, kind: true, styleId: true, itemId: true, itemColourId: true, lotId: true } })).map((row) => [row.id, row] as const))
  // The codes a swatch's label says (its style, its material, the material's colour, the lot): of the swatches read above only.
  const codesOf = async (ids: string[], read: (ids: string[]) => Promise<{ id: string; code: string }[]>): Promise<Map<string, string>> => new Map((ids.length === 0 ? [] : await read(ids)).map((row) => [row.id, row.code] as const))
  const swatchRows = [...swatches.values()]
  const styles = await codesOf(present(swatchRows.map((row) => row.styleId)), (ids) => client.style.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } }))
  const items = await codesOf(present(swatchRows.map((row) => row.itemId)), (ids) => client.item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } }))
  const colours = await codesOf(present(swatchRows.map((row) => row.itemColourId)), (ids) => client.itemColour.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } }))
  const lots = await codesOf(present(swatchRows.map((row) => row.lotId)), (ids) => client.lot.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } }))

  return (type, id) => {
    if (type === SAMPLE_ROUND_RECORD) {
      const round = rounds.get(id)
      return round ? { it: `${round.number} · ${roundLabel(round.kind as SampleKind, round.roundNo, 'it')}`, en: `${round.number} · ${roundLabel(round.kind as SampleKind, round.roundNo, 'en')}` } : null
    }
    if (type === SAMPLE_SWATCH_RECORD) {
      const swatch = swatches.get(id)
      if (!swatch) return null
      const colour = swatch.itemColourId === null ? undefined : colours.get(swatch.itemColourId)
      const lot = swatch.lotId === null ? undefined : lots.get(swatch.lotId)
      const what = `${items.get(swatch.itemId) ?? ''}${colour === undefined ? '' : ` ${colour}`}${lot === undefined ? '' : ` · lot ${lot}`}`
      const style = styles.get(swatch.styleId) ?? ''
      const word = SWATCH_WORDS[swatch.kind as SwatchKind]
      return { it: `${style} · ${word.it} ${what}`, en: `${style} · ${word.en} ${what}` }
    }
    return null
  }
}
