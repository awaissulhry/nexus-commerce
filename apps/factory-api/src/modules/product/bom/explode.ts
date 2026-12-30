import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import type { ExplosionQuery, ExplosionView } from '@nexus/factory-domain/product/bom-structure/contracts'
import { explodeExact, materialTotals, roundExplosion, type ExplodeLine, type ExplodeRevision } from '@nexus/factory-domain/product/bom-structure/explode'
import { MAX_BOM_LEVELS } from '@nexus/factory-domain/product/bom-structure/rules'
import { decimalText, roundTo } from '@nexus/factory-domain/product/units/units'
import type { CommandCaller } from '../../../core/command'
import { readStructures, readTargets, type Reader, type StructureRecord, type TargetRecord } from '../bom-structure/store'
import { readLinesOf, readMaterials, readRevisionFor, ROUND, type LineRecord, type MaterialFacts } from './store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The multi-level BOM explosion (B-W2b-223; PRD-078): a revision and every sub-assembly below it read level by level (W1's
 * lines with their sizes and grid, B-W2b-211's structure columns, each revision's style range, colourways and output), then
 * walked by factory-domain product/bom-structure/explode. THE one reader of a BOM with its sub-assemblies: planning (the
 * component's own need and its materials), the subcontract kit (the lines for the workshop, the customer's material) and
 * cost (the leaves) call `readExplosion` and `explodeExact` instead of reading one revision's lines (W1's single level).
 * The route GET …/bom/explosion (modules/product/bom-structure) answers it for a person.
 */

/** A revision as the explosion reads it, with its style's name. */
export type ExplosionRevision = ExplodeRevision & { readonly name: string }

export interface ExplosionRead {
  readonly top: ExplosionRevision
  readonly revisions: ReadonlyMap<string, ExplosionRevision>
  readonly materials: ReadonlyMap<string, MaterialFacts>
}

/** A revision and its sub-assemblies to MAX_BOM_LEVELS, with every material they name (one revision not found: left out). */
export async function readExplosion(db: Reader, revisionId: string): Promise<ExplosionRead | null> {
  return (await readExplosions(db, [revisionId])).get(revisionId) ?? null
}

/**
 * Several revisions' explosions, each as `readExplosion` answers it (one not found: left out). gh-s4 (glitch hunt SW-5): each
 * revision is walked level by level as before, but every level reads the targets, lines and structure of all the walks'
 * revisions not read yet in one read of each kind (a sub-assembly several revisions share is read once), and the materials
 * of all of them in one read: planning's garments read their order lines' revisions together, not one after another. With
 * several revisions, each one's materials map holds the same entries as readExplosion's, maybe in another order (one read
 * for all): read a material by its id.
 */
export async function readExplosions(db: Reader, revisionIds: readonly string[]): Promise<Map<string, ExplosionRead>> {
  const walks = [...new Set(revisionIds)].map((revisionId) => ({ revisionId, revisions: new Map<string, ExplosionRevision>(), itemIds: new Set<string>(), frontier: [revisionId] }))
  const targets = new Map<string, TargetRecord | null>()
  const linesOf = new Map<string, LineRecord[]>()
  const structure = new Map<string, StructureRecord>()
  for (let level = 1; level <= MAX_BOM_LEVELS + 1 && walks.some((walk) => walk.frontier.length > 0); level += 1) {
    const unread = [...new Set(walks.flatMap((walk) => walk.frontier))].filter((id) => !targets.has(id))
    if (unread.length > 0) {
      const found = await readTargets(db, unread)
      for (const id of unread) targets.set(id, found.get(id) ?? null)
      const known = unread.filter((id) => found.has(id))
      const orderOf = (id: string) => {
        const target = found.get(id)!
        return { sizes: target.sizes, colourwayIds: target.colourways.map((colourway) => colourway.id) }
      }
      for (const [id, lines] of await readLinesOf(db, known, orderOf)) linesOf.set(id, lines)
      for (const record of await readStructures(db, known)) structure.set(record.id, record)
    }
    for (const walk of walks) {
      const { revisions, itemIds, frontier } = walk
      const next: string[] = []
      for (const id of frontier) {
        const target = targets.get(id)
        if (!target) continue
        const explodeLines: ExplodeLine[] = (linesOf.get(id) ?? []).map((line) => {
          const record = structure.get(line.id)
          itemIds.add(line.itemId)
          if (record?.subAssemblyRevisionId && !revisions.has(record.subAssemblyRevisionId) && !frontier.includes(record.subAssemblyRevisionId)) next.push(record.subAssemblyRevisionId)
          return {
            ...line,
            subAssemblyRevisionId: record?.subAssemblyRevisionId ?? null,
            customerSupplied: (record?.customerSuppliedByPartyId ?? null) !== null,
            issueToSubcontract: record?.issueToSubcontract ?? false,
            optionValueId: record?.optionValueId ?? null,
          }
        })
        revisions.set(id, { ...target, lines: explodeLines })
      }
      walk.frontier = [...new Set(next)].filter((id) => !revisions.has(id))
    }
  }
  const out = new Map<string, ExplosionRead>()
  const found = walks.filter((walk) => walk.revisions.has(walk.revisionId))
  if (found.length === 0) return out
  const { materials } = await readMaterials(db, found.flatMap((walk) => [...walk.itemIds]))
  for (const walk of found) {
    out.set(walk.revisionId, { top: walk.revisions.get(walk.revisionId)!, revisions: walk.revisions, materials: found.length === 1 ? materials : new Map([...materials].filter(([itemId]) => walk.itemIds.has(itemId))) })
  }
  return out
}

