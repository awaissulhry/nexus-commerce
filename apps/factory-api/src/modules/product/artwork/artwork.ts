import { ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import {
  ARTWORK_LIMITS,
  ARTWORK_WORDS,
  artworkChangeProblems,
  artworkGaps,
  artworkRowsOf,
  keptText,
  placeOf,
  placesOf,
  rowsIn,
  type ArtworkFacts,
  type ArtworkMethod,
} from '@nexus/factory-domain/product/techpack/artwork'
import type { ArtworkPatchBody, ArtworkView } from '@nexus/factory-domain/product/techpack/contracts'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { mayDesign, mayManage } from '../drafts/may-edit'
import { guardWords } from '../images/store'
import { contextOf, type Db } from '../options/store'
import { readStyle } from '../styles/store'

/**
 * owr-s4-7s step 2 (lane owr-, S4; round 38, design techpack.js "Logos and artwork": the window, add, set, take out, put back; the
 * history words): a product's logo rows (StyleArtwork, BASE wave 1).
 *
 *   GET   /product/styles/:styleId/artwork                         the rows in (lettered A, B …, with their place and gaps), the
 *                                                                  rows taken out (kept), the places of the product's type, and
 *                                                                  whether the person may change them (else why)
 *   POST  /product/styles/:styleId/artwork                         a new empty row at the end (how: PRINT); 12 in at most
 *   PATCH /product/styles/:styleId/artwork/:artworkId              its name, place, width, height, how, colour reference
 *   POST  …/:artworkId/take-out · …/:artworkId/put-back            taken out and kept; put back (12 in at most)
 *
 * Who (S4 lead Q2): product.styles.manage, or the designer's product.drafts.edit, at ANY revision status (R72 a: the rows change
 * at any time, also on a released revision — the rows are the product's, never frozen with a revision); never on an archived
 * product. ONE command each: a change of a row takes the row FOR UPDATE at its version (command()'s record guard: 409 stale), a new
 * row counts the rows in under the database's lock per style (…_owr_chat_rest_guards). Audit per row (before / after), event
 * `style.artwork_changed` (ids only). A database refusal is a 409 in its words, never a 500. Never deleted.
 */

const ROW = { id: true, styleId: true, seq: true, createdAt: true, name: true, place: true, widthMm: true, heightMm: true, method: true, colourReference: true, takenOutAt: true, version: true } as const

type Row = ArtworkFacts & { readonly version: number; readonly styleId: string }

async function rowsOf(db: Db, styleId: string): Promise<Row[]> {
  const rows = await db.styleArtwork.findMany({ where: { styleId }, select: ROW })
  return rows.map((row) => ({ ...row, method: row.method as ArtworkMethod, createdAt: toUtcIso(row.createdAt), takenOutAt: row.takenOutAt ? toUtcIso(row.takenOutAt) : null }))
}

/** Why the person may not change the rows, in words; null: they may. */
function heldOf(context: RequestContext, style: { readonly companyId: string | null; readonly status: string }): string | null {
  if (!mayManage(context, style.companyId) && !mayDesign(context, style.companyId)) return ARTWORK_WORDS.NO_RIGHT
  if (style.status === 'ARCHIVED') return ARTWORK_WORDS.ARCHIVED
  return null
}

function viewOf(rows: readonly Row[], productType: string, held: string | null): ArtworkView {
  const lettered = artworkRowsOf(rows, productType)
  return {
    rows: lettered.map(({ row, ...entry }) => ({ id: row.id, version: row.version, ...entry, place: entry.place ? { ...entry.place } : null, gaps: [...entry.gaps] })),
    out: rows
      .filter((row) => row.takenOutAt !== null)
      .sort((a, b) => (a.takenOutAt! < b.takenOutAt! ? 1 : a.takenOutAt! > b.takenOutAt! ? -1 : 0))
      .map((row) => ({ id: row.id, version: row.version, name: row.name })),
    places: placesOf(productType).map((place) => ({ key: place.key, words: place.words, view: place.view })),
    mayEdit: held === null,
    held,
  }
}

/** One row as the answer of a write shows it (a row taken out has no letter). */
function rowViewOf(rows: readonly Row[], id: string, productType: string): ArtworkView['rows'][number] {
  const lettered = artworkRowsOf(rows, productType).find((entry) => entry.row.id === id)
  const row = rows.find((entry) => entry.id === id)!
  if (lettered) return { id, version: row.version, letter: lettered.letter, name: lettered.name, place: lettered.place ? { ...lettered.place } : null, widthMm: lettered.widthMm, heightMm: lettered.heightMm, method: lettered.method, colourRef: lettered.colourRef, gaps: [...lettered.gaps] }
  const place = placeOf(productType, row.place)
  return { id, version: row.version, letter: '', name: row.name, place: place ? { ...place } : null, widthMm: row.widthMm, heightMm: row.heightMm, method: row.method, colourRef: row.colourReference, gaps: [] }
}

/** GET /product/styles/:styleId/artwork */
export async function readArtwork(caller: CommandCaller, styleId: string): Promise<ArtworkView> {
  const style = await readStyle(caller, styleId) // product.styles.view over the style's company and brand: brand B's is not found
  const rows = await caller.withClient((db) => rowsOf(db, styleId))
  return viewOf(rows, style.productType, heldOf(contextOf(caller), style))
}

/** The style for a write: seen, the person's to write, not archived. */
async function writable(caller: CommandCaller, styleId: string) {
  const style = await readStyle(caller, styleId)
  const context = contextOf(caller)
  if (!mayManage(context, style.companyId) && !mayDesign(context, style.companyId)) throw new ForbiddenError(ARTWORK_WORDS.NO_RIGHT)
  if (style.status === 'ARCHIVED') throw refused('ARCHIVED', ARTWORK_WORDS.ARCHIVED)
  return style
}

const refused = (code: string, words: string): DomainError => new DomainError('conflict', words, [{ path: `refusal/${code}`, message: words }])

/** A database refusal (the guard of StyleArtwork) as a 409 in its words. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const words = guardWords(error)
    if (words) throw new ConflictError(`${words} Read the logos again.`, 'Nel frattempo i loghi sono cambiati: rileggili.')
    throw error
  }
}

const audited = (row: Pick<Row, 'name' | 'place' | 'widthMm' | 'heightMm' | 'method' | 'colourReference' | 'takenOutAt'>) => ({
  name: row.name,
  place: row.place,
  widthMm: row.widthMm,
  heightMm: row.heightMm,
  method: row.method,
  colourReference: row.colourReference,
  takenOut: row.takenOutAt !== null,
})

type Written = { readonly row: ArtworkView['rows'][number]; readonly artwork: ArtworkView }

async function answerOf(caller: CommandCaller, styleId: string, rowId: string, productType: string): Promise<Written> {
  const rows = await caller.withClient((db) => rowsOf(db, styleId))
  return { row: rowViewOf(rows, rowId, productType), artwork: viewOf(rows, productType, heldOf(contextOf(caller), (await readStyle(caller, styleId)))) }
}

/** POST /product/styles/:styleId/artwork — a new empty row at the end (how: PRINT). */
export async function addArtwork(caller: CommandCaller, styleId: string, idempotencyKey?: string): Promise<Written> {
  const style = await writable(caller, styleId)
  const { result } = await guarded(() =>
    command(caller, { name: 'product.artwork.add', idempotencyKey, input: { styleId } }, async (tools) => {
      const { tx, now } = tools
      const rows = await rowsOf(tx, styleId)
      if (rowsIn(rows).length >= ARTWORK_LIMITS.rows) throw refused('FULL', ARTWORK_WORDS.FULL)
      const id = newId()
      const seq = rows.reduce((top, row) => Math.max(top, row.seq + 1), 0)
      await tx.styleArtwork.create({ data: { id, styleId, seq, method: 'PRINT', createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null }, select: { id: true } })
      tools.audit({ recordType: 'StyleArtwork', recordId: id, companyId: style.companyId, after: { styleId, seq, method: 'PRINT' } })
      emitOf(tools, styleId, id, style.companyId, 'ADDED')
      return { id }
    }),
  )
  return answerOf(caller, styleId, result.id, style.productType)
}

const emitOf = (tools: Pick<CommandTools, 'emit'>, styleId: string, artworkId: string, companyId: string | null, change: 'ADDED' | 'CHANGED' | 'TAKEN_OUT' | 'PUT_BACK') =>
  tools.emit({ type: 'style.artwork_changed', subject: styleId, companyId, payload: { styleId, artworkId, change } })

/** The row of this style (else not found), read before the command (its record guard locks it). */
async function rowOfStyle(caller: CommandCaller, styleId: string, artworkId: string): Promise<void> {
  const row = isUuid(artworkId) ? await caller.withClient((db) => db.styleArtwork.findUnique({ where: { id: artworkId }, select: { styleId: true } })) : null
  if (!row || row.styleId !== styleId) throw new NotFoundError('Logo not found.', 'Il logo non si trova.')
}

/** PATCH /product/styles/:styleId/artwork/:artworkId */
export async function patchArtwork(caller: CommandCaller, styleId: string, artworkId: string, body: ArtworkPatchBody, idempotencyKey?: string): Promise<Written> {
  const style = await writable(caller, styleId)
  await rowOfStyle(caller, styleId, artworkId)
  const { version, ...change } = body
  const { result } = await guarded(() =>
    command(caller, { name: 'product.artwork.change', idempotencyKey, input: { styleId, artworkId, ...body }, record: { type: 'StyleArtwork', id: artworkId, expectedVersion: version } }, async (tools) => {
      const { tx, now } = tools
      const rows = await rowsOf(tx, styleId)
      const row = rows.find((entry) => entry.id === artworkId)!
      if (row.takenOutAt !== null) throw refused('OUT', ARTWORK_WORDS.OUT)
      const letter = artworkRowsOf(rows, style.productType).find((entry) => entry.row.id === artworkId)?.letter ?? '?'
      const problems = artworkChangeProblems(letter, change, style.productType)
      if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : `Logo ${letter} is not valid. The old values stay.`, problems, problems.length === 1 ? undefined : `Il logo ${letter} non va bene. Restano i valori di prima.`)
      const next = {
        name: change.name === undefined ? row.name : keptText(change.name),
        place: change.place === undefined ? row.place : change.place,
        widthMm: change.widthMm === undefined ? row.widthMm : change.widthMm,
        heightMm: change.heightMm === undefined ? row.heightMm : change.heightMm,
        method: change.method ?? row.method,
        colourReference: change.colourRef === undefined ? row.colourReference : keptText(change.colourRef),
      }
      const before = audited(row)
      const after = audited({ ...row, ...next })
      const changed = (Object.keys(next) as (keyof typeof next)[]).filter((field) => next[field] !== row[field])
      if (changed.length > 0) await tx.styleArtwork.update({ where: { id: artworkId }, data: { ...next, updatedAt: now }, select: { id: true } })
      tools.audit({
        recordType: 'StyleArtwork',
        recordId: artworkId,
        companyId: style.companyId,
        before: Object.fromEntries(changed.map((field) => [field, before[field]])),
        after: { ...Object.fromEntries(changed.map((field) => [field, after[field]])), letter, gaps: artworkGaps(letter, next, placeOf(style.productType, next.place)) },
      })
      if (changed.length > 0) emitOf(tools, styleId, artworkId, style.companyId, 'CHANGED')
      return { id: artworkId }
    }),
  )
  return answerOf(caller, styleId, result.id, style.productType)
}

