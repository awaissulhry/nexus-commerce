import { DomainError } from '@nexus/factory-domain/core/errors'
import type { Words } from '@nexus/factory-domain/sales/change-requests/rules'
import { sheetsOnOrderWords } from '@nexus/factory-domain/production/print-start/checks'
import type { AcceptAs, AcceptLineMapEntry } from '@nexus/factory-domain/sales/portal-ordering/office'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { ApiError } from '../../../core/errors'
import { prepareFileCopy, recordGeneratedFile, type PreparedGeneratedFile } from '../../../platform/files/files'
import type { FileAudience } from '../../../platform/files/rules'
import { moveFilesInCommand, type FileMove, type MovedFile } from '../../../platform/files/move-record'
import type { FilesRuntime } from '../../../platform/files/service'
import { LIVE_FILE_STATUS } from '../../../platform/files/live' // s3-files (N11)

/**
 * B-CP-077 (customer page plan C5, 12 §9 B-CP-062: "ARTWORK onto the order lines"): the customer's logos on its request carried to
 * what the accept made from it, AFTER the accept's command (as B-TH-025 carries an inquiry's files: the order stands even when a
 * file cannot be copied, and the answer says which and why). The draft's files of part LOGO are StoredFile category ARTWORK, on the
 * draft or on one of its lines (B-CP-072):
 *
 *   on a line     copied onto every order line (quote line) made from that request line, by the accept's line map — where the
 *                 line's artwork lives for the office, production and the portal (modules/sales/configurator artworkOf); a quote
 *                 line's artwork travels on to the order made from the quote without another copy
 *   on the draft  copied onto the order (quote) itself, beside its own files (the order's file set, production's order files)
 *
 * Each copy is the files platform's (prepareFileCopy: the bytes read from the store and checked against their SHA-256, put under a
 * new key, outside any transaction; then one command records every copy, recordGeneratedFile, each NAMING ITS SOURCE), category
 * ARTWORK kept, shared as the original was (the office, and the customer's own portal when the original was: its own logo, its own
 * order — never the floor or a link from here). A logo already carried to that record (a retried accept) is not copied again; one
 * not uploaded yet, or still checked, stays on the request and is named. Measurement sheets and references stay on the request
 * (body data and the customer's pictures are read there).
 *
 * s2-lines-tabs (session 2 PR 3, the Owner's plan N8; the lead: "a MOVE, never a copy"): that copy is a QUOTE's only. An ORDER takes the
 * files THEMSELVES, all of them — logos, references and measurement sheets — inside the accept's own command (moveRequestFiles): the same
 * file row names the first order line made from its row (the order itself, for the draft's own). Its category, customer, audience and price
 * lock stay, so a measurement sheet stays body data (read with sales.measurements.view, never on the floor). The copies left for an
 * order, after its command: a logo of a row made into SEVERAL order lines, onto the second and the next ones, and a sheet of measures that
 * is about several people, onto each of their lines; each names its source.
 */

export interface CarriedArtwork {
  readonly carried: { readonly sourceFileId: string; readonly fileId: string; readonly name: string; readonly recordType: string; readonly recordId: string }[]
  readonly notCarried: { readonly sourceFileId: string; readonly name: string; readonly reason: Words }[]
}

const SHARED: readonly FileAudience[] = ['OFFICE', 'PARTNER']
const NOT_READY: Words = {
  it: 'si sta ancora caricando o controllando. Resta sulla richiesta: quando c’è, portalo con “Usa su un altro record…”.',
  en: 'This logo is still being uploaded or checked: it stays on the request (carry it with Use on… once it is there).',
}

/** The sheet itself moved to the first line it is about; the others wait for their copy, and say themselves that their measures are missing. */
const SHEET_NOT_READY: Words = {
  it: 'il foglio delle misure si sta ancora caricando o controllando. È solo sulla prima riga: quando c’è, portalo sulle altre con “Usa su un altro record…”.',
  en: 'This sheet of measures is still being uploaded or checked: it is on the first line only (carry it to the others with Use on… once it is there).',
}

