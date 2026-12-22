import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { COMPANIES_MANAGE, DOCUMENTS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { BRANDING_MANAGE } from '@nexus/factory-domain/branding/permissions'
import { DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, reachesEveryParty, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type Clock } from '@nexus/factory-domain/core/time'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { attachLooks } from '@nexus/factory-domain/documents/look/attached'
import type { LooksPage, LookPage, LookView, LookWithDesign, PaperBasics } from '@nexus/factory-domain/documents/look/contracts'
import { BEFORE_DESIGN, designProblems, pictureFiles, readyDesign, readyOf, withTemplateWords, type PaperDesign, type ReadyLook } from '@nexus/factory-domain/documents/look/design'
import { endOf, inUse } from '@nexus/factory-domain/documents/look/in-use'
import { isPaper, PAPERS, type Paper } from '@nexus/factory-domain/documents/look/papers'
import { lookSample } from '@nexus/factory-domain/documents/look/sample'
import { inItaly, legalProblems } from '@nexus/factory-domain/documents/legal'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { eventFor } from '@nexus/factory-domain/events/define'
import { INVOICES_MANAGE } from '@nexus/factory-domain/invoicing/permissions'
import { events as templateEvents, type LookChange } from '@nexus/factory-domain/templates/events'
import { DOCUMENT_TEMPLATES_MANAGE } from '@nexus/factory-domain/templates/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { logoBytes, usableLogoFile, type LogoBytes } from '../../branding/logo'
import { documentTemplatesIn } from '../../templates/active'
import { lockSeries, namesOf, officeOf, person, refuseProblems } from '../../templates/store'
import { companyLegalOf } from '../documents'
import { renderDocumentPdf } from '../pdf'
import { designOf, LOOK_VERSION, lookSurroundings, lookVersionOf, type Reader, type VersionRow } from './in-use'

/**
 * How the papers look (factory-db DocumentLook; factory-domain documents/look): the page with the three ready looks, the designer,
 * and "Use it".
 *
 *   GET    /documents/looks?companyId            what stands on every paper (logo, colour, foot, legal data), the looks in use with
 *                                                their designs, the open drafts, the papers that still print as before
 *   GET    /documents/looks/versions?companyId&partyId   the versions of everybody's look, or one customer's, the newest first
 *   GET    /documents/looks/:lookId              one version (documents.view; one of a customer only for who may see them)
 *   POST   /documents/looks                      a draft, from the look in use (or a version, or a ready look); the open one of the
 *                                                same people is answered instead: one draft each
 *   PUT    /documents/looks/:lookId              the draft's design, whole, at the version read (the designer saves by itself)
 *   POST   /documents/looks/:lookId/use          for everybody or one customer, on the papers named, from now on
 *   POST   /documents/looks/use-ready            a ready look for everybody on all papers, in one press
 *   POST   /documents/looks/:lookId/use-again    an old version copied and used, in one press
 *   POST   /documents/looks/:lookId/take-back    the way back of a use: the look before is in use again; this one is a draft again,
 *                                                or stopped when an invoice was made with it
 *   POST   /documents/looks/stop, …/resume       a customer gets everybody's look again; everybody the paper as before; and back
 *   DELETE /documents/looks/:lookId?version      a draft thrown away (a version that was used is kept for good)
 *   GET    /documents/looks/:lookId/preview      the PDF with a made-up paper and the "sample" banner (with a real invoice:
 *                                                modules/invoicing/look.ts)
 *
 * Changing them is documents.templates.manage over the company; a look for ONE invoice (scope PAPER) also belongs to who may write
 * that draft (invoices.manage over its customer). A paper already issued keeps its PDF and the look it was made with. The e-invoice
 * file is made without any of this.
 */

const [lookChanged] = templateEvents
const COLUMNS = { ...LOOK_VERSION, key: true, design: true, usedById: true, version: true, createdAt: true, createdById: true, updatedAt: true, party: { select: { legalName: true, tradeName: true } } } as const satisfies Prisma.DocumentLookSelect
export type LookRow = Prisma.DocumentLookGetPayload<{ select: typeof COLUMNS }>

const mayRead = (actor: Actor, companyId: string, partyId: string | null): boolean => can(actor, DOCUMENTS_VIEW, { companyId, ...(partyId ? { partyId } : {}) })
/** For one customer: over that customer; for everybody: over every customer of the company (it dresses all their papers). */
const mayManage = (actor: Actor, companyId: string, partyId: string | null = null): boolean =>
  partyId ? can(actor, DOCUMENT_TEMPLATES_MANAGE, { companyId, partyId }) : reachesEveryParty(actor, DOCUMENT_TEMPLATES_MANAGE, { companyId })
/** Who may change this version: who keeps the looks, or for one invoice who may write its draft. */
export const mayChange = (actor: Actor, row: Pick<LookRow, 'companyId' | 'partyId' | 'scope'>): boolean =>
  mayManage(actor, row.companyId, row.partyId) || (row.scope === 'PAPER' && row.partyId !== null && can(actor, INVOICES_MANAGE, { companyId: row.companyId, partyId: row.partyId }))

export const lookRefused = (code: 'NOT_A_DRAFT' | 'NOT_IN_USE' | 'NOT_THE_NEWEST', message: string): DomainError => new DomainError('conflict', message, [{ path: `refusal/${code}`, message }])

const emitted = (tools: Pick<CommandTools, 'emit'>, row: Pick<LookRow, 'id' | 'companyId' | 'partyId' | 'revision'>, change: LookChange) =>
  tools.emit(eventFor(lookChanged, { subject: row.id, companyId: row.companyId, payload: { lookId: row.id, companyId: row.companyId, ...(row.partyId ? { partyId: row.partyId } : {}), revision: row.revision, change } }))

/** The people a version is for, as its key and its lock name them. */
const peopleOf = (row: { readonly scope: LookRow['scope']; readonly partyId: string | null; readonly id: string }): string => (row.scope === 'EVERYBODY' ? 'everybody' : row.scope === 'CUSTOMER' ? row.partyId! : `paper-${row.id}`)

// ── views ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A stored design for a screen: one no reader knows any more is shown as the paper before there were looks. */
const shownDesign = (row: Pick<LookRow, 'design'>): PaperDesign => designOf(row.design) ?? BEFORE_DESIGN

/** The issued invoices a person's grants reach: a number of invoices never counts another brand's for them. */
const issuedFor = (actor: Actor): Prisma.InvoiceWhereInput => ({ AND: [scopeWhere(actor, DOCUMENTS_VIEW, { company: 'companyId', party: 'buyerPartyId' }) as Prisma.InvoiceWhereInput, { status: { not: 'DRAFT' } }] })

/** `every`: all versions of the same people, to say what each dresses now and when it ended. */
async function viewsOf(db: Reader, actor: Actor, rows: readonly LookRow[], every: readonly VersionRow[]): Promise<LookView[]> {
  if (rows.length === 0) return []
  const names = await namesOf(db, rows.map((row) => row.usedById))
  const counted = await db.invoice.groupBy({ by: ['documentLookId'], where: { AND: [issuedFor(actor), { documentLookId: { in: rows.map((row) => row.id) } }] }, _count: { _all: true } })
  const versions = every.map(lookVersionOf)
  return rows.map((row) => {
    const version = lookVersionOf(row)
    const own = versions.filter((other) => other.scope === version.scope && other.partyId === version.partyId)
    const dresses = inUse(own, PAPERS).find((entry) => entry.look.id === row.id)?.papers ?? []
    return {
      id: row.id,
      companyId: row.companyId,
      scope: row.scope,
      party: row.partyId ? { id: row.partyId, name: row.party?.tradeName?.trim() || (row.party?.legalName ?? '—') } : null,
      revision: row.revision,
      ready: readyOf(shownDesign(row)),
      papers: row.papers.filter(isPaper),
      dresses,
      usedAt: version.usedAt,
      usedBy: person(names, row.usedById),
      endedAt: dresses.length > 0 ? null : endOf(version, own, PAPERS),
      invoices: counted.find((entry) => entry.documentLookId === row.id)?._count._all ?? 0,
      updatedAt: toUtcIso(row.updatedAt),
      version: row.version,
    }
  })
}

const withDesign = (view: LookView, row: LookRow): LookWithDesign => ({ ...view, design: shownDesign(row) })

/** Every version of a company but the looks of single invoices, the newest first, without their designs (each is long). */
const allVersions = (db: Reader, companyId: string): Promise<VersionRow[]> => db.documentLook.findMany({ where: { companyId, scope: { not: 'PAPER' } }, select: LOOK_VERSION, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 5000 })

/** What stands on every paper of the company whatever its look. */
async function basicsOf(caller: CommandCaller, companyId: string): Promise<PaperBasics> {
  const legal = await companyLegalOf(caller, companyId)
  return caller.withClient(async (db) => {
    const company = (await db.company.findUnique({ where: { id: companyId }, select: { version: true, tradeName: true, legalName: true, documentFooter: true } }))!
    const branding = await db.companyBranding.findUnique({ where: { id: companyId }, select: { companyId: true, logoFileId: true, logoDarkFileId: true, accentColour: true } })
    const own = branding && branding.companyId === companyId ? branding : null
    const usable = async (fileId: string | null | undefined): Promise<string | null> => (fileId ? ((await usableLogoFile(db, companyId, fileId))?.id ?? null) : null)
    return {
      companyId,
      companyName: company.tradeName?.trim() || company.legalName,
      legal: { ...legal },
      missing: legalProblems(legal).map((problem) => problem.path),
      inItaly: inItaly(legal),
      logoFileId: await usable(own?.logoFileId),
      logoDarkFileId: await usable(own?.logoDarkFileId),
      colour: own?.accentColour ?? null,
      footWords: company.documentFooter,
      companyVersion: company.version,
    }
  })
}

const issuedInvoices = (db: Reader, actor: Actor, companyId: string): Promise<number> => db.invoice.count({ where: { AND: [issuedFor(actor), { companyId }] } })

/** GET /documents/looks */
export async function looksPageOf(caller: CommandCaller, companyId: string): Promise<LooksPage> {
  const actor = actorOf(officeOf(caller))
  if (!isUuid(companyId) || !mayRead(actor, companyId, null)) throw new NotFoundError('Company not found.')
  const basics = await basicsOf(caller, companyId)
  return caller.withClient(async (db) => {
    // A customer's look is shown to who may see that customer's papers.
    const every = (await allVersions(db, companyId)).filter((row) => mayRead(actor, companyId, row.partyId))
    const people = [...new Set(every.map((row) => row.partyId))]
    const dressing = people.flatMap((partyId) => inUse(every.filter((row) => row.partyId === partyId).map(lookVersionOf), PAPERS).map((entry) => entry.look.id))
    // The designs of what is in use now and of what is begun; the history is read when it is asked for.
    const rows = await db.documentLook.findMany({ where: { id: { in: [...dressing, ...every.filter((row) => row.usedAt === null).map((row) => row.id)] } }, select: COLUMNS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
    const views = await viewsOf(db, actor, rows, every)
    const used = rows.flatMap((row, index) => (views[index]!.dresses.length > 0 ? [withDesign(views[index]!, row)] : []))
    const dressed = new Set(used.filter((look) => look.scope === 'EVERYBODY').flatMap((look) => look.dresses))
    return {
      basics,
      inUse: [...used].sort((a, b) => (a.party === null ? 0 : 1) - (b.party === null ? 0 : 1) || (a.party?.name ?? '').localeCompare(b.party?.name ?? '') || (a.usedAt! < b.usedAt! ? 1 : -1)),
      drafts: views.filter((view) => view.usedAt === null),
      asBefore: PAPERS.filter((paper) => !dressed.has(paper)),
      issuedInvoices: await issuedInvoices(db, actor, companyId),
      may: { manage: mayManage(actor, companyId), branding: can(actor, BRANDING_MANAGE, { companyId }), foot: can(actor, COMPANIES_MANAGE, { companyId }) },
    }
  })
}

/** GET /documents/looks/versions */
export async function lookVersions(caller: CommandCaller, query: { readonly companyId: string; readonly partyId?: string | undefined }): Promise<{ looks: LookWithDesign[] }> {
  const actor = actorOf(officeOf(caller))
  const partyId = query.partyId ?? null
  if (!mayRead(actor, query.companyId, partyId)) throw new NotFoundError('Company not found.')
  return caller.withClient(async (db) => {
    const rows = await db.documentLook.findMany({ where: { companyId: query.companyId, scope: partyId ? 'CUSTOMER' : 'EVERYBODY', partyId }, select: COLUMNS, orderBy: { revision: 'desc' }, take: 50 })
    const views = await viewsOf(db, actor, rows, rows)
    return { looks: rows.map((row, index) => withDesign(views[index]!, row)) }
  })
}

/** A version the person may read, else 404. */
export async function readableLook(caller: CommandCaller, lookId: string): Promise<LookRow> {
  const actor = actorOf(officeOf(caller))
  const row = isUuid(lookId) ? await caller.withClient((db) => db.documentLook.findUnique({ where: { id: lookId }, select: COLUMNS })) : null
  if (!row || !(mayRead(actor, row.companyId, row.partyId) || mayChange(actor, row))) throw new NotFoundError('Look not found.')
  return row
}

export async function changeableLook(caller: CommandCaller, lookId: string): Promise<LookRow> {
  const row = await readableLook(caller, lookId)
  if (!mayChange(actorOf(officeOf(caller)), row)) throw new ForbiddenError()
  return row
}

/** A version of everybody's or a customer's look that the person may put into use, stop or throw away. */
async function manageableLook(caller: CommandCaller, lookId: string): Promise<LookRow> {
  const row = await readableLook(caller, lookId)
  if (!mayManage(actorOf(officeOf(caller)), row.companyId, row.partyId)) throw new ForbiddenError()
  return row
}

/** GET /documents/looks/:lookId */
export async function lookPageOf(caller: CommandCaller, lookId: string): Promise<LookPage> {
  const row = await readableLook(caller, lookId)
  const actor = actorOf(officeOf(caller))
  const basics = await basicsOf(caller, row.companyId)
  return caller.withClient(async (db) => {
    const same = await db.documentLook.findMany({ where: { companyId: row.companyId, scope: row.scope, partyId: row.partyId }, select: COLUMNS, orderBy: { revision: 'desc' }, take: 200 })
    const [view] = await viewsOf(db, actor, [row], same)
    const before = inUse(same.map(lookVersionOf), PAPERS).find((entry) => entry.look.id !== row.id)?.look ?? null
    return { basics, look: withDesign(view!, row), before: before ? { id: before.id, revision: before.revision } : null, issuedInvoices: await issuedInvoices(db, actor, row.companyId), may: { change: mayChange(actor, row) && row.usedAt === null, manage: mayManage(actor, row.companyId, row.partyId) } }
  })
}

// ── writing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A design's problems, and its pictures that are no files of the company, refused in one answer. */
export async function refuseDesign(caller: CommandCaller, companyId: string, design: PaperDesign): Promise<void> {
  const problems = designProblems(design)
  for (const fileId of pictureFiles(design)) {
    if (!(await caller.withClient((db) => usableLogoFile(db, companyId, fileId)))) problems.push({ path: 'body/design/pictures', message: 'A picture of the look is not a PNG or JPEG file of this company.' })
  }
  refuseProblems(problems, 'The look cannot be kept like this.')
}

/** A version's design checked again before it is used: a draft written before a rule is used only as the rules hold. */
export const refuseLook = (caller: CommandCaller, look: LookRow): Promise<void> => refuseDesign(caller, look.companyId, shownDesign(look))

/** The design a new look starts from: a version, a ready look, the look in use of these people, everybody's, else the paper as it is. */
async function startOf(db: FactoryClient, caller: CommandCaller, people: { readonly companyId: string; readonly partyId: string | null }, ask: { readonly from?: string | undefined; readonly ready?: ReadyLook | undefined }): Promise<PaperDesign> {
  // Row-level security finds no company of another tenant.
  if (!(await db.company.findUnique({ where: { id: people.companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.')
  if (ask.ready) return withTemplateWords(readyDesign(ask.ready), await documentTemplatesIn(db, caller, people.companyId))
  if (ask.from) {
    const source = await db.documentLook.findFirst({ where: { id: ask.from, companyId: people.companyId }, select: COLUMNS })
    // A version of another customer is not theirs to start from.
    if (!source || (source.partyId !== null && source.partyId !== people.partyId)) throw new ValidationError('Start from a look of the same people.', [{ path: 'body/from', message: 'Start from a look for everybody, or for this customer.' }])
    return shownDesign(source)
  }
  const rows = await db.documentLook.findMany({ where: { companyId: people.companyId, usedAt: { not: null }, stoppedAt: null, scope: { not: 'PAPER' }, OR: [{ partyId: null }, ...(people.partyId ? [{ partyId: people.partyId }] : [])] }, select: COLUMNS, orderBy: { usedAt: 'desc' } })
  const newest = (people.partyId ? rows.find((row) => row.partyId === people.partyId) : undefined) ?? rows.find((row) => row.partyId === null)
  if (newest) return shownDesign(newest)
  // The paper as it is today, its templates' words as words of the look: they can be changed now.
  const words = withTemplateWords(BEFORE_DESIGN, await documentTemplatesIn(db, caller, people.companyId))
  const plain = (rows: PaperDesign['top']): PaperDesign['top'] => rows.filter((row) => !row.cells.some((cell) => cell.thing.kind === 'intro' || cell.thing.kind === 'terms'))
  return { ...words, top: plain(words.top), papers: Object.fromEntries(PAPERS.map((paper) => [paper, { ...words.papers[paper], after: plain(words.papers[paper].after) }])) as PaperDesign['papers'] }
}

interface NewLook {
  readonly companyId: string
  readonly scope: LookRow['scope']
  readonly partyId: string | null
  readonly design: PaperDesign
}

/** The next version of these people, inside a command: a draft. */
export async function insertLook(tools: CommandTools, look: NewLook): Promise<LookRow> {
  const { tx, now } = tools
  const id = newId()
  const people = peopleOf({ ...look, id })
  await lockSeries(tx, `look|${look.companyId}|${people}`)
  const last = look.scope === 'PAPER' ? null : (await tx.documentLook.aggregate({ where: { companyId: look.companyId, scope: look.scope, partyId: look.partyId }, _max: { revision: true } }))._max.revision
  const revision = (last ?? 0) + 1
  const row = await tx.documentLook.create({
    data: { id, companyId: look.companyId, scope: look.scope, partyId: look.partyId, revision, key: `look:${look.companyId}:${people}:${revision}`, design: look.design as unknown as Prisma.InputJsonValue, createdAt: now, updatedAt: now, createdById: actorIdOf(tools) },
    select: COLUMNS,
  })
  tools.audit({ recordType: 'DocumentLook', recordId: id, companyId: look.companyId, after: { scope: look.scope, partyId: look.partyId, revision, state: 'DRAFT', style: look.design.style } })
  emitted(tools, row, 'CREATED')
  return row
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string => tools.context.actorId

/** POST /documents/looks: a draft for everybody or one customer; the open one of the same people instead. */
export async function createLook(caller: CommandCaller, body: { readonly companyId: string; readonly partyId?: string | undefined; readonly from?: string | undefined; readonly ready?: ReadyLook | undefined }, idempotencyKey?: string): Promise<{ look: LookWithDesign; created: boolean }> {
  const actor = actorOf(officeOf(caller))
  const partyId = body.partyId ?? null
  if (!mayRead(actor, body.companyId, partyId)) throw new NotFoundError(partyId ? 'Customer not found.' : 'Company not found.')
  if (!mayManage(actor, body.companyId, partyId)) throw new ForbiddenError()
  if (partyId) await caller.withClient((db) => customerOf(db, body.companyId, partyId))
  const people = { companyId: body.companyId, partyId }
  const where = { companyId: body.companyId, scope: partyId ? ('CUSTOMER' as const) : ('EVERYBODY' as const), partyId, usedAt: null }
  const { open, design } = await caller.withClient(async (db) => {
    const draft = await db.documentLook.findFirst({ where, select: COLUMNS, orderBy: { revision: 'desc' } })
    return { open: draft, design: draft ? null : await startOf(db, caller, people, body) }
  })
  if (open) return { look: await answered(caller, open), created: false }
  await refuseDesign(caller, body.companyId, design!)
  const { result } = await command(caller, { name: 'documents.createLook', idempotencyKey, input: body }, async (tools) => {
    await lockSeries(tools.tx, `look|${body.companyId}|${partyId ?? 'everybody'}`)
    const raced = await tools.tx.documentLook.findFirst({ where, select: COLUMNS, orderBy: { revision: 'desc' } })
    if (raced) {
      tools.audit({ recordType: 'DocumentLook', recordId: raced.id, companyId: raced.companyId, after: { opened: true } })
      return { id: raced.id }
    }
    return { id: (await insertLook(tools, { companyId: body.companyId, scope: where.scope, partyId, design: design! })).id }
  })
  return { look: await answered(caller, await readableLook(caller, result.id)), created: true }
}

/**
 * A draft of a look for ONE invoice (modules/invoicing/look.ts, which checked who may write it): from the look that invoice would
 * be issued with (null: the paper as it is). This person's own such drafts a day old that were never used go: nothing names them.
 */
export async function draftForInvoice(caller: CommandCaller, invoice: { readonly companyId: string; readonly partyId: string; readonly lookId: string | null }, idempotencyKey?: string): Promise<{ lookId: string }> {
  const design = await caller.withClient(async (db) => {
    const row = invoice.lookId ? await db.documentLook.findUnique({ where: { id: invoice.lookId }, select: COLUMNS }) : null
    return row ? shownDesign(row) : startOf(db, caller, { companyId: invoice.companyId, partyId: null }, {})
  })
  const { result } = await command(caller, { name: 'documents.draftInvoiceLook', idempotencyKey, input: invoice }, async (tools) => {
    const old = await tools.tx.documentLook.findMany({ where: { companyId: invoice.companyId, partyId: invoice.partyId, scope: 'PAPER', usedAt: null, createdById: actorIdOf(tools), updatedAt: { lt: new Date(tools.now.getTime() - 86_400_000) } }, select: { id: true } })
    if (old.length > 0) await tools.tx.documentLook.deleteMany({ where: { id: { in: old.map((row) => row.id) } } })
    for (const { id } of old) tools.audit({ action: 'documents.deleteLook', recordType: 'DocumentLook', recordId: id, companyId: invoice.companyId, before: { state: 'DRAFT', scope: 'PAPER', partyId: invoice.partyId } })
    return { lookId: (await insertLook(tools, { companyId: invoice.companyId, scope: 'PAPER', partyId: invoice.partyId, design })).id }
  })
  return result
}

/** A customer of the company (or of every company), else 400. */
async function customerOf(db: Reader, companyId: string, partyId: string): Promise<void> {
  const party = await db.party.findUnique({ where: { id: partyId }, select: { companyId: true, roles: true } })
  if (!party || (party.companyId !== null && party.companyId !== companyId) || !party.roles.some((role) => role === 'CUSTOMER' || role === 'BRAND')) throw new ValidationError('Pick a customer of this company.', [{ path: 'body/partyId', message: 'Pick a customer of this company.' }])
}

async function answered(caller: CommandCaller, row: LookRow): Promise<LookWithDesign> {
  const actor = actorOf(officeOf(caller))
  return caller.withClient(async (db) => {
    const same = await db.documentLook.findMany({ where: { companyId: row.companyId, scope: row.scope, partyId: row.partyId }, select: COLUMNS })
    const [view] = await viewsOf(db, actor, [row], same)
    return withDesign(view!, row)
  })
}

/** PUT /documents/looks/:lookId */
export async function saveLook(caller: CommandCaller, lookId: string, body: { readonly version: number; readonly design: PaperDesign }, idempotencyKey?: string): Promise<{ look: LookWithDesign }> {
  const before = await changeableLook(caller, lookId)
  if (before.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version was put into use: it never changes. Change it into a new version.')
  await refuseDesign(caller, before.companyId, body.design)
  await command(caller, { name: 'documents.saveLook', idempotencyKey, input: { lookId, ...body }, record: { type: 'DocumentLook', id: lookId, expectedVersion: body.version } }, async (tools) => {
    const current = await tools.tx.documentLook.findUniqueOrThrow({ where: { id: lookId }, select: { usedAt: true } })
    if (current.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version was put into use: it never changes. Change it into a new version.')
    const row = await tools.tx.documentLook.update({ where: { id: lookId }, data: { design: body.design as unknown as Prisma.InputJsonValue }, select: COLUMNS })
    tools.audit({ recordType: 'DocumentLook', recordId: lookId, companyId: row.companyId, after: { style: body.design.style, letters: body.design.letters, colour: body.design.colour, edge: body.design.edge } })
    emitted(tools, row, 'EDITED')
    return { saved: true }
  })
  return { look: await answered(caller, await readableLook(caller, lookId)) }
}

/** Inside a command that holds the draft's row: it dresses these people's papers from now on. */
export async function putIntoUse(tools: CommandTools, draft: LookRow, use: { readonly scope: LookRow['scope']; readonly partyId: string | null; readonly papers: readonly Paper[] }): Promise<LookRow> {
  const { tx, now } = tools
  const moved = use.scope !== draft.scope || use.partyId !== draft.partyId
  const people = peopleOf({ scope: use.scope, partyId: use.partyId, id: draft.id })
  await lockSeries(tx, `look|${draft.companyId}|${people}`)
  // Designed for others than it is used for: it takes the next number of theirs.
  const revision = !moved ? draft.revision : use.scope === 'PAPER' ? 1 : ((await tx.documentLook.aggregate({ where: { companyId: draft.companyId, scope: use.scope, partyId: use.partyId }, _max: { revision: true } }))._max.revision ?? 0) + 1
  const row = await tx.documentLook.update({
    where: { id: draft.id },
    data: { scope: use.scope, partyId: use.partyId, revision, key: `look:${draft.companyId}:${people}:${revision}`, papers: PAPERS.filter((paper) => use.papers.includes(paper)), usedAt: now, usedById: actorIdOf(tools) },
    select: COLUMNS,
  })
  tools.audit({ action: 'documents.useLook', recordType: 'DocumentLook', recordId: draft.id, companyId: draft.companyId, before: { state: 'DRAFT', scope: draft.scope, partyId: draft.partyId, revision: draft.revision }, after: { state: 'IN_USE', scope: use.scope, partyId: use.partyId, revision, papers: row.papers } })
  emitted(tools, row, 'USED')
  return row
}

async function viewAfter(caller: CommandCaller, lookId: string): Promise<{ look: LookView }> {
  const { design: _design, ...look } = await answered(caller, await readableLook(caller, lookId))
  return { look }
}

/** POST /documents/looks/:lookId/use */
export async function useLook(caller: CommandCaller, lookId: string, body: { readonly version: number; readonly partyId?: string | undefined; readonly papers: readonly Paper[] }, idempotencyKey?: string): Promise<{ look: LookView }> {
  const draft = await changeableLook(caller, lookId)
  const partyId = body.partyId ?? null
  // Not theirs to use for more than the one invoice.
  if (!mayManage(actorOf(officeOf(caller)), draft.companyId, partyId)) throw new ForbiddenError()
  if (draft.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version is in use already.')
  if (partyId) await caller.withClient((db) => customerOf(db, draft.companyId, partyId))
  await refuseLook(caller, draft)
  await command(caller, { name: 'documents.useLook', idempotencyKey, input: { lookId, ...body }, record: { type: 'DocumentLook', id: lookId, expectedVersion: body.version } }, async (tools) => {
    const current = await tools.tx.documentLook.findUniqueOrThrow({ where: { id: lookId }, select: COLUMNS })
    if (current.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version is in use already.')
    const row = await putIntoUse(tools, current, { scope: partyId ? 'CUSTOMER' : 'EVERYBODY', partyId, papers: body.papers })
    return { id: row.id }
  })
  return viewAfter(caller, lookId)
}

/** A design written as the next version of these people and used at once, in one command. */
async function writeAndUse(caller: CommandCaller, name: string, look: NewLook, papers: readonly Paper[], input: unknown, idempotencyKey?: string): Promise<{ look: LookView }> {
  await refuseDesign(caller, look.companyId, look.design)
  const { result } = await command(caller, { name, idempotencyKey, input }, async (tools) => {
    const draft = await insertLook(tools, look)
    return { id: (await putIntoUse(tools, draft, { scope: look.scope, partyId: look.partyId, papers })).id }
  })
  return viewAfter(caller, result.id)
}

/** POST /documents/looks/use-ready: for everybody, on every paper. */
export async function useReadyLook(caller: CommandCaller, body: { readonly companyId: string; readonly ready: ReadyLook }, idempotencyKey?: string): Promise<{ look: LookView }> {
  const actor = actorOf(officeOf(caller))
  if (!mayRead(actor, body.companyId, null)) throw new NotFoundError('Company not found.')
  if (!mayManage(actor, body.companyId)) throw new ForbiddenError()
  const design = await caller.withClient((db) => startOf(db, caller, { companyId: body.companyId, partyId: null }, { ready: body.ready }))
  return writeAndUse(caller, 'documents.useReadyLook', { companyId: body.companyId, scope: 'EVERYBODY', partyId: null, design }, PAPERS, body, idempotencyKey)
}

/** POST /documents/looks/:lookId/use-again: an old version, copied and used for the same people on the same papers. */
export async function useLookAgain(caller: CommandCaller, lookId: string, idempotencyKey?: string): Promise<{ look: LookView }> {
  const old = await manageableLook(caller, lookId)
  if (old.usedAt === null || old.scope === 'PAPER') throw lookRefused('NOT_IN_USE', 'Only a version that was in use before is used again.')
  return writeAndUse(caller, 'documents.useLookAgain', { companyId: old.companyId, scope: old.scope, partyId: old.partyId, design: shownDesign(old) }, old.papers.filter(isPaper), { lookId }, idempotencyKey)
}

/**
 * POST /documents/looks/:lookId/take-back: the look before is in use again. Nobody's invoice was made with it: it is a draft again
 * (`discard`: thrown away, for a ready look or an old version used in one press); else it is stopped and kept.
 */
export async function takeLookBack(caller: CommandCaller, lookId: string, body: { readonly discard?: boolean | undefined }, idempotencyKey?: string): Promise<{ state: 'DRAFT' | 'STOPPED' | 'DELETED' }> {
  const before = await manageableLook(caller, lookId)
  if (before.usedAt === null || before.stoppedAt !== null || before.scope === 'PAPER') throw lookRefused('NOT_IN_USE', 'This look is not in use: there is nothing to take back.')
  const { result } = await command(caller, { name: 'documents.takeLookBack', idempotencyKey, input: { lookId, ...body }, record: { type: 'DocumentLook', id: lookId } }, async (tools) => {
    const { tx, now } = tools
    await lockSeries(tx, `look|${before.companyId}|${peopleOf(before)}`)
    const newer = await tx.documentLook.findFirst({ where: { companyId: before.companyId, scope: before.scope, partyId: before.partyId, usedAt: { gt: before.usedAt! }, stoppedAt: null }, select: { revision: true } })
    if (newer) throw lookRefused('NOT_THE_NEWEST', `Version ${newer.revision} came into use after it: use the version you want again.`)
    const made = await tx.invoice.count({ where: { documentLookId: lookId } })
    const state = made > 0 ? ('STOPPED' as const) : body.discard ? ('DELETED' as const) : ('DRAFT' as const)
    const row = await tx.documentLook.update({ where: { id: lookId }, data: state === 'STOPPED' ? { stoppedAt: now, stoppedById: actorIdOf(tools) } : { usedAt: null, usedById: null, papers: [] }, select: COLUMNS })
    if (state === 'DELETED') await tx.documentLook.delete({ where: { id: lookId } })
    tools.audit({ recordType: 'DocumentLook', recordId: lookId, companyId: before.companyId, before: { state: 'IN_USE', papers: before.papers }, after: { state } })
    emitted(tools, row, 'TAKEN_BACK')
    return { state }
  })
  return result
}

/** POST /documents/looks/stop: the looks in use of these people stop; what was before them (everybody's look, the old paper) is back. */
export async function stopLooks(caller: CommandCaller, body: { readonly companyId: string; readonly partyId?: string | undefined }, idempotencyKey?: string): Promise<{ lookIds: string[] }> {
  const actor = actorOf(officeOf(caller))
  const partyId = body.partyId ?? null
  if (!mayRead(actor, body.companyId, partyId)) throw new NotFoundError('Company not found.')
  if (!mayManage(actor, body.companyId, partyId)) throw new ForbiddenError()
  const { result } = await command(caller, { name: 'documents.stopLooks', idempotencyKey, input: body }, async (tools) => {
    await lockSeries(tools.tx, `look|${body.companyId}|${partyId ?? 'everybody'}`)
    const rows = await tools.tx.documentLook.findMany({ where: { companyId: body.companyId, scope: partyId ? 'CUSTOMER' : 'EVERYBODY', partyId, usedAt: { not: null }, stoppedAt: null }, select: COLUMNS })
    if (rows.length === 0) throw lookRefused('NOT_IN_USE', 'No look is in use here: the papers print as before already.')
    await moveAll(tools, rows, { stoppedAt: tools.now, stoppedById: actorIdOf(tools) }, 'STOPPED')
    return { lookIds: rows.map((row) => row.id) }
  })
  return result
}

/** POST /documents/looks/resume: the way back of a stop. */
export async function resumeLooks(caller: CommandCaller, body: { readonly companyId: string; readonly lookIds: readonly string[] }, idempotencyKey?: string): Promise<{ lookIds: string[] }> {
  for (const lookId of body.lookIds) if ((await manageableLook(caller, lookId)).companyId !== body.companyId) throw new NotFoundError('Look not found.')
  const { result } = await command(caller, { name: 'documents.resumeLooks', idempotencyKey, input: body }, async (tools) => {
    const rows = await tools.tx.documentLook.findMany({ where: { companyId: body.companyId, id: { in: [...body.lookIds] }, stoppedAt: { not: null } }, select: COLUMNS })
    if (rows.length === 0) throw lookRefused('NOT_IN_USE', 'These looks are not stopped.')
    await moveAll(tools, rows, { stoppedAt: null, stoppedById: null }, 'RESUMED')
    return { lookIds: rows.map((row) => row.id) }
  })
  return result
}

async function moveAll(tools: CommandTools, rows: readonly LookRow[], data: Prisma.DocumentLookUpdateInput, change: 'STOPPED' | 'RESUMED'): Promise<void> {
  for (const row of rows) {
    const moved = await tools.tx.documentLook.update({ where: { id: row.id }, data: { ...data, version: { increment: 1 } }, select: COLUMNS })
    tools.audit({ recordType: 'DocumentLook', recordId: row.id, companyId: row.companyId, before: { state: change === 'STOPPED' ? 'IN_USE' : 'STOPPED' }, after: { state: change === 'STOPPED' ? 'STOPPED' : 'IN_USE' } })
    emitted(tools, moved, change)
  }
}

/** DELETE /documents/looks/:lookId */
export async function deleteLook(caller: CommandCaller, lookId: string, version: number, idempotencyKey?: string): Promise<{ deleted: string }> {
  const before = await changeableLook(caller, lookId)
  if (before.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version was in use: it is kept (papers were made with it).')
  const { result } = await command(caller, { name: 'documents.deleteLook', idempotencyKey, input: { lookId, version }, record: { type: 'DocumentLook', id: lookId, expectedVersion: version } }, async (tools) => {
    const current = await tools.tx.documentLook.findUniqueOrThrow({ where: { id: lookId }, select: COLUMNS })
    if (current.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version was in use: it is kept (papers were made with it).')
    await tools.tx.documentLook.delete({ where: { id: lookId } })
    tools.audit({ recordType: 'DocumentLook', recordId: lookId, companyId: current.companyId, before: { state: 'DRAFT', scope: current.scope, partyId: current.partyId, revision: current.revision } })
    emitted(tools, current, 'DELETED')
    return { deleted: lookId }
  })
  return result
}

// ── pictures and the PDF ─────────────────────────────────────────────────────────────────────────────────────────────

/** GET /documents/looks/pictures/:companyId/:fileId: a picture of the company's own (its logos, a look's), for the paper on the screen. */
export async function lookPicture(caller: CommandCaller, companyId: string, fileId: string): Promise<LogoBytes> {
  const file = mayRead(actorOf(officeOf(caller)), companyId, null) && isUuid(fileId) ? await caller.withClient((client) => usableLogoFile(client, companyId, fileId)) : null
  const picture = file ? await logoBytes(caller, file) : null
  if (!picture) throw new NotFoundError('Picture not found.')
  return picture
}

/** The company's legal data wearing one version (whatever its state), for a PDF of it. */
export async function companyWearing(caller: CommandCaller, look: LookRow): Promise<Awaited<ReturnType<typeof companyLegalOf>>> {
  const company = await companyLegalOf(caller, look.companyId)
  const around = await caller.withClient((client) => lookSurroundings(client, caller, look.companyId))
  const worn = { id: look.id, revision: look.revision, design: shownDesign(look), ...around }
  return attachLooks(company, Object.fromEntries(PAPERS.map((paper) => [paper, worn])))
}

/** GET /documents/looks/:lookId/preview: a made-up paper with the "sample" banner; stored nowhere. */
export async function previewLook(caller: CommandCaller, lookId: string, query: { readonly paper: Paper; readonly language: DocumentLanguage }, clock: Clock): Promise<{ pdf: Buffer; fileName: string }> {
  const look = await readableLook(caller, lookId)
  const company = await companyWearing(caller, look)
  const problems = legalProblems(company)
  if (problems.length > 0) throw new InvalidStateError('The company is not complete: a paper cannot be printed without its address and its tax number.')
  const composed = composeDocument(lookSample(query.paper, query.language, company, businessDate(clock.now())))
  return { pdf: await renderDocumentPdf(composed), fileName: `${composed.title} - ${composed.banner}.pdf` }
}