/** POST …/take-out (kept: when and who) or …/put-back (12 rows in at most). */
export async function moveArtwork(caller: CommandCaller, styleId: string, artworkId: string, to: 'out' | 'back', version: number, idempotencyKey?: string): Promise<Written> {
  const style = await writable(caller, styleId)
  await rowOfStyle(caller, styleId, artworkId)
  const { result } = await guarded(() =>
    command(
      caller,
      { name: to === 'out' ? 'product.artwork.takeOut' : 'product.artwork.putBack', idempotencyKey, input: { styleId, artworkId, version }, record: { type: 'StyleArtwork', id: artworkId, expectedVersion: version } },
      async (tools) => {
        const { tx, now, context } = tools
        if (context.audience !== 'office') throw new ForbiddenError(ARTWORK_WORDS.NO_RIGHT)
        const rows = await rowsOf(tx, styleId)
        const row = rows.find((entry) => entry.id === artworkId)!
        if (to === 'out') {
          if (row.takenOutAt !== null) throw new InvalidStateError(ARTWORK_WORDS.ALREADY_OUT)
          await tx.styleArtwork.update({ where: { id: artworkId }, data: { takenOutAt: now, takenOutById: context.actorId, updatedAt: now }, select: { id: true } })
        } else {
          if (row.takenOutAt === null) throw new InvalidStateError(ARTWORK_WORDS.ALREADY_IN)
          if (rowsIn(rows).length >= ARTWORK_LIMITS.rows) throw refused('FULL', ARTWORK_WORDS.FULL)
          await tx.styleArtwork.update({ where: { id: artworkId }, data: { takenOutAt: null, takenOutById: null, updatedAt: now }, select: { id: true } })
        }
        tools.audit({ recordType: 'StyleArtwork', recordId: artworkId, companyId: style.companyId, before: { takenOut: row.takenOutAt !== null, name: row.name }, after: { takenOut: to === 'out', name: row.name } })
        emitOf(tools, styleId, artworkId, style.companyId, to === 'out' ? 'TAKEN_OUT' : 'PUT_BACK')
        return { id: artworkId }
      },
    ),
  )
  return answerOf(caller, styleId, result.id, style.productType)
}