interface Made {
  readonly as: AcceptAs
  readonly salesOrderId: string | null
  readonly quoteId: string | null
  readonly lines: readonly AcceptLineMapEntry[]
  /** s2-lines-tabs: the files an ORDER took over (moveRequestFiles); a quote: none. */
  readonly moved?: readonly MovedFile[] | undefined
}

/**
 * s2-lines-tabs (N8): the request's files onto the order made from it, inside the accept's command: each row's onto the first order line
 * made from it, the draft's own onto the order. A row that became no line keeps its files (nothing is lost); so does an upload that never
 * arrived.
 *
 * A SHEET OF MEASURES cuts every garment of the line it lies on, so it goes to a line only when everybody on that line names it: the people of the
 * WHOLE request are asked, whichever row the sheet lies on (or none), and a sheet that names two garments of a rider, or several riders, goes to each of
 * them (`also`: copies after the command). One that nobody names is of the one person of its row, or of the one garment of a row that names
 * nobody. Every other sheet goes to the order itself, and that is said (sheetsOnOrderWords): nobody is cut by a guess.
 */
export async function moveRequestFiles(tools: CommandTools, requestId: string, orderId: string, lineMap: readonly AcceptLineMapEntry[], people: readonly { readonly id: string; readonly lineId: string; readonly measurementFileId: string | null }[]): Promise<MovedFile[]> {
  const toOrder = { recordType: 'SalesOrder' as const, recordId: orderId }
  const rowIds = (await tools.tx.portalOrderRequestLine.findMany({ where: { requestId }, select: { id: true } })).map((row) => row.id)
  const sheets = await tools.tx.storedFile.findMany({ where: { category: 'MEASUREMENTS', OR: [{ recordType: 'PortalOrderRequest', recordId: requestId }, { recordType: 'PortalOrderRequestLine', recordId: { in: rowIds } }] }, select: { id: true, recordType: true, recordId: true, seriesId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  // Every version of a sheet goes with it, so its series stays one.
  const series = new Map<string, (typeof sheets)[number][]>()
  for (const file of sheets) series.set(file.seriesId ?? file.id, [...(series.get(file.seriesId ?? file.id) ?? []), file])
  const lines = lineMap.flatMap((entry) => entry.into)
  const also = new Map<string, readonly string[]>()
  const moves: FileMove[] = []
  for (const versions of series.values()) {
    const [first] = versions as [(typeof sheets)[number]]
    const fileIds = versions.map((file) => file.id)
    const row = first.recordType === 'PortalOrderRequestLine' ? first.recordId! : null
    const made = lineMap.find((entry) => entry.requestLineId === row)?.into ?? []
    const ofRow = people.filter((person) => person.lineId === row)
    const naming = people.filter((person) => person.measurementFileId !== null && fileIds.includes(person.measurementFileId))
    const names = new Set((naming.length > 0 ? naming : ofRow.length === 1 ? ofRow : []).map((person) => person.id))
    const to = (names.size > 0 ? lines.filter((line) => line.people !== undefined && line.people.length > 0 && line.people.every((id) => names.has(id))) : ofRow.length === 0 && made.length === 1 && made[0]!.alone ? made : []).map((line) => line.lineId)
    // A row that became no line keeps what is on it.
    if (to.length === 0 && row !== null && made.length === 0) continue
    for (const recordType of ['PortalOrderRequest', 'PortalOrderRequestLine'] as const) {
      const from = versions.filter((file) => file.recordType === recordType)
      if (from.length > 0) moves.push({ from: { recordType, recordIds: [...new Set(from.map((file) => file.recordId!))] }, fileIds: from.map((file) => file.id), to: to[0] === undefined ? toOrder : { recordType: 'SalesOrderLine', recordId: to[0] }, uploadsStay: true })
    }
    if (to.length > 1) for (const id of fileIds) also.set(id, to.slice(1))
  }
  moves.push({ from: { recordType: 'PortalOrderRequest', recordIds: [requestId] }, to: toOrder, uploadsStay: true })
  for (const entry of lineMap) if (entry.into.length > 0) moves.push({ from: { recordType: 'PortalOrderRequestLine', recordIds: [entry.requestLineId] }, to: { recordType: 'SalesOrderLine', recordId: entry.into[0]!.lineId }, uploadsStay: true })
  return (await moveFilesInCommand(tools, moves)).map((file) => (also.has(file.fileId) ? { ...file, also: also.get(file.fileId)! } : file))
}

/** How many sheets of measures lie on the order and on none of its lines; null: none. */
export function sheetsOnOrder(moved: readonly MovedFile[]): Words | null {
  const count = moved.filter((file) => file.category === 'MEASUREMENTS' && file.to.recordType === 'SalesOrder').length
  return count === 0 ? null : sheetsOnOrderWords(count)
}

/** The logos of the request (its own and its lines'), carried to the order or quote it became (see the module's head). `files`: the store, asked only when a logo is copied. */
export async function carryArtwork(files: () => FilesRuntime, caller: CommandCaller, request: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly number: string | null }, made: Made): Promise<CarriedArtwork> {
  const out: { carried: CarriedArtwork['carried'][number][]; notCarried: CarriedArtwork['notCarried'][number][] } = { carried: [], notCarried: [] }
  const own = made.as === 'ORDER' ? (made.salesOrderId ? { recordType: 'SalesOrder', recordId: made.salesOrderId } : null) : made.quoteId ? { recordType: 'Quote', recordId: made.quoteId } : null
  if (!own) return out
  const lineType = made.as === 'ORDER' ? 'SalesOrderLine' : 'QuoteLine'
  // s2-lines-tabs: an order's logos are there already (the same files); what is left is a row's logo onto its other order lines.
  const there = made.as === 'ORDER' ? (made.moved ?? []).filter((file) => file.category === 'ARTWORK' || file.also !== undefined) : []
  for (const file of there) if (file.category === 'ARTWORK') out.carried.push({ sourceFileId: file.fileId, fileId: file.fileId, name: file.name, recordType: file.to.recordType, recordId: file.to.recordId })
  const movedOf = new Map(there.map((file) => [file.fileId, file]))
  const intoOf = new Map(made.lines.map((entry) => [entry.requestLineId, entry.into]))
  const requestLineIds = made.lines.map((entry) => entry.requestLineId)
  const logos = await caller.withClient((client) =>
    client.storedFile.findMany({
      where:
        made.as === 'ORDER'
          ? { id: { in: there.filter((file) => file.also !== undefined || (intoOf.get(file.from.recordId)?.length ?? 0) > 1).map((file) => file.fileId) } }
          : { category: 'ARTWORK', status: LIVE_FILE_STATUS /* s3-files: a removed logo is not carried */, supersededAt: null, OR: [{ recordType: 'PortalOrderRequest', recordId: request.id }, ...(requestLineIds.length > 0 ? [{ recordType: 'PortalOrderRequestLine', recordId: { in: requestLineIds } }] : [])] },
      select: { id: true, recordType: true, recordId: true, originalName: true, status: true, visibility: true, category: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  )
  if (logos.length === 0) return out
  const targetsOf = (logo: (typeof logos)[number]) =>
    made.as === 'ORDER'
      ? (movedOf.get(logo.id)!.also ?? (intoOf.get(movedOf.get(logo.id)!.from.recordId) ?? []).slice(1).map((line) => line.lineId)).map((recordId) => ({ recordType: lineType, recordId }))
      : logo.recordType === 'PortalOrderRequest'
        ? [own]
        : (intoOf.get(logo.recordId) ?? []).map((line) => ({ recordType: lineType, recordId: line.lineId }))
  /** What was carried before: a logo, and where to. */
  const carriedBefore = async (client: Pick<CommandTools['tx'], 'storedFile'>): Promise<ReadonlySet<string>> => {
    const rows = await client.storedFile.findMany({ where: { sourceFileId: { in: logos.map((logo) => logo.id) }, status: { not: 'DELETED' } }, select: { sourceFileId: true, recordType: true, recordId: true } })
    return new Set(rows.map((row) => `${row.sourceFileId}|${row.recordType}|${row.recordId}`))
  }
  const already = await caller.withClient(carriedBefore)
  const prepared: { readonly logo: (typeof logos)[number]; readonly file: PreparedGeneratedFile & { readonly sourceFileId: string } }[] = []
  for (const logo of logos) {
    if (logo.status !== 'AVAILABLE') {
      out.notCarried.push({ sourceFileId: logo.id, name: logo.originalName, reason: logo.category === 'MEASUREMENTS' ? SHEET_NOT_READY : NOT_READY })
      continue
    }
    const visibility = SHARED.filter((audience) => logo.visibility.includes(audience))
    for (const target of targetsOf(logo)) {
      if (already.has(`${logo.id}|${target.recordType}|${target.recordId}`)) continue
      try {
        const file = await prepareFileCopy(files(), caller, logo.id, { companyId: request.companyId, recordType: target.recordType, recordId: target.recordId, visibility, partyId: visibility.includes('PARTNER') ? request.partyId : null })
        prepared.push({ logo, file })
      } catch (error) {
        // A refusal in words (the bytes missing, the store unavailable): said, the other logos carried on.
        if (!(error instanceof DomainError) && !(error instanceof ApiError)) throw error
        out.notCarried.push({ sourceFileId: logo.id, name: logo.originalName, reason: { it: logo.category === 'MEASUREMENTS' ? 'il foglio delle misure non si è potuto copiare. È solo sulla prima riga: portalo sulle altre con “Usa su un altro record…”.' : 'il file non si è potuto copiare. Resta sulla richiesta.', en: error.message } })
      }
    }
  }
  if (prepared.length === 0) return out
  const { result } = await command(caller, { name: 'portalOrdering.carryArtwork', input: { requestId: request.id, files: prepared.map((entry) => `${entry.logo.id}>${entry.file.recordType}:${entry.file.recordId}`) } }, async (tools) => {
    const carried: CarriedArtwork['carried'][number][] = []
    // The same Confirm pressed again while the first one still copied: one after the other here, and what the first one carried is not carried twice.
    await tools.tx.$queryRaw`SELECT "id" FROM "PortalOrderRequest" WHERE "id" = ${request.id}::uuid FOR UPDATE`
    const there = await carriedBefore(tools.tx)
    for (const entry of prepared) {
      if (there.has(`${entry.logo.id}|${entry.file.recordType}|${entry.file.recordId}`)) continue
      const copy = await recordGeneratedFile(tools, entry.file, { category: entry.logo.category === 'MEASUREMENTS' ? 'MEASUREMENTS' : 'ARTWORK', details: { carriedFrom: 'PortalOrderRequest', requestId: request.id, requestNumber: request.number, sourceFileId: entry.logo.id } })
      carried.push({ sourceFileId: entry.logo.id, fileId: copy.id, name: entry.logo.originalName, recordType: entry.file.recordType, recordId: entry.file.recordId })
    }
    tools.audit({ recordType: 'PortalOrderRequest', recordId: request.id, companyId: request.companyId, after: { artworkCarried: carried.map((entry) => ({ sourceFileId: entry.sourceFileId, fileId: entry.fileId, recordType: entry.recordType, recordId: entry.recordId })) } })
    return carried
  })
  out.carried.push(...result)
  return out
}
