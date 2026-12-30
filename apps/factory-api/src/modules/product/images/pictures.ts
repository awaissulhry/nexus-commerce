import type { FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { said, saidOf, inWords, ConflictError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { AddPictureBody, OrderPicturesBody, StylePicturesView, UpdatePictureBody } from '@nexus/factory-domain/product/images/contracts'
import { calloutProblems, calloutsOf, captionProblem, mainAfterRemoval, ONE_PER_SLOT, orderedCallouts, orderProblems, pictureEditKind, PICTURES_MAX, sideHolders, sideProblem, type Callout, type PictureSide } from '@nexus/factory-domain/product/images/rules'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { command, StaleVersionError, type CommandTools } from '../../../core/command'
import { requireEditRule } from '../lifecycle/edit-rule'
import { lockStyle } from '../styles/store'
import { assertMayEditDraft, mayDesign, mayManage, newestRevisionStatus } from '../drafts/may-edit' // owb-pd1 1.4
import {
  assertMayWrite,
  contextOf,
  findRevision,
  guardWords,
  isUniqueViolation,
  PICTURE_COLUMNS,
  pictureFileProblem,
  picturesView,
  readFiles,
  readPictures,
  readStyleFor,
  revisionFactsOf,
  type PictureRow,
} from './store'

/**
 * A style's pictures (B-W2b-236; PRD-016; design products.styles › Overview › "Sketches and pictures": upload, reorder, set
 * main picture, lightbox; image pages with numbered callouts). A picture is a JPEG, PNG or WebP file of the style (uploaded
 * through the files platform as a PHOTO of the Style, or one of the style's picture files already there) named here:
 *
 *   GET    /product/styles/:styleId/pictures                    the section: pictures in order with a look each (bytes.ts)
 *   POST   /product/styles/:styleId/pictures                    a file made a picture (SKETCH, PHOTO or PAGE), at the end;
 *                                                               the style's first picture is its main one
 *   PATCH  /product/styles/:styleId/pictures/:pictureId         kind, caption, callouts, revision, colourway, side (its version)
 *   POST   /product/styles/:styleId/pictures/:pictureId/main    the main picture (the list's thumbnail, the gallery's card,
 *                                                               the public DoC page's picture)
 *   PUT    /product/styles/:styleId/pictures/order              the gallery's order (every picture once)
 *   DELETE /product/styles/:styleId/pictures/:pictureId?version the picture goes (its file stays among the style's files);
 *                                                               the main one's mark goes to the next in order
 *
 * One command each: the style row FOR UPDATE, then the style's edit rule (B-W2b-221: a picture of a draft revision is a
 * DRAFT write, every other one the style's DETAILS), then the rows, each compared and set at its version (COL-078). A
 * picture of a released or obsolete revision keeps what it shows (only its place and the main mark move): refused here in
 * words, as the database's StyleImage_guard would. Audit per picture; event `style.pictures_changed`.
 *
 * owr-s4-7s (round 38 pins, R72 a; the Owner via lead 68: "Follow the design" for pins): the PINS (callouts) change at any time,
 * also on a picture of a released revision, and a pin taken out is KEPT (`out: true`, `outAt`). A change of the callouts alone
 * is the designer's too at ANY revision status (product.styles.manage or product.drafts.edit). Its caption, file, kind,
 * revision and colourway stay frozen on a released picture. The database holds the same (BASE wave 2, owr-b-8:
 * factory_style_image_guard lets a released picture's callouts change; factory_style_callouts_problem takes `out` and `outAt`).
 *
 * owr-s4-32 (21A, LF2/OWNER-YES.md addendum 2026-12-02 10:32): the SIDE a picture shows (`view`: FRONT, BACK, DETAIL; null clears),
 * set in Gallery › Picture details. A mark like the main mark (BASE owr-b-1: the guard lets `view` change on a released picture), with
 * the main mark's right (product.styles.manage, or the designer while the newest revision is a draft) and the style's edit rule. The
 * floor reads a FRONT / BACK of its own basket's colour version (production/baskets/design.ts, the Owner's rule of 2026-11-30 22:30), so:
 * a priced file is never marked FRONT or BACK (400, rules sideProblem — the floor's read refuses a priced file too); one FRONT and one
 * BACK per colour version (or none) and revision (or the product's own): a second takes the mark from the first, which is audited and
 * named in the event (rules sideHolders) — a change of colour version or revision carries the mark into its new slot the same way.
 */

type Tools = Pick<CommandTools, 'tx' | 'now' | 'audit' | 'emit' | 'context'>

/** One command on the style's pictures; a database refusal (a guard, the one main picture per style) as a 409 in words. */
async function onPictures(request: FastifyRequest, name: `product.pictures.${string}`, idempotencyKey: string | undefined, input: unknown, work: (tools: Tools) => Promise<void>): Promise<void> {
  try {
    await command(request, { name, idempotencyKey, input }, async (tools) => {
      await work(tools)
      return { done: true }
    })
  } catch (error) {
    const words = guardWords(error)
    if (words) throw new ConflictError(`${words} Read the pictures again.`, 'Nel frattempo le immagini sono cambiate: rileggile.')
    if (isUniqueViolation(error)) throw new ConflictError('Someone else changed the main picture meanwhile. Read the pictures again.', 'Nel frattempo qualcun altro ha cambiato l’immagine principale. Rileggi le immagini.')
    throw error
  }
}

/**
 * The style for a picture write: seen, written by this person, then locked in the command. owb-pd1 1.4: product.styles.manage, or
 * the designer (product.drafts.edit) while the style's newest revision is a draft or it has none yet ("gallery pictures and
 * callouts", ../drafts/may-edit.ts).
 */
async function writable(request: FastifyRequest, styleId: string, pinsOnly = false) {
  const style = await readStyleFor(request, styleId, 'product.styles.view')
  const context = contextOf(request)
  if (!mayManage(context, style.companyId)) {
    if (!mayDesign(context, style.companyId)) assertMayWrite(request, PRODUCT_STYLES_MANAGE, style.companyId)
    // owr-s4-7s (R72 a, S4 lead Q2): the designer places pins at any time, also on a released product.
    if (!pinsOnly) assertMayEditDraft(context, style.companyId, await request.withClient((client) => newestRevisionStatus(client, styleId)))
  }
  return style
}

async function lockAndAsk(tools: Tools, styleId: string, kind: 'DETAILS' | 'DRAFT'): Promise<{ code: string; companyId: string | null }> {
  const locked = await lockStyle(tools.tx, styleId)
  if (locked.status === 'ARCHIVED') throw new InvalidStateError(`Style ${locked.code} is archived: reactivate it before changing its pictures.`, `Il modello ${locked.code} è archiviato: prima riattivalo, poi cambia le sue immagini.`)
  await requireEditRule(tools.tx, styleId, kind)
  return { code: locked.code, companyId: locked.companyId }
}

async function pictureOf(tools: Tools, styleId: string, pictureId: string, version: number): Promise<PictureRow> {
  const row = isUuid(pictureId) ? await tools.tx.styleImage.findUnique({ where: { id: pictureId }, select: PICTURE_COLUMNS }) : null
  if (!row || row.styleId !== styleId) throw new NotFoundError('Picture not found.', 'L’immagine non si trova.')
  if (row.version !== version) throw new StaleVersionError('StyleImage', pictureId, row.version, version)
  return row
}

/** The picture's revision as the guard sees it, or null (the style's own picture). */
async function revisionOf(tools: Tools, styleId: string, revisionId: string | null) {
  return revisionId === null ? null : revisionFactsOf(await findRevision(tools.tx, styleId, revisionId))
}

const frozenWords = (revision: { revision: number; status: string }) =>
  said(`This picture shows version ${revision.revision}, which is ${revision.status === 'RELEASED' ? 'released' : 'obsolete'}: it keeps what it shows. Move it or make it the main picture; for a change, add the picture to the draft version.`, `Questa immagine mostra la versione ${revision.revision}, che è ${revision.status === 'RELEASED' ? 'rilasciata' : 'superata'}: tiene ciò che mostra. Spostala o falla diventare la principale; per una modifica, aggiungi l’immagine alla bozza.`)

/** A revision a picture may newly show: a DRAFT of this style. */
async function draftForPicture(tools: Tools, styleId: string, revisionId: string, at: string) {
  const revision = await revisionOf(tools, styleId, revisionId)
  if (revision && revision.status !== 'DRAFT') {
    throw new ValidationError('The picture is not valid.', [{ path: at, ...inWords(`Version ${revision.revision} is ${revision.status === 'RELEASED' ? 'released' : 'obsolete'}: a picture is added only to a draft version or to the style itself.`, `La versione ${revision.revision} è ${revision.status === 'RELEASED' ? 'rilasciata' : 'superata'}: un’immagine si aggiunge solo a una bozza o al modello stesso.`) }], 'L’immagine così non va bene.')
  }
  return revision
}

/** A colourway a picture may newly show: an ACTIVE colourway of this style. */
async function colourwayForPicture(tools: Tools, styleId: string, colourwayId: string, at: string) {
  const row = await tools.tx.colourway.findUnique({ where: { id: colourwayId }, select: { id: true, styleId: true, code: true, status: true } })
  if (!row || row.styleId !== styleId) throw new ValidationError('The picture is not valid.', [{ path: at, ...inWords('The colourway is not one of this style.', 'Questo colore non è di questo modello.') }], 'L’immagine così non va bene.')
  if (row.status !== 'ACTIVE') throw new ValidationError('The picture is not valid.', [{ path: at, ...inWords(`Colourway ${row.code} is archived: pick an active colourway.`, `Il colore ${row.code} è archiviato: scegline uno attivo.`) }], 'L’immagine così non va bene.')
  return row
}

function textProblems(body: { readonly caption?: string | null | undefined; readonly callouts?: readonly Callout[] | undefined }): Issue[] {
  const caption = captionProblem(body.caption)
  return [...(caption ? [{ path: 'body/caption', message: caption }] : []), ...(body.callouts ? calloutProblems(body.callouts) : [])]
}

const auditedOf = (row: Pick<PictureRow, 'kind' | 'revisionId' | 'colourwayId' | 'fileId' | 'caption' | 'seq' | 'isMain'> & { callouts: unknown; view?: PictureSide | null }) => ({
  kind: row.kind,
  revisionId: row.revisionId,
  colourwayId: row.colourwayId,
  fileId: row.fileId,
  caption: row.caption,
  callouts: calloutsOf(row.callouts).length,
  seq: row.seq,
  isMain: row.isMain,
  ...(row.view !== undefined ? { view: row.view } : {}), // owr-s4-32
})

/** GET /product/styles/:styleId/pictures. */
export const getPictures = (request: FastifyRequest, styleId: string): Promise<StylePicturesView> => picturesView(request, styleId)

/** POST /product/styles/:styleId/pictures. */
export async function addPicture(request: FastifyRequest, styleId: string, body: AddPictureBody, idempotencyKey?: string): Promise<StylePicturesView> {
  await writable(request, styleId)
  const problems = textProblems(body)
  if (problems.length > 0) throw new ValidationError('The picture is not valid.', problems, 'L’immagine così non va bene.')
  await onPictures(request, 'product.pictures.add', idempotencyKey, { styleId, ...body }, async (tools) => {
    const { tx, now } = tools
    const revision = body.revisionId === null ? null : await draftForPicture(tools, styleId, body.revisionId, 'body/revisionId')
    const style = await lockAndAsk(tools, styleId, pictureEditKind(revision))
    if (body.colourwayId !== null) await colourwayForPicture(tools, styleId, body.colourwayId, 'body/colourwayId')
    const file = (await readFiles(tx, [body.fileId])).get(body.fileId)
    const fileProblem = await pictureFileProblem(tx, styleId, file)
    if (fileProblem) throw new ValidationError('The picture is not valid.', [{ path: 'body/fileId', message: fileProblem }], 'L’immagine così non va bene.')
    const pictures = await readPictures(tx, styleId)
    if (pictures.some((picture) => picture.fileId === body.fileId)) throw new ConflictError(`${file!.originalName} is already a picture of style ${style.code}.`, `${file!.originalName} è già un’immagine del modello ${style.code}.`)
    if (pictures.length >= PICTURES_MAX) throw new InvalidStateError(`Style ${style.code} has ${PICTURES_MAX} pictures, the most it keeps: remove one first.`, `Il modello ${style.code} ha già ${PICTURES_MAX} immagini, il massimo: prima togline una.`)
    const id = newId()
    const row = {
      id,
      styleId,
      revisionId: body.revisionId,
      colourwayId: body.colourwayId,
      fileId: body.fileId,
      kind: body.kind,
      seq: pictures.reduce((top, picture) => Math.max(top, picture.seq + 1), 0),
      isMain: !pictures.some((picture) => picture.isMain),
      caption: body.caption,
      callouts: orderedCallouts(body.callouts),
    }
    await tx.styleImage.create({ data: { ...row, callouts: row.callouts.length > 0 ? (row.callouts as unknown as Prisma.InputJsonValue) : undefined, createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null }, select: { id: true } })
    tools.audit({ recordType: 'StyleImage', recordId: id, companyId: style.companyId, after: { styleId, ...auditedOf(row) } })
    tools.emit({ type: 'style.pictures_changed', subject: styleId, companyId: style.companyId, payload: { styleId, code: style.code, change: 'ADDED', pictureIds: [id] } })
  })
  return picturesView(request, styleId)
}

/** PATCH /product/styles/:styleId/pictures/:pictureId. */
export async function updatePicture(request: FastifyRequest, styleId: string, pictureId: string, body: UpdatePictureBody, idempotencyKey?: string): Promise<StylePicturesView> {
  // owr-s4-32: the side asks the main mark's right (never the designer's pins-only right on a released product).
  const pinsOnly = body.callouts !== undefined && body.kind === undefined && body.caption === undefined && body.revisionId === undefined && body.colourwayId === undefined && body.view === undefined
  await writable(request, styleId, pinsOnly)
  const problems = textProblems(body)
  if (problems.length > 0) throw new ValidationError('The picture is not valid.', problems, 'L’immagine così non va bene.')
  await onPictures(request, 'product.pictures.update', idempotencyKey, { styleId, pictureId, ...body }, async (tools) => {
    const { tx, now } = tools
    const before = await tx.styleImage.findUnique({ where: { id: pictureId }, select: { revisionId: true, styleId: true } })
    if (!before || before.styleId !== styleId) throw new NotFoundError('Picture not found.', 'L’immagine non si trova.')
    const shown = await revisionOf(tools, styleId, before.revisionId)
    const next = body.revisionId === undefined || body.revisionId === before.revisionId ? shown : body.revisionId === null ? null : await draftForPicture(tools, styleId, body.revisionId, 'body/revisionId')
    const style = await lockAndAsk(tools, styleId, shown?.status === 'DRAFT' || next?.status === 'DRAFT' ? 'DRAFT' : 'DETAILS')
    const row = await pictureOf(tools, styleId, pictureId, body.version)
    const changes = {
      ...(body.kind !== undefined && body.kind !== row.kind ? { kind: body.kind } : {}),
      ...(body.caption !== undefined && body.caption !== row.caption ? { caption: body.caption } : {}),
      ...(body.callouts !== undefined ? { callouts: orderedCallouts(body.callouts) } : {}),
      ...(body.revisionId !== undefined && body.revisionId !== row.revisionId ? { revisionId: body.revisionId } : {}),
      ...(body.colourwayId !== undefined && body.colourwayId !== row.colourwayId ? { colourwayId: body.colourwayId } : {}),
      ...(body.view !== undefined && body.view !== row.view ? { view: body.view } : {}),
    }
    if (changes.callouts && JSON.stringify(changes.callouts) === JSON.stringify(orderedCallouts(calloutsOf(row.callouts)))) delete (changes as { callouts?: unknown }).callouts
    // owr-s4-32 (found by its PG case; as B-TH-102 for the main mark): the same details again change nothing — said, never a 500 for a
    // missing audit row (Picture details' Save with nothing changed sends every field as it is).
    if (Object.keys(changes).length === 0) {
      tools.audit({ recordType: 'StyleImage', recordId: pictureId, companyId: style.companyId, after: { unchanged: true } })
      return
    }
    // owr-s4-7s (R72 a): on a released picture only its pins change (BASE wave 2: the database takes them too); owr-s4-32: and its side,
    // a mark like the main mark (BASE owr-b-1).
    const onlyMarks = Object.keys(changes).every((field) => field === 'callouts' || field === 'view')
    if (shown && shown.status !== 'DRAFT' && !onlyMarks) throw new InvalidStateError(frozenWords(shown))
    if (changes.colourwayId) await colourwayForPicture(tools, styleId, changes.colourwayId, 'body/colourwayId')
    // owr-s4-32: the side after the change, in its slot after the change (colour version, revision).
    const slot = {
      id: pictureId,
      view: changes.view !== undefined ? changes.view : row.view,
      colourwayId: changes.colourwayId !== undefined ? changes.colourwayId : row.colourwayId,
      revisionId: changes.revisionId !== undefined ? changes.revisionId : row.revisionId,
    }
    if (changes.view !== undefined) {
      const file = await tx.storedFile.findUnique({ where: { id: row.fileId }, select: { priced: true, originalName: true } })
      // Fail closed: a file row not read (never so: the office reads every file of its tenant) counts as priced.
      const problem = sideProblem(changes.view, { priced: file?.priced !== false, originalName: file?.originalName ?? row.fileId })
      if (problem) throw new ValidationError('The picture is not valid.', [{ path: 'body/view', message: problem }], 'L’immagine così non va bene.')
    }
    const slotMoved = changes.view !== undefined || changes.colourwayId !== undefined || changes.revisionId !== undefined
    const losers = slotMoved && slot.view !== null && ONE_PER_SLOT.includes(slot.view) ? sideHolders(await tx.styleImage.findMany({ where: { styleId, view: slot.view, id: { not: pictureId } }, select: { id: true, version: true, view: true, colourwayId: true, revisionId: true } }), slot) : []
    for (const loser of losers) {
      const moved = await tx.styleImage.updateMany({ where: { id: loser.id, version: loser.version }, data: { view: null, version: loser.version + 1, updatedAt: now } })
      if (moved.count !== 1) throw new StaleVersionError('StyleImage', loser.id, loser.version, loser.version)
    }
    const { count } = await tx.styleImage.updateMany({
      where: { id: pictureId, version: body.version },
      data: { ...changes, ...(changes.callouts ? { callouts: changes.callouts as unknown as Prisma.InputJsonValue } : {}), version: body.version + 1, updatedAt: now } as Prisma.StyleImageUncheckedUpdateManyInput,
    })
    if (count !== 1) throw new StaleVersionError('StyleImage', pictureId, row.version, body.version)
    tools.audit({
      recordType: 'StyleImage',
      recordId: pictureId,
      companyId: style.companyId,
      before: auditedOf(row),
      after: { ...auditedOf({ ...row, ...changes }), ...(changes.callouts ? { pins: pinChangesOf(calloutsOf(row.callouts), changes.callouts) } : {}), ...(losers.length > 0 ? { tookSideFrom: losers.map((loser) => loser.id) } : {}) },
    })
    // owr-s4-32: the picture that lost its side to this one.
    for (const loser of losers) tools.audit({ recordType: 'StyleImage', recordId: loser.id, companyId: style.companyId, before: { view: loser.view }, after: { view: null, sideTakenBy: pictureId } })
    tools.emit({ type: 'style.pictures_changed', subject: styleId, companyId: style.companyId, payload: { styleId, code: style.code, change: 'CHANGED', pictureIds: [pictureId, ...losers.map((loser) => loser.id)] } })
  })
  return picturesView(request, styleId)
}

/**
 * owr-s4-7s: what a change did to the pins, for the product's history ("n changes since PDF 1.0", "What changed"): the numbers
 * placed, moved, whose words changed, taken out, put back. One line for one thing (the tech pack's changes read this).
 */
export function pinChangesOf(before: readonly Callout[], after: readonly Callout[]): { added: number[]; moved: number[]; changed: number[]; out: number[]; back: number[]; removed: number[] } {
  const was = new Map(before.map((callout) => [callout.n, callout]))
  const now = new Map(after.map((callout) => [callout.n, callout]))
  const out = { added: [] as number[], moved: [] as number[], changed: [] as number[], out: [] as number[], back: [] as number[], removed: [] as number[] }
  for (const [n, pin] of now) {
    const old = was.get(n)
    if (!old) out.added.push(n)
    else if (old.out !== true && pin.out === true) out.out.push(n)
    else if (old.out === true && pin.out !== true) out.back.push(n)
    else {
      if (old.x !== pin.x || old.y !== pin.y) out.moved.push(n)
      if (old.text.trim() !== pin.text.trim()) out.changed.push(n)
    }
  }
  for (const n of was.keys()) if (!now.has(n)) out.removed.push(n)
  return out
}

/** POST /product/styles/:styleId/pictures/:pictureId/main. */
export async function setMainPicture(request: FastifyRequest, styleId: string, pictureId: string, version: number, idempotencyKey?: string): Promise<StylePicturesView> {
  await writable(request, styleId)
  await onPictures(request, 'product.pictures.main', idempotencyKey, { styleId, pictureId, version }, async (tools) => {
    const { tx, now } = tools
    const style = await lockAndAsk(tools, styleId, 'DETAILS')
    const row = await pictureOf(tools, styleId, pictureId, version)
    // B-TH-102 (found by golden flow TH-1a): the main picture asked again is already so — said, never a 500 for a missing audit row.
    if (row.isMain) {
      tools.audit({ recordType: 'StyleImage', recordId: pictureId, companyId: style.companyId, after: { isMain: true, unchanged: true } })
      return
    }
    // The old main mark first: one main picture per style (a partial unique index, checked row by row).
    const old = await tx.styleImage.findFirst({ where: { styleId, isMain: true }, select: { id: true, version: true } })
    if (old) await tx.styleImage.update({ where: { id: old.id }, data: { isMain: false, version: old.version + 1, updatedAt: now }, select: { id: true } })
    const { count } = await tx.styleImage.updateMany({ where: { id: pictureId, version }, data: { isMain: true, version: version + 1, updatedAt: now } })
    if (count !== 1) throw new StaleVersionError('StyleImage', pictureId, row.version, version)
    if (old) tools.audit({ recordType: 'StyleImage', recordId: old.id, companyId: style.companyId, before: { isMain: true }, after: { isMain: false } })
    tools.audit({ recordType: 'StyleImage', recordId: pictureId, companyId: style.companyId, before: { isMain: false }, after: { isMain: true } })
    tools.emit({ type: 'style.pictures_changed', subject: styleId, companyId: style.companyId, payload: { styleId, code: style.code, change: 'MAIN', pictureIds: old ? [pictureId, old.id] : [pictureId] } })
  })
  return picturesView(request, styleId)
}

/** PUT /product/styles/:styleId/pictures/order. */
export async function orderPictures(request: FastifyRequest, styleId: string, body: OrderPicturesBody, idempotencyKey?: string): Promise<StylePicturesView> {
  await writable(request, styleId)
  await onPictures(request, 'product.pictures.order', idempotencyKey, { styleId, ...body }, async (tools) => {
    const { tx, now } = tools
    const style = await lockAndAsk(tools, styleId, 'DETAILS')
    const pictures = await readPictures(tx, styleId)
    const problems = orderProblems(
      pictures.map((picture) => picture.id),
      body.ids,
    )
    if (problems.length > 0) throw new ConflictError(problems[0]!.message, saidOf(problems[0]!).words?.it)
    const moved: string[] = []
    for (const [seq, id] of body.ids.entries()) {
      const picture = pictures.find((entry) => entry.id === id)!
      if (picture.seq === seq) continue
      await tx.styleImage.update({ where: { id }, data: { seq, version: picture.version + 1, updatedAt: now }, select: { id: true } })
      moved.push(id)
    }
    // B-TH-102: the same order again moves nothing — said, never a 500 for a missing audit row.
    if (moved.length === 0) {
      tools.audit({ recordType: 'Style', recordId: styleId, companyId: style.companyId, after: { pictures: [...body.ids], unchanged: true } })
      return
    }
    tools.audit({ recordType: 'Style', recordId: styleId, companyId: style.companyId, before: { pictures: pictures.map((picture) => picture.id) }, after: { pictures: [...body.ids] } })
    tools.emit({ type: 'style.pictures_changed', subject: styleId, companyId: style.companyId, payload: { styleId, code: style.code, change: 'ORDER', pictureIds: moved } })
  })
  return picturesView(request, styleId)
}

/** DELETE /product/styles/:styleId/pictures/:pictureId?version. */
export async function removePicture(request: FastifyRequest, styleId: string, pictureId: string, version: number, idempotencyKey?: string): Promise<StylePicturesView> {
  await writable(request, styleId)
  await onPictures(request, 'product.pictures.remove', idempotencyKey, { styleId, pictureId, version }, async (tools) => {
    const { tx, now } = tools
    const before = await tx.styleImage.findUnique({ where: { id: pictureId }, select: { revisionId: true, styleId: true } })
    if (!before || before.styleId !== styleId) throw new NotFoundError('Picture not found.', 'L’immagine non si trova.')
    const shown = await revisionOf(tools, styleId, before.revisionId)
    const style = await lockAndAsk(tools, styleId, pictureEditKind(shown))
    const row = await pictureOf(tools, styleId, pictureId, version)
    if (shown && shown.status !== 'DRAFT') throw new InvalidStateError(`This picture shows version ${shown.revision}, which is ${shown.status === 'RELEASED' ? 'released' : 'obsolete'}: it stays with it.`, `Questa immagine mostra la versione ${shown.revision}, che è ${shown.status === 'RELEASED' ? 'rilasciata' : 'superata'}: resta con lei.`)
    const pictures = await readPictures(tx, styleId)
    const heir = mainAfterRemoval(
      pictures.map((picture) => ({ ...picture, createdAt: picture.createdAt.toISOString() })),
      pictureId,
    )
    await tx.styleImage.delete({ where: { id: pictureId }, select: { id: true } })
    if (heir) await tx.styleImage.update({ where: { id: heir.id }, data: { isMain: true, version: heir.version + 1, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'StyleImage', recordId: pictureId, companyId: style.companyId, before: { styleId, ...auditedOf(row) }, after: null })
    if (heir) tools.audit({ recordType: 'StyleImage', recordId: heir.id, companyId: style.companyId, before: { isMain: false }, after: { isMain: true } })
    tools.emit({ type: 'style.pictures_changed', subject: styleId, companyId: style.companyId, payload: { styleId, code: style.code, change: 'REMOVED', pictureIds: heir ? [pictureId, heir.id] : [pictureId] } })
  })
  return picturesView(request, styleId)
}
