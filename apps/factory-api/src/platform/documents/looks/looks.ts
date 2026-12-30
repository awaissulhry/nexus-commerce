import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { LogoUploadBody } from '@nexus/factory-domain/branding/contracts'
import { imageSizeOf } from '@nexus/factory-domain/branding/rules'
import { COMPANIES_MANAGE, DOCUMENTS_VIEW, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { BRANDING_MANAGE } from '@nexus/factory-domain/branding/permissions'
import { said, inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type Clock } from '@nexus/factory-domain/core/time'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { strangeAccounts, wordsOfDesign } from '@nexus/factory-domain/documents/look/accounts'
import { attachLooks } from '@nexus/factory-domain/documents/look/attached'
import { LOOK_PICTURE_RECORD, type LooksPage, type LookPage, type LookView, type LookWithDesign, type PaperBasics } from '@nexus/factory-domain/documents/look/contracts'
import { BEFORE_DESIGN, designProblems, footUnderLines, pictureFiles, readyDesign, readyOf, rowsOn, sameDesign, withHiddenColumns, withTemplateWords, withWordsOf, type PaperDesign, type ReadyLook } from '@nexus/factory-domain/documents/look/design'
import { endOf, inUse, lookFor } from '@nexus/factory-domain/documents/look/in-use'
import { isPaper, PAPERS, type Paper } from '@nexus/factory-domain/documents/look/papers'
import { lookSample } from '@nexus/factory-domain/documents/look/sample'
import { inItaly, legalProblems } from '@nexus/factory-domain/documents/legal'
import { DOCUMENT_LANGUAGES, type CompanyLegal, type DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { eventFor } from '@nexus/factory-domain/events/define'
import { COMPANY_BANK_MANAGE } from '@nexus/factory-domain/sales/deposits/permissions'
import { events as templateEvents, type LookChange } from '@nexus/factory-domain/templates/events'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, SYSTEM_ACTOR_ID } from '../../../core/context'
import { logoBytes, usableLogoFile } from '../../branding/logo'
import { announcePicture, keepPicture, type PictureHome } from '../../branding/picture-upload'
import { documentTemplatesIn } from '../../templates/active'
import { lockSeries, namesOf, officeOf, person, refuseProblems } from '../../templates/store'
import { companyAccountsOf } from '../accounts'
import { companyLegalOf } from '../documents'
import { footIsFull, renderDocumentPdf } from '../pdf'
import { designOf, LOOK_VERSION, lookSurroundings, lookVersionOf, type Reader, type VersionRow } from './in-use'
import { seenPicture } from './pictures'
import { lookRefused, mayChange, mayManage, mayRead } from './rights'

/**
 * How the papers look (factory-db DocumentLook; factory-domain documents/look): the page with the three ready looks, the designer,
 * and "Use it".
 *
 *   GET    /documents/looks?companyId            what stands on every paper (logo, colour, foot, legal data), the looks in use with
 *                                                their designs, the open drafts, the papers that still print as before
 *   GET    /documents/looks/versions?companyId&partyId   the versions of everybody's look, or one customer's, the newest first
 *   GET    /documents/looks/:lookId              one version (documents.view; one of a customer only for who may see them)
 *   POST   /documents/looks                      a draft, from the look in use, or the one these people have begun; from a version
 *                                                or a ready look: that look, or what was begun from it since the look in use now
 *                                                (a draft nobody has changed is no version yet: it is lent out again, never listed)
 *   PUT    /documents/looks/:lookId              the draft's design, whole, at the version read (the designer saves by itself)
 *   POST   /documents/looks/:lookId/use          for everybody or one customer, on the papers named, from now on
 *   POST   /documents/looks/use-ready            a ready look for everybody on all papers, in one press
 *   POST   /documents/looks/:lookId/use-again    an old version copied and used, in one press
 *   POST   /documents/looks/:lookId/take-back    the way back of a use: the look before is in use again; this one is a draft again,
 *                                                or stopped when an invoice was made with it
 *   POST   /documents/looks/stop, …/resume       a customer gets everybody's look again; everybody the paper as before; and back
 *   POST   /documents/looks/:lookId/pictures, …/pictures/:fileId/complete   a picture for the draft (./pictures.ts says who sees it)
 *   DELETE /documents/looks/:lookId?version      a draft thrown away (a version that was used is kept for good)
 *   GET    /documents/looks/:lookId/preview      the PDF with a made-up paper and the "sample" banner (with a real invoice:
 *                                                modules/invoicing/look.ts)
 *
 * Changing them is documents.templates.manage over the company; a look for ONE invoice (scope PAPER) also belongs to who may write
 * that draft (invoices.manage over its customer). A paper already issued keeps its PDF and the look it was made with. The e-invoice
 * file is made without any of this.
 */

const [lookChanged] = templateEvents
const accountNamed = templateEvents.find((event) => event.type === 'document_look.account_named')!
const COLUMNS = { ...LOOK_VERSION, key: true, design: true, usedById: true, version: true, createdAt: true, createdById: true, updatedAt: true, party: { select: { legalName: true, tradeName: true } } } as const satisfies Prisma.DocumentLookSelect
export type LookRow = Prisma.DocumentLookGetPayload<{ select: typeof COLUMNS }>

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
export async function basicsOf(caller: CommandCaller, companyId: string): Promise<PaperBasics> {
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
  // As one press would put them on the papers: with the words the papers say today.
  const ready = await readyOnes(caller, companyId)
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
      // One that was only opened is no version yet.
      drafts: views.filter((view, index) => view.usedAt === null && !untouched(rows[index]!)),
      asBefore: PAPERS.filter((paper) => !dressed.has(paper)),
      ready,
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

/** The points of all pictures of one look together: every PDF unpacks them all at once. */
const PICTURE_POINTS_MAX = 16_000_000

/**
 * What is wrong with a design, refused in one answer: its rules, its pictures (none this person may not see), what stands at the foot,
 * and an account its words name that is not the company's. `known`: the design whose words were there before this person wrote.
 */
export async function refuseDesign(caller: CommandCaller, look: Pick<LookRow, 'companyId' | 'scope'>, design: PaperDesign, known: PaperDesign | null = null): Promise<void> {
  const { companyId } = look
  const problems = designProblems(design)
  let points = 0
  for (const fileId of pictureFiles(design)) {
    const file = await seenPicture(caller, companyId, fileId)
    if (!file) problems.push({ path: 'body/design/pictures', ...inWords('A picture of the look is not there: it is no picture of this company, or not one you may see.', 'Un’immagine di questo aspetto non c’è: non è di questa società, o non la puoi vedere.') })
    const size = file ? imageSizeOf((await logoBytes(caller, file))?.bytes ?? new Uint8Array()) : null
    points += size ? size.width * size.height : 0
  }
  if (points > PICTURE_POINTS_MAX) problems.push({ path: 'body/design/pictures/points', ...inWords('The pictures of this look are too large together: take one off, or use smaller ones.', 'Le immagini di questo aspetto insieme sono troppo grandi: togline una, o usane di più piccole.') })
  const strange = await strangeAccountsIn(caller, companyId, wordsOfDesign(design), known ? wordsOfDesign(known) : [])
  if (strange.length > 0 && (look.scope === 'PAPER' || !can(actorOf(officeOf(caller)), COMPANY_BANK_MANAGE, { companyId }))) {
    problems.push({ path: 'body/design/account', ...inWords(look.scope === 'PAPER' ? `These words name another bank account (${strange[0]}). A paper of one invoice names only the company's own.` : `These words name a bank account that is not the company's (${strange[0]}): only who may change the company's account may write it.`, look.scope === 'PAPER' ? `Queste parole hanno un altro conto bancario (${strange[0]}). Il documento di una fattura ha solo il conto della società.` : `Queste parole hanno un conto bancario che non è della società (${strange[0]}): lo scrive solo chi può cambiare il conto della società.`) })
  }
  if (problems.length === 0 && (await footTooFull(caller, companyId, design))) problems.push({ path: 'body/design/foot', ...inWords('Too much for the foot: it holds a third of a page. Put some of it under the lines.', 'È troppo per il piè di pagina: tiene un terzo della pagina. Metti una parte sotto le righe.') })
  refuseProblems(problems, said('The look cannot be kept like this.', 'L’aspetto così non si può tenere.'))
}

/** The accounts some words name that are neither the company's own nor in `known`. */
export async function strangeAccountsIn(caller: CommandCaller, companyId: string, words: readonly string[], known: readonly string[] = []): Promise<string[]> {
  if (strangeAccounts(words, [], known).length === 0) return []
  return strangeAccounts(words, await caller.withClient((db) => companyAccountsOf(db, companyId)), known)
}

/** Whether the words and pictures at the foot leave the legal line no room on some paper: measured as they are printed. */
async function footTooFull(caller: CommandCaller, companyId: string, design: PaperDesign): Promise<boolean> {
  if (design.foot.every((row) => row.cells.every((cell) => cell.thing.kind === 'legal' || cell.thing.kind === 'page'))) return false
  const company = await wearing(caller, companyId, { id: null, revision: 1, design })
  // A company without its address or tax number prints nothing yet.
  if (legalProblems(company).length > 0) return false
  const measured = new Set<string>()
  for (const paper of PAPERS) {
    const foot = JSON.stringify(rowsOn(design.foot, paper))
    if (measured.has(foot)) continue
    measured.add(foot)
    for (const language of DOCUMENT_LANGUAGES) if (await footIsFull(composeDocument(lookSample(paper, language, company, '2026-01-01')))) return true
  }
  return false
}

/** Every account a design names that is none of the company's own: what its papers would say, however long the words stand there. */
const accountsNamed = async (db: Pick<FactoryClient | CommandTx, 'company' | 'bankAccount'>, companyId: string, design: PaperDesign): Promise<string[]> => {
  const words = wordsOfDesign(design)
  return strangeAccounts(words, [], []).length === 0 ? [] : strangeAccounts(words, await companyAccountsOf(db, companyId), [])
}

/** Papers that name another account come into use only with a fresh code, as the bank account itself changes only with one. */
async function codeForAccounts(caller: CommandCaller, companyId: string, designs: readonly PaperDesign[], stepUp: StepUp): Promise<void> {
  for (const design of designs)
    if ((await caller.withClient((db) => accountsNamed(db, companyId, design))).length > 0) {
      await stepUp()
      return
    }
}
export type StepUp = () => void | Promise<void>

/** A look used for one invoice only: it names no account but the company's own and what the papers in use name already (told when they came into use). */
export async function refuseForOnePaper(caller: CommandCaller, look: LookRow, partyId: string): Promise<void> {
  const [strange] = await caller.withClient(async (db) => {
    const named = await accountsNamed(db, look.companyId, shownDesign(look))
    if (named.length === 0) return []
    const used = await db.documentLook.findMany({ where: { companyId: look.companyId, scope: { not: 'PAPER' }, usedAt: { not: null }, stoppedAt: null, OR: [{ partyId: null }, { partyId }] }, select: { design: true } })
    return strangeAccounts(wordsOfDesign(shownDesign(look)), await companyAccountsOf(db, look.companyId), used.flatMap((row) => wordsOfDesign(shownDesign(row))))
  })
  if (strange) refuseProblems([{ path: 'body/design/account', ...inWords(`These words name another bank account (${strange}). A paper of one invoice names only the company's own.`, `Queste parole hanno un altro conto bancario (${strange}). Il documento di una fattura ha solo il conto della società.`) }], said('The look cannot be used like this.', 'L’aspetto così non si può usare.'))
}

/** Inside the command that brings a look into use (again): every Owner hears which other account its papers name. */
async function tellAccounts(tools: CommandTools, row: LookRow): Promise<void> {
  const named = await accountsNamed(tools.tx, row.companyId, shownDesign(row))
  if (named.length === 0 || row.scope === 'PAPER') return // one invoice's own paper names only what a look in use, told already, brought
  const byId = 'actorId' in tools.context ? tools.context.actorId : null
  tools.emit(eventFor(accountNamed, { subject: row.id, companyId: row.companyId, payload: { lookId: row.id, companyId: row.companyId, revision: row.revision, ends: [...new Set(named.map((iban) => iban.slice(-4)))], byId } }))
}

/** A version's design checked again before it is used: a draft written before a rule is used only as the rules hold. */
export const refuseLook = (caller: CommandCaller, look: LookRow): Promise<void> => refuseDesign(caller, look, shownDesign(look), shownDesign(look))

/** The design a new look starts from: a version, a ready look, the look in use of these people, everybody's, else the paper as it is. */
async function startOf(db: FactoryClient, caller: CommandCaller, people: { readonly companyId: string; readonly partyId: string | null }, ask: { readonly from?: string | undefined; readonly ready?: ReadyLook | undefined }): Promise<PaperDesign> {
  // Row-level security finds no company of another tenant.
  if (!(await db.company.findUnique({ where: { id: people.companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.')
  if (ask.from) {
    const source = await db.documentLook.findFirst({ where: { id: ask.from, companyId: people.companyId }, select: COLUMNS })
    // A version of another customer is not theirs to start from.
    if (!source || (source.partyId !== null && source.partyId !== people.partyId)) throw new ValidationError('Start from a look of the same people.', [{ path: 'body/from', ...inWords('Start from a look for everybody, or for this customer.', 'Parti da un aspetto per tutti, o per questo cliente.') }], 'Parti da un aspetto delle stesse persone.')
    return shownDesign(source)
  }
  const used = await db.documentLook.findMany({ where: { companyId: people.companyId, usedAt: { not: null }, scope: { not: 'PAPER' }, OR: [{ partyId: null }, ...(people.partyId ? [{ partyId: people.partyId }] : [])] }, select: LOOK_VERSION, orderBy: [{ usedAt: 'desc' }, { revision: 'desc' }] })
  const versions = used.map(lookVersionOf)
  if (ask.ready) return dressedReady(db, caller, people, readyDesign(ask.ready), versions)
  const now = versions.filter((version) => version.stoppedAt === null)
  const newest = (people.partyId ? now.find((version) => version.partyId === people.partyId) : undefined) ?? now.find((version) => version.partyId === null)
  if (newest) return shownDesign((await db.documentLook.findUnique({ where: { id: newest.id }, select: COLUMNS }))!)
  // The paper as it is today: its templates' words as words of the look (they can be changed now), without the columns they left out.
  const templates = await documentTemplatesIn(db, caller, people.companyId)
  const words = withTemplateWords(withHiddenColumns(BEFORE_DESIGN, templates), templates)
  const plain = (rows: PaperDesign['top']): PaperDesign['top'] => rows.filter((row) => !row.cells.some((cell) => cell.thing.kind === 'intro' || cell.thing.kind === 'terms'))
  return { ...words, top: plain(words.top), papers: Object.fromEntries(PAPERS.map((paper) => [paper, { ...words.papers[paper], after: plain(words.papers[paper].after) }])) as PaperDesign['papers'] }
}

/**
 * A ready look with the words these people's papers say today: of the look that dresses each paper now; a paper no look dresses now
 * (none ever did, or the last one was stopped) prints the company's old template, so it brings the words of that.
 */
async function dressedReady(db: FactoryClient, caller: CommandCaller, people: { readonly companyId: string; readonly partyId: string | null }, ready: PaperDesign, versions: ReturnType<typeof lookVersionOf>[]): Promise<PaperDesign> {
  const chosen = PAPERS.flatMap((paper) => {
    const look = lookFor(versions, paper, people.partyId)
    return look ? [{ paper, id: look.id }] : []
  })
  const rows = await db.documentLook.findMany({ where: { id: { in: [...new Set(chosen.map((entry) => entry.id))] } }, select: { id: true, design: true } })
  const worn = Object.fromEntries(chosen.map((entry) => [entry.paper, shownDesign(rows.find((row) => row.id === entry.id)!)]))
  const plain = PAPERS.filter((paper) => !chosen.some((entry) => entry.paper === paper))
  return withWordsOf(plain.length > 0 ? withTemplateWords(ready, await documentTemplatesIn(db, caller, people.companyId), plain) : ready, worn)
}

/** startOf, and words brought along that are too many for the foot under the lines (measured after its read is over: a scope has one connection). */
async function begun(caller: CommandCaller, people: Parameters<typeof startOf>[2], ask: Parameters<typeof startOf>[3]): Promise<PaperDesign> {
  const design = await caller.withClient((db) => startOf(db, caller, people, ask))
  return (await footTooFull(caller, people.companyId, design)) ? footUnderLines(design) : design
}

/** The three ready looks for everybody, each as it would be used now. */
async function readyOnes(caller: CommandCaller, companyId: string): Promise<LooksPage['ready']> {
  const people = { companyId, partyId: null }
  return { CLEAR: await begun(caller, people, { ready: 'CLEAR' }), BAND: await begun(caller, people, { ready: 'BAND' }), LETTER: await begun(caller, people, { ready: 'LETTER' }) }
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

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string => ('actorId' in tools.context ? tools.context.actorId : SYSTEM_ACTOR_ID)

/** Nobody has saved anything on it yet: a look somebody only opened. No version for anybody: the page never lists it. */
const untouched = (row: Pick<LookRow, 'version' | 'usedAt'>): boolean => row.usedAt === null && row.version === 1

/**
 * POST /documents/looks: a draft for everybody or one customer. Asked for no look: the newest one these people have begun. Asked for a
 * ready look or a version, that is what opens: a draft that is it, or that was begun from it (in its style) since the look these people
 * have now came into use: one begun version, not one more for each press. Else a new one; a version begun in another style stays beside it.
 * Whoever only looked and changed nothing gets their own untouched draft again, as the look asked for now: it takes no new number.
 */
export async function createLook(caller: CommandCaller, body: { readonly companyId: string; readonly partyId?: string | undefined; readonly from?: string | undefined; readonly ready?: ReadyLook | undefined; readonly fresh?: boolean | undefined }, idempotencyKey?: string): Promise<{ look: LookWithDesign; created: boolean }> {
  const actor = actorOf(officeOf(caller))
  const partyId = body.partyId ?? null
  if (!mayRead(actor, body.companyId, partyId)) throw new NotFoundError(partyId ? 'Customer not found.' : 'Company not found.')
  if (!mayManage(actor, body.companyId, partyId)) throw new ForbiddenError()
  if (partyId) await caller.withClient((db) => customerOf(db, body.companyId, partyId))
  const people = { companyId: body.companyId, partyId }
  const where = { companyId: body.companyId, scope: partyId ? ('CUSTOMER' as const) : ('EVERYBODY' as const), partyId, usedAt: null }
  const begunBefore = (db: Reader): Promise<LookRow[]> => (body.fresh ? Promise.resolve([]) : db.documentLook.findMany({ where, select: COLUMNS, orderBy: { revision: 'desc' }, take: 50 }))
  const [drafts, since] = await caller.withClient(async (db) => [await begunBefore(db), await usedSince(db, where)] as const)
  const asked = body.ready !== undefined || body.from !== undefined
  const changed = drafts.find((row) => !untouched(row))
  if (changed && !asked) return { look: await answered(caller, changed), created: false }
  const design = await begun(caller, people, body)
  const sameOne = (rows: readonly LookRow[]): LookRow | undefined =>
    rows.find((row) => sameDesign(shownDesign(row), design)) ??
    rows.find((row) => !untouched(row) && (!asked || (shownDesign(row).style === design.style && (since === null || row.createdAt >= since))))
  const open = sameOne(drafts)
  if (open) return { look: await answered(caller, open), created: false }
  // Its words were on the papers before.
  await refuseDesign(caller, { companyId: body.companyId, scope: where.scope }, design, design)
  const { result } = await command(caller, { name: 'documents.createLook', idempotencyKey, input: body }, async (tools) => {
    await lockSeries(tools.tx, `look|${body.companyId}|${partyId ?? 'everybody'}`)
    const raced = sameOne(await begunBefore(tools.tx))
    if (raced) {
      tools.audit({ recordType: 'DocumentLook', recordId: raced.id, companyId: raced.companyId, after: { opened: true } })
      return { id: raced.id }
    }
    const lent = (await begunBefore(tools.tx)).find((row) => untouched(row) && row.createdById === actorIdOf(tools))
    if (lent) {
      await tools.tx.documentLook.update({ where: { id: lent.id }, data: { design: design as unknown as Prisma.InputJsonValue } })
      tools.audit({ recordType: 'DocumentLook', recordId: lent.id, companyId: lent.companyId, after: { opened: true, style: design.style } })
      return { id: lent.id }
    }
    return { id: (await insertLook(tools, { companyId: body.companyId, scope: where.scope, partyId, design })).id }
  })
  return { look: await answered(caller, await readableLook(caller, result.id)), created: true }
}

/** Since when the look these people have now is in use; null: none is. */
async function usedSince(db: Reader, people: { readonly companyId: string; readonly scope: LookRow['scope']; readonly partyId: string | null }): Promise<Date | null> {
  const now = await db.documentLook.findFirst({ where: { companyId: people.companyId, scope: people.scope, partyId: people.partyId, usedAt: { not: null }, stoppedAt: null }, select: { usedAt: true }, orderBy: { usedAt: 'desc' } })
  return now?.usedAt ?? null
}

/**
 * A draft of a look for ONE invoice (modules/invoicing/look.ts, which checked who may write it): from the look that invoice would
 * be issued with (null: the paper as it is). This person's own such drafts a day old that were never used go: nothing names them.
 */
export async function draftForInvoice(caller: CommandCaller, invoice: { readonly companyId: string; readonly partyId: string; readonly lookId: string | null }, idempotencyKey?: string): Promise<{ lookId: string }> {
  const lookId = invoice.lookId
  const row = lookId ? await caller.withClient((db) => db.documentLook.findUnique({ where: { id: lookId }, select: COLUMNS })) : null
  const design = row ? shownDesign(row) : await begun(caller, { companyId: invoice.companyId, partyId: null }, {})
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
  if (!party || (party.companyId !== null && party.companyId !== companyId) || !party.roles.some((role) => role === 'CUSTOMER' || role === 'BRAND')) throw new ValidationError('Pick a customer of this company.', [{ path: 'body/partyId', ...inWords('Pick a customer of this company.', 'Scegli un cliente di questa società.') }])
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
  if (before.usedAt !== null) throw lookRefused('NOT_A_DRAFT', said('This version was put into use: it never changes. Change it into a new version.', 'Questa versione è già stata usata: non cambia più. Fanne una versione nuova.'))
  await refuseDesign(caller, before, body.design, shownDesign(before))
  await command(caller, { name: 'documents.saveLook', idempotencyKey, input: { lookId, ...body }, record: { type: 'DocumentLook', id: lookId, expectedVersion: body.version } }, async (tools) => {
    const current = await tools.tx.documentLook.findUniqueOrThrow({ where: { id: lookId }, select: { usedAt: true } })
    if (current.usedAt !== null) throw lookRefused('NOT_A_DRAFT', said('This version was put into use: it never changes. Change it into a new version.', 'Questa versione è già stata usata: non cambia più. Fanne una versione nuova.'))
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
  await tellAccounts(tools, row)
  return row
}

async function viewAfter(caller: CommandCaller, lookId: string): Promise<{ look: LookView }> {
  const { design: _design, ...look } = await answered(caller, await readableLook(caller, lookId))
  return { look }
}

/** POST /documents/looks/:lookId/use */
export async function useLook(caller: CommandCaller, lookId: string, body: { readonly version: number; readonly partyId?: string | undefined; readonly papers: readonly Paper[] }, stepUp: StepUp, idempotencyKey?: string): Promise<{ look: LookView }> {
  const draft = await changeableLook(caller, lookId)
  const partyId = body.partyId ?? null
  // Not theirs to use for more than the one invoice.
  if (!mayManage(actorOf(officeOf(caller)), draft.companyId, partyId)) throw new ForbiddenError()
  if (draft.usedAt !== null) throw lookRefused('NOT_A_DRAFT', said('This version is in use already.', 'Questa versione è già in uso.'))
  if (partyId) await caller.withClient((db) => customerOf(db, draft.companyId, partyId))
  // Made for one customer, with what it says to them: never for another one. (For everybody: the window says what it says.)
  if (draft.partyId !== null && partyId !== null && partyId !== draft.partyId) throw new ValidationError('This look was made for another customer.', [{ path: 'body/partyId', ...inWords('This look was made for another customer: use it for them, or for everybody.', 'Questo aspetto è di un altro cliente: usalo per lui, o per tutti.') }], 'Questo aspetto è di un altro cliente.')
  await refuseLook(caller, draft)
  await codeForAccounts(caller, draft.companyId, [shownDesign(draft)], stepUp)
  await command(caller, { name: 'documents.useLook', idempotencyKey, input: { lookId, ...body }, record: { type: 'DocumentLook', id: lookId, expectedVersion: body.version } }, async (tools) => {
    const current = await tools.tx.documentLook.findUniqueOrThrow({ where: { id: lookId }, select: COLUMNS })
    if (current.usedAt !== null) throw lookRefused('NOT_A_DRAFT', said('This version is in use already.', 'Questa versione è già in uso.'))
    const row = await putIntoUse(tools, current, { scope: partyId ? 'CUSTOMER' : 'EVERYBODY', partyId, papers: body.papers })
    return { id: row.id }
  })
  return viewAfter(caller, lookId)
}

/** A design written as the next version of these people and used at once, in one command. */
async function writeAndUse(caller: CommandCaller, name: `documents.${string}`, look: NewLook, papers: readonly Paper[], input: unknown, stepUp: StepUp, idempotencyKey?: string): Promise<{ look: LookView }> {
  await refuseDesign(caller, look, look.design, look.design)
  await codeForAccounts(caller, look.companyId, [look.design], stepUp)
  const { result } = await command(caller, { name, idempotencyKey, input }, async (tools) => {
    const draft = await insertLook(tools, look)
    return { id: (await putIntoUse(tools, draft, { scope: look.scope, partyId: look.partyId, papers })).id }
  })
  return viewAfter(caller, result.id)
}

/** POST /documents/looks/use-ready: for everybody, on every paper. */
export async function useReadyLook(caller: CommandCaller, body: { readonly companyId: string; readonly ready: ReadyLook }, stepUp: StepUp, idempotencyKey?: string): Promise<{ look: LookView }> {
  const actor = actorOf(officeOf(caller))
  if (!mayRead(actor, body.companyId, null)) throw new NotFoundError('Company not found.')
  if (!mayManage(actor, body.companyId)) throw new ForbiddenError()
  const design = await begun(caller, { companyId: body.companyId, partyId: null }, { ready: body.ready })
  return writeAndUse(caller, 'documents.useReadyLook', { companyId: body.companyId, scope: 'EVERYBODY', partyId: null, design }, PAPERS, body, stepUp, idempotencyKey)
}

/** POST /documents/looks/:lookId/use-again: an old version, copied and used for the same people on the same papers. */
export async function useLookAgain(caller: CommandCaller, lookId: string, stepUp: StepUp, idempotencyKey?: string): Promise<{ look: LookView }> {
  const old = await manageableLook(caller, lookId)
  if (old.usedAt === null || old.scope === 'PAPER') throw lookRefused('NOT_IN_USE', said('Only a version that was in use before is used again.', 'Si usa di nuovo solo una versione che è già stata in uso.'))
  return writeAndUse(caller, 'documents.useLookAgain', { companyId: old.companyId, scope: old.scope, partyId: old.partyId, design: shownDesign(old) }, old.papers.filter(isPaper), { lookId }, stepUp, idempotencyKey)
}

/**
 * POST /documents/looks/:lookId/take-back: the look before is in use again. Nobody's invoice was made with it: it is a draft again
 * (`discard`: thrown away, for a ready look or an old version used in one press); else it is stopped and kept.
 */
export async function takeLookBack(caller: CommandCaller, lookId: string, body: { readonly discard?: boolean | undefined }, idempotencyKey?: string): Promise<{ state: 'DRAFT' | 'STOPPED' | 'DELETED' }> {
  const before = await manageableLook(caller, lookId)
  if (before.usedAt === null || before.stoppedAt !== null || before.scope === 'PAPER') throw lookRefused('NOT_IN_USE', said('This look is not in use: there is nothing to take back.', 'Questo aspetto non è in uso: non c’è niente da ritirare.'))
  const { result } = await command(caller, { name: 'documents.takeLookBack', idempotencyKey, input: { lookId, ...body }, record: { type: 'DocumentLook', id: lookId } }, async (tools) => {
    const { tx, now } = tools
    await lockSeries(tx, `look|${before.companyId}|${peopleOf(before)}`)
    const newer = await tx.documentLook.findFirst({ where: { companyId: before.companyId, scope: before.scope, partyId: before.partyId, usedAt: { gt: before.usedAt! }, stoppedAt: null }, select: { revision: true } })
    if (newer) throw lookRefused('NOT_THE_NEWEST', said(`Version ${newer.revision} came into use after it: use the version you want again.`, `La versione ${newer.revision} è entrata in uso dopo: usa di nuovo la versione che vuoi.`))
    const made = await tx.invoice.count({ where: { documentLookId: lookId } })
    const state = made > 0 ? ('STOPPED' as const) : body.discard ? ('DELETED' as const) : ('DRAFT' as const)
    const row = await tx.documentLook.update({ where: { id: lookId }, data: state === 'STOPPED' ? { stoppedAt: now, stoppedById: actorIdOf(tools) } : { usedAt: null, usedById: null, papers: [] }, select: COLUMNS })
    if (state === 'DELETED') await tx.documentLook.delete({ where: { id: lookId } })
    tools.audit({ recordType: 'DocumentLook', recordId: lookId, companyId: before.companyId, before: { state: 'IN_USE', papers: before.papers }, after: { state } })
    emitted(tools, row, 'TAKEN_BACK')
    // What was before it dresses the papers again.
    const again = await tx.documentLook.findFirst({ where: { companyId: before.companyId, scope: before.scope, partyId: before.partyId, usedAt: { not: null }, stoppedAt: null }, select: COLUMNS, orderBy: { usedAt: 'desc' } })
    if (again) await tellAccounts(tools, again)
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
    if (rows.length === 0) throw lookRefused('NOT_IN_USE', said('No look is in use here: the papers print as before already.', 'Qui nessun aspetto è in uso: i documenti si stampano già come prima.'))
    await moveAll(tools, rows, { stoppedAt: tools.now, stoppedById: actorIdOf(tools) }, 'STOPPED')
    return { lookIds: rows.map((row) => row.id) }
  })
  return result
}

/** POST /documents/looks/resume: the way back of a stop. */
export async function resumeLooks(caller: CommandCaller, body: { readonly companyId: string; readonly lookIds: readonly string[] }, stepUp: StepUp, idempotencyKey?: string): Promise<{ lookIds: string[] }> {
  const stopped: LookRow[] = []
  for (const lookId of body.lookIds) stopped.push(await manageableLook(caller, lookId))
  if (stopped.some((row) => row.companyId !== body.companyId)) throw new NotFoundError('Look not found.')
  await codeForAccounts(caller, body.companyId, stopped.map(shownDesign), stepUp)
  const { result } = await command(caller, { name: 'documents.resumeLooks', idempotencyKey, input: body }, async (tools) => {
    const rows = await tools.tx.documentLook.findMany({ where: { companyId: body.companyId, id: { in: [...body.lookIds] }, stoppedAt: { not: null } }, select: COLUMNS })
    if (rows.length === 0) throw lookRefused('NOT_IN_USE', said('These looks are not stopped.', 'Questi aspetti non sono fermati.'))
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
    if (change === 'RESUMED') await tellAccounts(tools, moved)
  }
}

/** DELETE /documents/looks/:lookId */
export async function deleteLook(caller: CommandCaller, lookId: string, version: number, idempotencyKey?: string): Promise<{ deleted: string }> {
  const before = await changeableLook(caller, lookId)
  if (before.usedAt !== null) throw lookRefused('NOT_A_DRAFT', said('This version was in use: it is kept (papers were made with it).', 'Questa versione è stata in uso: resta (ci sono documenti fatti con lei).'))
  const { result } = await command(caller, { name: 'documents.deleteLook', idempotencyKey, input: { lookId, version }, record: { type: 'DocumentLook', id: lookId, expectedVersion: version } }, async (tools) => {
    const current = await tools.tx.documentLook.findUniqueOrThrow({ where: { id: lookId }, select: COLUMNS })
    if (current.usedAt !== null) throw lookRefused('NOT_A_DRAFT', said('This version was in use: it is kept (papers were made with it).', 'Questa versione è stata in uso: resta (ci sono documenti fatti con lei).'))
    await tools.tx.documentLook.delete({ where: { id: lookId } })
    tools.audit({ recordType: 'DocumentLook', recordId: lookId, companyId: current.companyId, before: { state: 'DRAFT', scope: current.scope, partyId: current.partyId, revision: current.revision } })
    emitted(tools, current, 'DELETED')
    return { deleted: lookId }
  })
  return result
}

// ── pictures ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The draft a picture is put into: who may change it, with files.upload. */
async function pictureHome(caller: CommandCaller, lookId: string): Promise<PictureHome> {
  const look = await changeableLook(caller, lookId)
  if (look.usedAt !== null) throw lookRefused('NOT_A_DRAFT', said('This version was put into use: it never changes. Change it into a new version.', 'Questa versione è già stata usata: non cambia più. Fanne una versione nuova.'))
  if (!can(actorOf(officeOf(caller)), FILES_UPLOAD, { companyId: look.companyId })) throw new ForbiddenError()
  return { companyId: look.companyId, recordType: LOOK_PICTURE_RECORD, recordId: look.id }
}

/** POST /documents/looks/:lookId/pictures: a picture announced; its bytes go straight to the store with the presigned PUT. */
export const announceLookPicture = async (caller: CommandCaller, lookId: string, body: LogoUploadBody, idempotencyKey?: string) => announcePicture(caller, await pictureHome(caller, lookId), body, idempotencyKey)

/** POST …/pictures/:fileId/complete: opened once and written again (branding/picture-upload.ts); the draft may name it from now on. */
export async function completeLookPicture(caller: CommandCaller, lookId: string, fileId: string, idempotencyKey?: string): Promise<{ picture: { fileId: string; name: string } }> {
  const file = await keepPicture(caller, await pictureHome(caller, lookId), fileId, idempotencyKey)
  return { picture: { fileId: file.id, name: file.originalName } }
}

// ── the PDF ─────────────────────────────────────────────────────────────────────────────────────────────

/** The company's legal data wearing one design on every paper. */
async function wearing(caller: CommandCaller, companyId: string, worn: { readonly id: string | null; readonly revision: number; readonly design: PaperDesign }): Promise<CompanyLegal> {
  const company = await companyLegalOf(caller, companyId)
  const look = { ...worn, ...(await caller.withClient((client) => lookSurroundings(client, caller, companyId))) }
  return attachLooks(company, Object.fromEntries(PAPERS.map((paper) => [paper, look])))
}

/** The company's legal data wearing one version (whatever its state), for a PDF of it. */
export const companyWearing = (caller: CommandCaller, look: LookRow): Promise<CompanyLegal> => wearing(caller, look.companyId, { id: look.id, revision: look.revision, design: shownDesign(look) })

/** GET /documents/looks/:lookId/preview: a made-up paper with the "sample" banner; stored nowhere. */
export async function previewLook(caller: CommandCaller, lookId: string, query: { readonly paper: Paper; readonly language: DocumentLanguage }, clock: Clock): Promise<{ pdf: Buffer; fileName: string }> {
  const look = await readableLook(caller, lookId)
  const company = await companyWearing(caller, look)
  const problems = legalProblems(company)
  if (problems.length > 0) throw new InvalidStateError('The company is not complete: a paper cannot be printed without its address and its tax number.', 'I dati della società non sono completi: senza indirizzo e partita IVA un documento non si stampa.')
  const composed = composeDocument(lookSample(query.paper, query.language, company, businessDate(clock.now())))
  return { pdf: await renderDocumentPdf(composed), fileName: `${composed.title} - ${composed.banner}.pdf` }
}
