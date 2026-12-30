import type { FastifyRequest } from 'fastify'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { inWords, ConflictError, DomainError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { DRAWING_PAGES_ACTION, pageFileName, pagesSaid } from '@nexus/factory-domain/production/print-start/pages'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { prepareFileCopy, putGeneratedFile, recordGeneratedFile, systemCallerOf, type PreparedGeneratedFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { placingOrder } from '../prints/placements'
import { cutPage, opensForCutting, PageNotCut } from './cut-page'
import { isPageOf } from './cut-pages'
import { isOfOwnDesign, productOf, readDesigns, type DesignRead, type DrawingFile } from './design-facts'
import { mayKeep, seenState, standsOf } from './drawing'
import { lookAtDesigns } from './page-counts'
import { goodsLinesOf } from './store'
import { namesFor } from './whose'

/**
 * Which page of the approved drawing belongs to which product.
 *
 *   GET /production/orders/:orderId/drawing-pages   the approved files, and each product with the page it has (`own`: a design that was put on it by hand; `has`: the
 *                                                   page it shows now, also one of a drawing before)
 *   PUT /production/orders/:orderId/drawing-pages   says it, product by product: a page, which is taken out of the file as it is and filed as that product's own design
 *                                                   (it prints with its scan code, its baskets show it, the customer sees it where they see the drawing); `keep`: it keeps the page it has; `none`:
 *                                                   it has no page, and the one it had goes away
 *
 * Who: the people who place the scan code (../prints/placements placingOrder).
 *
 * Nothing takes a page away but a person here. A yes to ANOTHER drawing says nothing about which page is which, and it can be the drawing of one product alone: the
 * pages stay, and the print asks by name for each product whose page is older than anything that could change it (factory-domain production/print-start/fresh).
 * Each answer is kept with the state that stood on the screen (`seen`): what changed meanwhile is looked at first. The same drawing approved again is the same
 * drawing. A design put on by hand is never taken off here; that it stays can be said, or a page is put over it.
 */
export interface DrawingPages {
  /**
   * `locked`: no page can be taken out of it (a password, or damaged). `yesAt`: when the customer said yes to it; null: a product's own design, which nobody asked about.
   * `for`: the products that can get a page of it. `olderFor`: a newer drawing has their yes for these. `fillFor`: its one page is filled in for these.
   */
  readonly files: { readonly fileId: string; readonly name: string; readonly contentType: string; readonly locked: boolean; readonly yesAt: string | null; readonly for: string[]; readonly olderFor: string[]; readonly fillFor: string[] }[]
  readonly seen: string
  readonly lines: {
    readonly salesOrderLineId: string
    readonly seq: number
    readonly label: string
    readonly name: string
    readonly who: string | null
    readonly code: string
    readonly own: boolean
    /** Its own design has several pages: one of them prints, never none. */
    readonly which: boolean
    readonly page: { readonly fileId: string; readonly page: number } | null
    readonly has: { readonly fileId: string; readonly contentType: string; readonly before: boolean } | null
    /** The last word of a person was that it has no page. `SAID`: and nothing changed since. */
    readonly none: 'SAID' | 'BEFORE' | null
  }[]
}
export interface SaidPages {
  readonly seen: string
  readonly pages: readonly { readonly salesOrderLineId: string; readonly fileId: string; readonly page: number }[]
  readonly keep?: readonly string[] | undefined
  readonly none?: readonly string[] | undefined
  /** For these products a person said: yes, the page of the OLDER drawing, though a newer one has the customer's yes. */
  readonly older?: readonly string[] | undefined
}

/**
 * A page that another one takes the place of, or that a person took away, goes: no older one of the line may come back in its place. Its history stays. When it is the
 * picture of the order too, it is never deleted: it is only no design of its line any more.
 */
async function takeOff(tools: CommandTools, fileId: string, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, reason: string): Promise<void> {
  if ((await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { pictureFileId: true } })).pictureFileId === fileId) {
    await tools.tx.storedFile.update({ where: { id: fileId }, data: { category: null }, select: { id: true } })
    tools.audit({ recordType: 'StoredFile', recordId: fileId, companyId: order.companyId, before: { category: 'ARTWORK' }, after: { category: null }, reason })
    return
  }
  const row = await tools.tx.storedFile.update({ where: { id: fileId }, data: { status: 'DELETED', deletedAt: tools.now }, select: { companyId: true, recordType: true, recordId: true } })
  tools.audit({ action: 'files.delete', recordType: 'StoredFile', recordId: fileId, companyId: row.companyId, before: { status: 'AVAILABLE' }, after: { status: 'DELETED' }, reason })
  tools.emit({ type: 'file.removed', subject: fileId, companyId: row.companyId, payload: { fileId, recordType: row.recordType, recordId: row.recordId, fileIds: [fileId], partyId: order.partyId } })
}

