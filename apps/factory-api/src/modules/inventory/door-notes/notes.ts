import type { Prisma } from '@nexus/factory-db'
import { inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { anyOf, can, reachesEveryParty, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { NOTE_LIMITS, noteLinesOf, type NoteLine } from '@nexus/factory-domain/inventory/deliveries/note'
import { INVENTORY_RECEIVE } from '@nexus/factory-domain/inventory/permissions'
import { INVENTORY_UNPLANNED_DECIDE } from '@nexus/factory-domain/inventory/unplanned/permissions'
import { quantityOf } from '@nexus/factory-domain/inventory/unplanned/rules'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import type { DoorKind } from '@nexus/factory-domain/inventory/deliveries/own'
import { command, StaleVersionError, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { workerGateFor } from '../../people/privacy/worker-gate'
import { asTenantSystem } from '../../production/bundles/codes'
import { mayMakeMaterial, mayMakeSupplier } from '../deliveries/door'
import { stockContextOf } from '../ledger/access'
import type { Reader } from '../receipts/store'
import { askInCommand, endTaskInCommand } from './ask'

/**
 * "WRITTEN AT THE DOOR" (prisma/schema/door-notes.prisma): goods stand at the door and who receives them may not add their supplier or their
 * material. The words are written as they are; who may add both is asked by a task, so the note stands on Today until it is used or closed.
 *
 *   write   who receives at the plant: the office, or the warehouse's phone for its OWN plant (written by the API as the tenant's system;
 *           the floor's own database role reads and writes no note). A supplier or material of ours that is named must be one this person may
 *           name; else only the words are kept
 *   use     the window "Goods without an order" takes the goods in and names the note in the same command (`useNoteInCommand`)
 *   back    who wrote it, while it waits. The goods taken out of stock again give the note back too (`noteWaitsAgainInCommand`)
 *   close   "not ours", with a word, by who decides on goods without an order
 *
 * A worker's name follows the plant's privacy gate (people/privacy/worker-gate): where it is not open the note says only that the warehouse
 * wrote it.
 */
const SELECT = { id: true, version: true, status: true, companyId: true, siteId: true, supplierId: true, supplierName: true, lines: true, paper: true, word: true, writtenAt: true, writtenById: true, onFloor: true, taskId: true, receiptId: true, endedAt: true, endedById: true, endedWord: true, site: { select: { id: true, code: true, name: true } }, receipt: { select: { id: true, number: true } } } as const satisfies Prisma.DoorNoteSelect
type NoteRow = Prisma.DoorNoteGetPayload<{ select: typeof SELECT }>
type Person = OfficeContext | FloorContext

function personOf(caller: CommandCaller): Person {
  const context = stockContextOf(caller)
  if (context.audience !== 'office' && context.audience !== 'floor') throw new ForbiddenError()
  return context
}
/** The phone's notes are read and written by the tenant's system, always with the phone's own plant beside every question. */
const callerOf = (caller: CommandCaller, person: Person): CommandCaller => (person.audience === 'floor' ? asTenantSystem(caller, person) : caller)
const at = (note: Pick<NoteRow, 'companyId' | 'siteId'>) => ({ companyId: note.companyId, siteId: note.siteId })
type Walled = Pick<NoteRow, 'companyId' | 'siteId' | 'supplierId' | 'writtenById' | 'onFloor'>
/**
 * A right over the note's plant AND over who brought the goods, as a receipt asks it. A name that is only typed may be anybody's: it needs
 * a right that reaches every supplier (`can` alone lets a record without a party through a limited one).
 */
export const reachesNote = (actor: Actor, permission: Permission, note: Pick<NoteRow, 'companyId' | 'siteId' | 'supplierId'>): boolean =>
  note.supplierId ? can(actor, permission, { ...at(note), partyId: note.supplierId }) : reachesEveryParty(actor, permission, at(note))
/** The floor: every note of its own plant. The office: one's own, else those of the suppliers this person reaches. */
const mayRead = (person: Person, note: Walled): boolean => {
  if (person.audience === 'floor') return person.siteId === note.siteId && can(actorOf(person), INVENTORY_RECEIVE, at(note))
  return can(actorOf(person), INVENTORY_RECEIVE, at(note)) && (isMine(person, note) || reachesNote(actorOf(person), INVENTORY_RECEIVE, note))
}
const mayUse = (person: Person, note: Walled): boolean => {
  const actor = actorOf(person)
  return person.audience === 'office' && mayRead(person, note) && reachesNote(actor, INVENTORY_UNPLANNED_DECIDE, note) && mayMakeSupplier(actor, note.companyId) && mayMakeMaterial(actor, note.companyId)
}
const isMine = (person: Person, note: Pick<NoteRow, 'writtenById' | 'onFloor'>): boolean => note.writtenById !== null && note.writtenById === person.actorId && note.onFloor === (person.audience === 'floor')

async function viewOf(db: Reader, person: Person, note: NoteRow) {
  const office = person.audience === 'office'
  let by: string | null = null
  if (note.writtenById && !note.onFloor) by = (await db.user.findUnique({ where: { id: note.writtenById }, select: { displayName: true } }))?.displayName ?? null
  else if (note.writtenById && (isMine(person, note) || (await workerGateFor(db, note.siteId)).open)) by = (await db.worker.findUnique({ where: { id: note.writtenById }, select: { displayName: true } }))?.displayName ?? null
  const waits = note.status === 'WAITING'
  return {
    id: note.id,
    version: note.version,
    status: note.status,
    site: note.site,
    supplier: { id: note.supplierId, name: note.supplierName },
    lines: noteLinesOf(note.lines),
    paper: note.paper,
    word: note.word,
    writtenAt: toUtcIso(note.writtenAt),
    by,
    mine: isMine(person, note),
    /** Photos of their paper, for the office. */
    photos: office ? (await db.storedFile.findMany({ where: { recordType: 'DoorNote', recordId: note.id, kind: 'PHOTO', status: 'AVAILABLE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })).map((file) => file.id) : [],
    receipt: office && note.receipt ? note.receipt : null,
    endedAt: note.endedAt ? toUtcIso(note.endedAt) : null,
    endedWord: note.endedWord,
    /** Who used or closed it, for the office; a worker who took their own back is not named. */
    endedBy: office && note.endedById && !(note.onFloor && note.status === 'TAKEN_BACK') ? ((await db.user.findUnique({ where: { id: note.endedById }, select: { displayName: true } }))?.displayName ?? null) : null,
    may: {
      use: waits && mayUse(person, note),
      close: waits && office && reachesNote(actorOf(person), INVENTORY_UNPLANNED_DECIDE, note),
    },
  }
}

export interface WriteBody {
  readonly siteId?: string | undefined
  readonly supplierName: string
  readonly supplierId?: string | null | undefined
  readonly lines: readonly { readonly name: string; readonly itemId?: string | null | undefined; readonly itemColourId?: string | null | undefined; readonly kind?: DoorKind | null | undefined; readonly uom?: Uom | null | undefined; readonly quantity: string; readonly hides?: number | null | undefined }[]
  readonly paper?: string | null | undefined
  readonly word?: string | null | undefined
}
/** The office's list reads again (its live message has the supplier's wall). */
const changed = (tools: CommandTools, note: Pick<NoteRow, 'id' | 'companyId' | 'siteId' | 'supplierId'>): void =>
  tools.emit({ type: 'inventory.door_note_changed', subject: note.id, companyId: note.companyId, siteId: note.siteId, payload: { noteId: note.id, supplierId: note.supplierId } })
const plain = (text: string): string => text.trim().replace(/\s+/g, ' ')

export async function writeNote(caller: CommandCaller, body: WriteBody, idempotencyKey?: string) {
  const person = personOf(caller)
  const actor = actorOf(person)
  const run = callerOf(caller, person)
  if (person.audience === 'floor' && body.siteId !== undefined && body.siteId !== person.siteId) throw new NotFoundError('Site not found.')
  const siteId = person.audience === 'floor' ? person.siteId : (body.siteId ?? '')
  const site = isUuid(siteId) ? await run.withClient((client) => client.site.findUnique({ where: { id: siteId }, select: { id: true, companyId: true } })) : null
  if (!site || !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id })) throw new NotFoundError('Site not found.')
  const { result } = await command(run, { name: 'inventory.writeDoorNote', idempotencyKey, input: { ...body, siteId: site.id, writtenById: person.actorId } }, async (tools) => {
    const { tx, now } = tools
    const problems: Issue[] = []
    const ours = { OR: [{ companyId: null }, { companyId: site.companyId }] }
    if (body.supplierId) {
      const supplier = await tx.party.findFirst({ where: { id: body.supplierId, roles: { has: 'SUPPLIER' }, status: { in: ['ACTIVE', 'PROSPECT'] }, ...ours }, select: { id: true } })
      if (!supplier || !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id, partyId: supplier.id })) problems.push({ path: 'body/supplierId', ...inWords('Pick one of our suppliers, or write the name.', 'Scegli uno dei nostri fornitori, o scrivi il nome.') })
    }
    const items = new Map((await tx.item.findMany({ where: { id: { in: body.lines.flatMap((line) => (line.itemId ? [line.itemId] : [])) }, kind: { not: 'FINISHED' }, ...ours }, select: { id: true, baseUom: true, colours: { select: { id: true } } } })).map((item) => [item.id, item]))
    const lines = body.lines.map((line, index): NoteLine => {
      const item = line.itemId ? items.get(line.itemId) : undefined
      if (line.itemId && !item) problems.push({ path: `body/lines/${index}/itemId`, ...inWords('Not one of our materials.', 'Non è uno dei nostri materiali.') })
      if (line.itemColourId && !item?.colours.some((colour) => colour.id === line.itemColourId)) problems.push({ path: `body/lines/${index}/itemColourId`, ...inWords('Not a colour of this material.', 'Non è un colore di questo materiale.') })
      return { name: plain(line.name), itemId: line.itemId ?? null, itemColourId: line.itemColourId ?? null, kind: line.kind ?? null, uom: line.uom ?? item?.baseUom ?? null, quantity: quantityOf(line.quantity)!, hides: line.hides ?? null }
    })
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
    const id = newId()
    const supplierName = plain(body.supplierName)
    const note = { id, companyId: site.companyId, siteId: site.id, supplierId: body.supplierId ?? null, supplierName, lines: lines as unknown as Prisma.InputJsonValue, paper: body.paper?.trim() || null, word: body.word?.trim() || null, writtenAt: now, writtenById: person.actorId, onFloor: person.audience === 'floor', createdAt: now, updatedAt: now }
    await tx.doorNote.create({ data: note, select: { id: true } })
    tools.audit({ action: 'inventory.writeDoorNote', recordType: 'DoorNote', recordId: id, companyId: site.companyId, siteId: site.id, after: { supplierName, supplierId: note.supplierId, lines, paper: note.paper, onFloor: note.onFloor } })
    changed(tools, note)
    const asked = await askInCommand(tools, { ...note, lines })
    return { note: await viewOf(tx, person, await rowOf(tx, id)), asked }
  })
  return result
}

const rowOf = (tx: Reader, id: string): Promise<NoteRow> => tx.doorNote.findUniqueOrThrow({ where: { id }, select: SELECT })

/** What waits at the plants this person receives at, the newest first; `all`: with what became of the older ones. */
export async function listNotes(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly all?: 'true' | 'false' | undefined }) {
  const person = personOf(caller)
  const site: Prisma.DoorNoteWhereInput = person.audience === 'floor' ? { siteId: person.siteId } : { AND: [anyOf([scopeWhere(actorOf(person), INVENTORY_RECEIVE, { company: 'companyId', site: 'siteId', party: 'supplierId' }), { writtenById: person.actorId, onFloor: false }]) as Prisma.DoorNoteWhereInput, query.siteId ? { siteId: query.siteId } : person.companyId ? { companyId: person.companyId } : {}] }
  return callerOf(caller, person).withClient(async (client) => {
    const rows = await client.doorNote.findMany({ where: { AND: [site, query.all === 'true' ? {} : { status: 'WAITING' }] }, orderBy: [{ writtenAt: 'desc' }, { id: 'desc' }], take: NOTE_LIMITS.list, select: SELECT })
    const notes = []
    for (const row of rows) if (mayRead(person, row)) notes.push(await viewOf(client, person, row))
    return { notes }
  })
}

async function seenBy(caller: CommandCaller, person: Person, noteId: string): Promise<NoteRow> {
  const note = isUuid(noteId) ? await callerOf(caller, person).withClient((client) => client.doorNote.findUnique({ where: { id: noteId }, select: SELECT })) : null
  if (!note || !mayRead(person, note)) throw new NotFoundError('Note not found.')
  return note
}
export async function oneNote(caller: CommandCaller, noteId: string) {
  const person = personOf(caller)
  const note = await seenBy(caller, person, noteId)
  return callerOf(caller, person).withClient(async (client) => ({ note: await viewOf(client, person, note) }))
}

const ENDED = (note: Pick<NoteRow, 'status'>): string => `This note was ${note.status === 'USED' ? 'used' : note.status === 'SENT_BACK' ? 'closed' : 'taken back'} already.`
/** The note locked, waiting, at the version that was looked at. */
async function lockWaiting(tools: CommandTools, noteId: string, version: number | null): Promise<NoteRow> {
  await tools.tx.$queryRaw`SELECT id FROM "DoorNote" WHERE id = ${noteId}::uuid FOR UPDATE`
  const note = await tools.tx.doorNote.findUnique({ where: { id: noteId }, select: SELECT })
  if (!note) throw new NotFoundError('Note not found.')
  if (note.status !== 'WAITING') throw new InvalidStateError(ENDED(note))
  if (version !== null && note.version !== version) throw new StaleVersionError('DoorNote', note.id, note.version, version)
  return note
}
async function end(tools: CommandTools, note: NoteRow, to: 'USED' | 'SENT_BACK' | 'TAKEN_BACK', by: string | null, more: { readonly receiptId?: string; readonly word?: string } = {}): Promise<void> {
  await tools.tx.doorNote.update({ where: { id: note.id }, data: { status: to, receiptId: more.receiptId ?? null, endedAt: tools.now, endedById: by, endedWord: more.word ?? null, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  await endTaskInCommand(tools, note, by)
  changed(tools, note)
  tools.audit({ action: 'inventory.doorNoteEnded', recordType: 'DoorNote', recordId: note.id, ...at(note), before: { status: 'WAITING' }, after: { status: to, receiptId: more.receiptId ?? null }, ...(more.word ? { reason: more.word } : {}) })
}

/** The note of who wrote it, for what they still add to it. */
export async function ownNoteOf(caller: CommandCaller, noteId: string) {
  const person = personOf(caller)
  const note = await seenBy(caller, person, noteId)
  if (!isMine(person, note)) throw new NotFoundError('Note not found.')
  return { person, note }
}

export async function closeNote(caller: CommandCaller, noteId: string, body: { readonly version: number; readonly word: string }, idempotencyKey?: string) {
  const person = personOf(caller)
  const seen = await seenBy(caller, person, noteId)
  if (!reachesNote(actorOf(person), INVENTORY_UNPLANNED_DECIDE, seen)) throw new ForbiddenError('Saying that goods are not ours needs the right to decide on them.', 'Per dire che la merce non è nostra serve il diritto di decidere su queste merci.')
  const { result } = await command(caller, { name: 'inventory.closeDoorNote', idempotencyKey, input: { noteId, ...body } }, async (tools) => {
    await end(tools, await lockWaiting(tools, noteId, body.version), 'SENT_BACK', person.actorId, { word: body.word.trim() })
    return { note: await viewOf(tools.tx, person, await rowOf(tools.tx, noteId)) }
  })
  return result
}

export async function takeNoteBack(caller: CommandCaller, noteId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const person = personOf(caller)
  const seen = await seenBy(caller, person, noteId)
  if (!isMine(person, seen)) throw new ForbiddenError('Only who wrote it takes it back.', 'La ritira solo chi l’ha scritta.')
  const { result } = await command(callerOf(caller, person), { name: 'inventory.takeDoorNoteBack', idempotencyKey, input: { noteId, ...body, by: person.actorId } }, async (tools) => {
    await end(tools, await lockWaiting(tools, noteId, body.version), 'TAKEN_BACK', person.actorId)
    return { note: await viewOf(tools.tx, person, await rowOf(tools.tx, noteId)) }
  })
  return result
}

/**
 * Inside the press that takes the goods in: the note is of this plant, still waits, and names the receipt from now on. By who may use it, as
 * its window asks: else anybody who receives could end a note with other goods, and nobody would be asked any more.
 */
export async function useNoteInCommand(tools: CommandTools, noteId: string, receipt: { readonly id: string; readonly siteId: string }, person: OfficeContext): Promise<void> {
  const seen = await tools.tx.doorNote.findUnique({ where: { id: noteId }, select: SELECT })
  if (!seen || seen.siteId !== receipt.siteId || !mayRead(person, seen)) throw new NotFoundError('Note not found.')
  if (!mayUse(person, seen)) throw new ForbiddenError('Taking the goods of a note in needs the right to add its supplier and its materials.', 'Per prendere in carico la merce di una nota serve il diritto di aggiungere il fornitore e i materiali.')
  if (seen.status !== 'WAITING') throw new InvalidStateError(ENDED(seen))
  await end(tools, await lockWaiting(tools, noteId, null), 'USED', person.actorId, { receiptId: receipt.id })
}

/** Inside the command that takes the goods out of stock again: what was written at the door waits again, and somebody is asked again. */
export async function noteWaitsAgainInCommand(tools: CommandTools, receiptId: string): Promise<void> {
  const note = await tools.tx.doorNote.findFirst({ where: { receiptId, status: 'USED' }, select: SELECT })
  if (!note) return
  await tools.tx.doorNote.update({ where: { id: note.id }, data: { status: 'WAITING', receiptId: null, endedAt: null, endedById: null, endedWord: null, taskId: null, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  tools.audit({ action: 'inventory.doorNoteWaitsAgain', recordType: 'DoorNote', recordId: note.id, ...at(note), before: { status: 'USED', receiptId }, after: { status: 'WAITING' } })
  changed(tools, note)
  await askInCommand(tools, { ...note, lines: noteLinesOf(note.lines) })
}