/** GET …/bom/explosion: the explosion of one colourway in each size asked, for a person (product.bom.view). */
export async function explosionFor(caller: CommandCaller, styleId: string, revisionId: string, query: ExplosionQuery): Promise<ExplosionView> {
  const { style, revision } = await readRevisionFor(caller, styleId, revisionId)
  return caller.withClient(async (client) => {
    const read = await readExplosion(client, revision.id)
    if (!read) throw new ValidationError('The version cannot be read.', [], 'La versione non si legge.')
    const { top, materials } = read
    const active = top.colourways.filter((colourway) => colourway.status === 'ACTIVE')
    const colourway = query.colourwayId === undefined ? (active[0] ?? top.colourways[0]) : top.colourways.find((entry) => entry.id === query.colourwayId)
    if (!colourway) throw new ValidationError('The explosion is not valid.', [{ path: 'querystring/colourwayId', ...inWords(query.colourwayId === undefined ? 'The style has no colourway yet.' : 'No such colourway of this style.', query.colourwayId === undefined ? 'Il modello non ha ancora un colore.' : 'Questo modello non ha questo colore.') }], 'Il calcolo dei materiali così non si può fare.')
    const sizes = query.sizes ?? [...style.sizes]
    const outside = sizes.filter((size) => !style.sizes.includes(size))
    if (outside.length > 0) throw new ValidationError('The explosion is not valid.', [{ path: 'querystring/sizes', ...inWords(`Not in the style's range (${sizeShown(style.sizes.join(', ')) || 'none yet'}): ${outside.join(', ')}.`, `Non sono tra le taglie del modello (${sizeShown(style.sizes.join(', ')) || 'ancora nessuna'}): ${outside.join(', ')}.`) }], 'Il calcolo dei materiali così non si può fare.')
    const options = new Set(query.options ?? [])
    const input = {
      top,
      revisions: read.revisions,
      unitsOf: (itemId: string) => materials.get(itemId)?.units,
      codeOf: (itemId: string) => materials.get(itemId)?.code ?? '?',
      options,
    }
    const item = (itemId: string) => {
      const material = materials.get(itemId)
      return { id: itemId, code: material?.code ?? '?', name: material?.name ?? '', kind: material?.kind ?? 'COMPONENT' }
    }
    const styleOf = (revisionIdOf: string) => read.revisions.get(revisionIdOf)
    return {
      revision: { id: revision.id, styleId: revision.styleId, revision: revision.revision, status: revision.status, version: revision.version },
      style: { id: style.id, code: style.code, name: style.name },
      colourway: { id: colourway.id, code: colourway.code, status: colourway.status },
      options: [...options],
      outputQuantity: top.outputQuantity,
      outputUom: top.outputUom,
      sizes: sizes.map((size) => {
        const exact = explodeExact(input, { size, colourwayId: colourway.id, colourwayCode: colourway.code })
        const rounded = roundExplosion(exact, ROUND)
        const via = (steps: readonly { lineId: string }[]) => steps.map((step) => step.lineId)
        return {
          size,
          materials: rounded.materials.map((row) => ({ level: row.level, revisionId: row.revisionId, lineId: row.lineId, via: via(row.via), item: item(row.itemId), itemColourId: row.itemColourId, uom: row.uom, quantity: row.quantity, customerSupplied: row.customerSupplied, issueToSubcontract: row.issueToSubcontract })),
          subAssemblies: rounded.subAssemblies.map((row) => {
            const target = styleOf(row.subRevisionId)
            return {
              level: row.level,
              revisionId: row.revisionId,
              lineId: row.lineId,
              via: via(row.via),
              item: item(row.itemId),
              itemColourId: row.itemColourId,
              uom: row.uom,
              quantity: row.quantity,
              customerSupplied: row.customerSupplied,
              issueToSubcontract: row.issueToSubcontract,
              subAssembly: { style: { id: row.styleId, code: row.code, name: target?.name ?? '' }, revision: { id: row.subRevisionId, revision: row.revision, status: row.status } },
              size: row.size,
              colourwayId: row.colourwayId,
              batches: row.batches,
            }
          }),
          byMaterial: materialTotals(exact).map((total) => ({
            item: item(total.itemId),
            itemColourId: total.itemColourId,
            uom: total.uom,
            quantity: decimalText(roundTo(total.quantity, ROUND)),
            customerSupplied: total.customerSupplied,
            levels: [...total.levels],
          })),
          problems: [...rounded.problems],
        }
      }),
    }
  })
}