/** What the window opens with. Whether a file is locked is said here, before anybody chooses a page of it. */
export async function readDrawingPages(request: FastifyRequest, orderId: string): Promise<DrawingPages> {
  const caller = request as unknown as CommandCaller
  const { context } = await placingOrder(caller, orderId)
  await lookAtDesigns(caller, [orderId])
  const read = await drawingPages(caller, orderId)
  const system = systemCallerOf(request)(context.tenantId)
  const locked = new Set<string>()
  for (const file of read.files) if (file.contentType === 'application/pdf' && !(await opens(system, file.fileId))) locked.add(file.fileId)
  return { ...read, files: read.files.map((file) => ({ ...file, locked: locked.has(file.fileId) })) }
}

async function drawingPages(caller: CommandCaller, orderId: string): Promise<DrawingPages> {
  const { order, context } = await placingOrder(caller, orderId)
  return caller.withClient(async (db) => {
    const read = await readDesigns(db, order.id)
    const names = new Map((await db.style.findMany({ where: { id: { in: read.lines.map((line) => line.styleId) } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]))
    // Of what the customer wants no more, nothing is asked.
    const wanted = new Set((await goodsLinesOf(db, order.id, true)).map((line) => line.id))
    const lines = read.lines.filter((line) => wanted.has(line.id))
    const whose = await namesFor(db, context, order, lines)
    const nones = await noneSaidOf(db, order.id)
    // Who may not open the order's files reads the number of each, not its name (as in the window before it, ./preview.ts).
    const opensFiles = can(actorOf(context), FILES_READ, { companyId: order.companyId, partyId: order.partyId })
    return {
      files: read.offered.map((one, at) => ({ fileId: one.file.id, name: opensFiles ? one.file.originalName : `${at + 1}`, contentType: one.file.contentType, locked: false, yesAt: one.yesAt === null ? null : toUtcIso(new Date(one.yesAt)), for: [...one.for], olderFor: [...one.olderFor], fillFor: [...one.fillFor] })),
      seen: seenState(read),
      lines: lines.map((line) => {
        const shown = read.shows.get(line.id)
        const at = standsOf(read, line.id)
        const page = shown?.page ?? null
        const state = read.stands.lines.get(line.id)!
        const from = state.state === 'FRESH' && page ? read.offered.find((one) => isPageOf(page, one.file) && one.for.includes(line.id))?.file : undefined
        const which = state.which || isOfOwnDesign(read.facts, line.id)
        return {
          salesOrderLineId: line.id,
          seq: line.seq,
          label: line.label,
          name: names.get(line.styleId) ?? line.styleCode,
          who: whose.get(line.seq) ?? null,
          code: line.styleCode,
          own: !which && (at === 'OWN' || at === 'OWN_BEFORE'),
          which,
          page: page && from ? { fileId: from.id, page: page.page } : null,
          has: shown && at !== 'OWN' && !state.which ? { fileId: shown.fileId, contentType: shown.contentType, before: mayKeep(state) } : null,
          none: shown || !nones.has(line.id) ? null : nones.get(line.id) === state.token ? 'SAID' : 'BEFORE',
        }
      }),
    }
  })
}

/** The products whose last word was "no page", each with the state in which it was said; null: from before the state was kept. */
async function noneSaidOf(db: Parameters<typeof readDesigns>[0], orderId: string): Promise<Map<string, string | null>> {
  const rows = await db.auditLog.findMany({ where: { action: DRAWING_PAGES_ACTION, recordType: 'SalesOrder', recordId: orderId }, select: { after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
  const last = new Map<string, { readonly none: boolean; readonly seen: string | null }>()
  for (const { after } of rows) {
    const { pages = [], kept = [], none = [], noneSeen = {} } = (after ?? {}) as { pages?: readonly { lineId: string }[]; kept?: readonly string[]; none?: readonly string[]; noneSeen?: Readonly<Record<string, string>> }
    for (const id of [...pages.map((page) => page.lineId), ...kept]) if (!last.has(id)) last.set(id, { none: false, seen: null })
    for (const id of none) if (!last.has(id)) last.set(id, { none: true, seen: noneSeen[id] ?? null })
  }
  return new Map([...last].flatMap(([id, word]) => (word.none ? [[id, word.seen] as const] : [])))
}

const OWN = { en: 'A product has a design of its own now: it keeps it. Close this window and open it again.', it: 'Un prodotto ora ha un disegno suo: lo tiene. Chiudete questa finestra e riapritela.' }
const refusal = (code: string, words: { readonly en: string; readonly it: string }): DomainError => new DomainError('conflict', words.en, [{ path: `refusal/${code}`, message: words.en, words }], { en: words.en, it: words.it })

const LOCKED = { en: 'This PDF is locked or damaged: no page can be taken out of it. Ask for one without a password, or print the whole drawing.', it: 'Questo PDF è protetto o danneggiato: non si può prendere una pagina. Chiedetene uno senza password, o stampate tutto il disegno.' }
const MOVED = { en: 'Something changed since this window opened: the drawing, the picture of the order, or its products. Look at it, then say it again.', it: 'Qualcosa è cambiato da quando si è aperta questa finestra: il disegno, l’immagine dell’ordine o i suoi prodotti. Guardate, poi ditelo di nuovo.' }

const olderWords = (lines: readonly { readonly seq: number; readonly name: string }[]) => ({
  en: `A newer drawing has the customer’s yes. Say that the older page is right for ${lines.map((line) => `line ${line.seq} · ${line.name}`).join(', ')}, or choose the newer one.`,
  it: `Un disegno più nuovo ha il sì del cliente. Di' che la pagina più vecchia va bene per ${lines.map((line) => `riga ${line.seq} · ${line.name}`).join(', ')}, o scegli quella nuova.`,
})

interface ToCut {
  readonly lineId: string
  readonly product: string
  readonly file: DrawingFile
  readonly page: number
}

/** The drawing as it lies in the store; read as the tenant's system, after the walls were asked. */
async function bytesOf(system: CommandCaller, fileId: string): Promise<Uint8Array> {
  const file = await system.withClient((db) => db.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: { storeAccountId: true, storageKey: true, sizeBytes: true } }))
  const bytes = await processFiles().storage.read(system, file.storeAccountId, file.storageKey, file.sizeBytes)
  if (!bytes) throw new ConflictError('The drawing is missing from the file store; nothing was changed.', 'Il disegno manca nell’archivio dei file: non è cambiato nulla.')
  return bytes
}

/** A file that is missing from the store gives no page either: said as one that is damaged. */
const opens = (system: CommandCaller, fileId: string): Promise<boolean> =>
  bytesOf(system, fileId).then(opensForCutting, (error: unknown) => {
    if (error instanceof ConflictError) return false
    throw error
  })

/** The pages of these files, each in the store and not named by any row yet. `system`: reads and stores as the tenant's system, after the walls were asked. */
async function cutAll(system: CommandCaller, order: { readonly companyId: string; readonly partyId: string }, wanted: readonly ToCut[]): Promise<{ readonly one: ToCut; readonly of: number; readonly prepared: PreparedGeneratedFile }[]> {
  const runtime = processFiles()
  const out: { one: ToCut; of: number; prepared: PreparedGeneratedFile }[] = []
  // One drawing for many products is read once.
  const read = new Map<string, Uint8Array>()
  for (const one of wanted) {
    const { priced, visibility } = await system.withClient((db) => db.storedFile.findUniqueOrThrow({ where: { id: one.file.id }, select: { priced: true, visibility: true } }))
    // A page is seen by whom its drawing is seen: a design that the office keeps for itself stays there, whoever chooses its page. To show a file to the customer is a
    // right of its own, and a press of its own.
    const theirs = visibility.includes('PARTNER') || visibility.includes('LINK')
    const target = { companyId: order.companyId, recordType: 'SalesOrderLine', recordId: one.lineId, visibility: theirs ? (['OFFICE', 'PARTNER'] as const) : (['OFFICE'] as const), partyId: theirs ? order.partyId : null }
    const whole = async (): Promise<void> => void out.push({ one, of: 1, prepared: await prepareFileCopy(runtime, system, one.file.id, target) })
    if (one.file.contentType !== 'application/pdf') {
      if (one.page !== 1) refusePage(1)
      await whole()
      continue
    }
    const bytes = read.get(one.file.id) ?? (await bytesOf(system, one.file.id))
    read.set(one.file.id, bytes)
    const { body, of } = await cutPage(bytes, one.page).catch((error: unknown) => {
      throw error instanceof PageNotCut ? refusal('DRAWING_LOCKED', LOCKED) : error
    })
    if (!body) refusePage(of)
    if (of === 1) await whole()
    else out.push({ one, of, prepared: await putGeneratedFile(runtime, system, { ...target, kind: 'DOCUMENT', originalName: pageFileName(one.file.originalName, one.page, one.product), contentType: 'application/pdf', body, priced }) })
  }
  return out
}
function refusePage(of: number): never {
  const words = of === 1 ? 'This drawing has one page.' : `This drawing has ${of} pages.`
  throw new ValidationError(words, [{ path: 'body/pages', message: words }])
}

const NO_PAGE_TO_KEEP = { en: 'A product has no page to keep any more. Close this window and open it again.', it: 'Un prodotto non ha più una pagina da tenere. Chiudete questa finestra e riapritela.' }

export async function setDrawingPages(request: FastifyRequest, orderId: string, said: SaidPages, idempotencyKey?: string): Promise<DrawingPages> {
  const caller = request as unknown as CommandCaller
  const { order, context } = await placingOrder(caller, orderId)
  const system = systemCallerOf(request)(context.tenantId)
  const { pages } = said
  const keep = said.keep ?? []
  const none = said.none ?? []
  await lookAtDesigns(caller, [order.id])
  const now = await drawingPages(caller, order.id)
  const read = await caller.withClient((db) => readDesigns(db, order.id))
  const offerOf = (state: DesignRead, page: { readonly fileId: string; readonly salesOrderLineId: string }) => state.offered.find((one) => one.file.id === page.fileId && one.for.includes(page.salesOrderLineId))
  const lineOf = (id: string) => now.lines.find((line) => line.salesOrderLineId === id)
  const named = [...pages.map((page) => page.salesOrderLineId), ...keep, ...none]
  const problems: Issue[] = named.flatMap((id) => (lineOf(id) ? [] : [{ path: 'body', ...inWords('Not a product of this order.', 'Non è un prodotto di questo ordine.') }]))
  if (new Set(named).size !== named.length) problems.push({ path: 'body', ...inWords('A product is said once: a page, the page it has, or none.', 'Un prodotto si dice una volta sola: una pagina, la pagina che ha, o nessuna.') })
  if (problems.length > 0) throw new ValidationError('These pages do not fit the order.', problems, 'Queste pagine non vanno bene per l’ordine.')
  /** What does not fit what stands now: asked before anything is cut, and again inside the command. What a person said is about what they saw, and about nothing newer. */
  const check = (state: DesignRead): void => {
    if (seenState(state) !== said.seen) throw refusal('DRAWING_MOVED', MOVED)
    const byHand = (id: string) => state.shows.has(id) && state.shows.get(id)!.page === null
    const which = (id: string) => state.stands.lines.get(id)!.which
    // A page takes the place of a design that something could have changed since, or of one with several pages; that one stays under it, and nobody takes it off here.
    if (none.some((id) => byHand(id) || isOfOwnDesign(state.facts, id)) || pages.some((page) => byHand(page.salesOrderLineId) && !which(page.salesOrderLineId) && !mayKeep(state.stands.lines.get(page.salesOrderLineId)!))) throw refusal('OWN_DESIGN', OWN)
    if (pages.some((page) => !offerOf(state, page))) throw refusal('DRAWING_MOVED', MOVED)
    // An older drawing is a person's own word, never a slip: said for each product.
    const older = pages.filter((page) => offerOf(state, page)!.olderFor.includes(page.salesOrderLineId) && said.older?.includes(page.salesOrderLineId) !== true)
    if (older.length > 0) throw refusal('OLDER_PAGE', olderWords(older.map((page) => lineOf(page.salesOrderLineId)!)))
    if (keep.some((id) => !state.shows.has(id) || (state.stands.lines.get(id)!.state === 'OLD' && !mayKeep(state.stands.lines.get(id)!)))) throw refusal('NO_PAGE_TO_KEEP', NO_PAGE_TO_KEEP)
  }
  check(read)
  // What stands already is not cut again, not kept again, and what is not there does not go away.
  const wanted = pages.flatMap((page): ToCut[] => {
    const line = lineOf(page.salesOrderLineId)!
    if (line.page?.fileId === page.fileId && line.page.page === page.page) return []
    return [{ lineId: line.salesOrderLineId, product: `${line.seq} · ${line.name}`, file: read.files.get(page.fileId)!, page: page.page }]
  })
  const kept = keep.filter((id) => read.stands.lines.get(id)!.state === 'OLD')
  const gone = none.filter((id) => read.shows.has(id))
  // It had none already: the word itself is kept, so that nothing is filled in for it the next time.
  const without = none.filter((id) => !read.shows.has(id) && lineOf(id)!.none !== 'SAID')
  if (wanted.length + kept.length + gone.length + without.length === 0) return now
  const cut = await cutAll(system, order, wanted)
  await command(caller, { name: DRAWING_PAGES_ACTION, idempotencyKey, input: { orderId: order.id, seen: said.seen, pages: pages.map((page) => ({ ...page })), keep: [...keep], none: [...none] } }, async (tools) => {
    const current = await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { number: true, status: true } })
    if (current.status === 'CANCELLED' || current.status === 'CLOSED') throw new InvalidStateError(`Order ${current.number} is ${current.status}: its drawing changes no more.`, `L’ordine ${current.number} non è più aperto: il suo disegno non cambia più.`)
    // Read again: a yes or a design can have come while the pages were cut.
    const fresh = await readDesigns(tools.tx, order.id)
    check(fresh)
    /** The state this answer is about, and the product it is for. */
    const saidOf = (lineId: string) => ({ seen: fresh.stands.lines.get(lineId)!.token, question: fresh.stands.lines.get(lineId)!.question, product: productOf(fresh.lines.find((line) => line.id === lineId)!) })
    const filed: { lineId: string; fileId: string; from: string; page: number }[] = []
    for (const { one, of, prepared } of cut) {
      const old = fresh.shows.get(one.lineId)
      if (old?.page) await takeOff(tools, old.fileId, order, 'Another page of the drawing took its place.')
      const { id } = await recordGeneratedFile(tools, prepared, { category: 'ARTWORK', details: { cutFrom: one.file.id, page: one.page, of, sha256: one.file.sha256, ...saidOf(one.lineId) } })
      filed.push({ lineId: one.lineId, fileId: id, from: one.file.id, page: one.page })
    }
    for (const id of kept) tools.audit({ recordType: 'StoredFile', recordId: fresh.shows.get(id)!.fileId, companyId: order.companyId, after: { kept: true, ...saidOf(id) } })
    for (const id of gone) {
      const old = fresh.shows.get(id)
      if (old) await takeOff(tools, old.fileId, order, 'A person said that this product has no page.')
    }
    const named = (id: string) => ({ line: lineOf(id)!.seq, name: lineOf(id)!.name })
    // Of a product's own design no number is said: it is the only one.
    const drawings = now.files.flatMap((file) => (file.yesAt === null ? [] : [file.fileId]))
    const sentence = pagesSaid({
      pages: filed.map(({ lineId, from, page }) => ({ ...named(lineId), page, drawing: drawings.length > 1 && drawings.includes(from) ? drawings.indexOf(from) + 1 : null })),
      kept: kept.map(named),
      none: [...gone, ...without].map(named),
    })
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { pages: filed, kept, none: [...gone, ...without], noneSeen: Object.fromEntries([...gone, ...without].map((id) => [id, fresh.stands.lines.get(id)!.token])), said: sentence } })
    return { filed, kept, gone }
  })
  return drawingPages(caller, order.id)
}
