import { createHash } from 'node:crypto'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { saidInOne, saidAlways, inWords, ConflictError, ForbiddenError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { claimMail } from '@nexus/factory-domain/purchasing/claims/mail'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import { CLAIM_LIMITS, CLAIM_REASON_LIST, claimReasonOf, sendProblems, type ClaimKind, type ClaimRemedy } from '@nexus/factory-domain/purchasing/claims/rules'
import { supplierLanguageOf } from '@nexus/factory-domain/purchasing/orders'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { companyLegalOf } from '../../../platform/documents/documents'
import { sendEmail } from '../../../platform/email-out/outbound'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { putGeneratedFile, readStoredFile, recordGeneratedFile, type PreparedGeneratedFile } from '../../../platform/files/files'
import type { FilesRuntime } from '../../../platform/files/service'
import { actorIdOf, senderOf, type Reader } from '../store'
import { detailInCommand } from './claims'
import { followDiscrepancies } from './follow'
import { keepLetterInCommand, prepareLetter, type PreparedLetter } from './letter'
import { plainPhoto } from './plain-photo'
import { CLAIM_RECORD, claimInCommand, factsOf, officeClaim, readLines, type ClaimRow } from './store'
import { openClaimTask } from './tasks'
import type { ClaimDetailView } from './views'
import { recipientRank } from '@nexus/factory-domain/purchasing/suppliers-depth/routing'

/**
 * Sending a claim to the supplier (B-W2a-44; SCM-134; design purchasing.claims "Send to supplier"): a DRAFT, or a claim
 * the supplier REJECTED (again, with more evidence), goes to SENT (sentAt, sentById) with a remedy chosen; the
 * discrepancies it pursues are reported with it (OPEN → SENT). By e-mail on the claim's thread (record SupplierClaim:
 * the supplier's party, so its reply lands on the claim) to the supplier's contacts — the text of factory-domain claims
 * `claimMail` in the supplier's language, never a price — or `mail: null` when the supplier was told another way (the
 * goods travel with the return DDT, a call). E-mail leaves through email out (QUEUED; the worker delivers it; FAKE SES
 * locally and in tests): no real provider here. B-W2b-14 (Z1:08): a mail carries the claim letter (PDF, no price; ./letter:
 * prepared before the command, kept as the claim's current GeneratedDocument CLAIM_LETTER in it) when the company's
 * letterhead is complete; otherwise it goes as text only, as before, and the send-check says why.
 *
 *   GET  /purchasing/claims/:claimId/send-check   purchasing.claims.manage: the contacts with an e-mail (QUALITY, then
 *        ORDERS first, the first suggested), the language, the subject and standard text, and why it cannot go yet
 *   POST /purchasing/claims/:claimId/send         purchasing.claims.manage: {version, remedy?, mail: {contactIds, cc?,
 *        subject?, message?, language?} | null}
 */

export interface MailInput {
  readonly contactIds: readonly string[]
  readonly cc?: readonly string[] | undefined
  readonly subject?: string | null | undefined
  /** The office's own words in place of the standard text. */
  readonly message?: string | null | undefined
  readonly language?: DocumentLanguage | undefined
}

export interface SendInput {
  readonly version: number
  readonly remedy?: ClaimRemedy | undefined
  readonly mail: MailInput | null
  /** The claim's photos the person chose for the supplier; left out: none. */
  readonly photoIds?: readonly string[] | undefined
}

// B-W2b-311 (SCM-004): those who receive claims first, then QUALITY, then ORDERS (W1's order).
const CLAIM_FIRST = (contact: { readonly roles: readonly string[]; readonly receives: readonly string[] }) => recipientRank('CLAIM', contact)

/** The supplier's active contacts with an e-mail: those who receive claims, then QUALITY, then ORDERS first. */
export async function contactsOf(db: Reader, partyId: string) {
  const party = await db.party.findUniqueOrThrow({ where: { id: partyId }, select: { id: true, legalName: true, language: true } })
  const contacts = await db.partyContact.findMany({ where: { partyId, status: 'ACTIVE', email: { not: null } }, select: { id: true, name: true, email: true, roles: true, receives: true, language: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
  return { party, contacts: [...contacts].sort((a, b) => CLAIM_FIRST(a) - CLAIM_FIRST(b)) }
}

/** The mail's language when none is asked: the first chosen contact's, else the party's (unknown contact: the party's). */
async function mailLanguage(db: Reader, partyId: string, contactId: string | undefined): Promise<DocumentLanguage> {
  const party = await db.party.findUniqueOrThrow({ where: { id: partyId }, select: { language: true } })
  const contact = contactId && isUuid(contactId) ? await db.partyContact.findFirst({ where: { id: contactId, partyId }, select: { language: true } }) : null
  return supplierLanguageOf(contact?.language ?? null, party.language)
}

/** The claim's mail in a language: its lines named as the supplier knows them (no price). */
async function mailOf(db: Reader, claim: ClaimRow, language: DocumentLanguage, recipientName: string | null, message: string | null, letterAttached = false) {
  const lines = await readLines(db, claim.id)
  const items = new Map((await db.item.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.itemId))] } }, select: { id: true, code: true, name: true, nameI18n: true } })).map((row) => [row.id, row]))
  const colours = new Map((await db.itemColour.findMany({ where: { id: { in: lines.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])) } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  const lots = new Map((await db.lot.findMany({ where: { id: { in: lines.flatMap((line) => (line.lotId ? [line.lotId] : [])) } }, select: { id: true, code: true, supplierLotRef: true } })).map((row) => [row.id, row]))
  const hides = new Map((await db.hide.findMany({ where: { id: { in: lines.flatMap((line) => (line.hideId ? [line.hideId] : [])) } }, select: { id: true, code: true, supplierCode: true } })).map((row) => [row.id, row]))
  const { code, note } = claimReasonOf(claim)
  const reason = code ? await db.reasonCode.findFirst({ where: { list: CLAIM_REASON_LIST, code }, select: { labelIt: true, labelEn: true } }) : null
  const receipt = claim.goodsReceiptId ? await db.goodsReceipt.findUnique({ where: { id: claim.goodsReceiptId }, select: { number: true, supplierDdtNumber: true } }) : null
  const order = claim.purchaseOrderId ? await db.purchaseOrder.findUnique({ where: { id: claim.purchaseOrderId }, select: { number: true } }) : null
  const named = (names: unknown, fallback: string) => {
    const value = names !== null && typeof names === 'object' ? (names as Record<string, unknown>)[language] : null
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
  }
  return claimMail({
    language,
    number: claim.number,
    kind: claim.kind as ClaimKind,
    remedy: claim.remedy as ClaimRemedy | null,
    reason: { label: reason ? (language === 'it' ? reason.labelIt : reason.labelEn) : null, note: code ? note : claim.reason },
    receiptNumber: receipt?.number ?? null,
    supplierDdtNumber: receipt?.supplierDdtNumber ?? null,
    orderNumber: order?.number ?? null,
    lines: lines.map((line) => {
      const item = items.get(line.itemId)
      const lot = line.lotId ? lots.get(line.lotId) : undefined
      const hide = line.hideId ? hides.get(line.hideId) : undefined
      return {
        seq: line.seq,
        code: item?.code ?? '',
        name: item ? named(item.nameI18n, item.name) : '',
        colour: line.itemColourId ? (colours.get(line.itemColourId) ?? null) : null,
        // The supplier's own references beside ours: its lot and the tannery's hide number.
        lot: lot ? (lot.supplierLotRef ? `${lot.code} / ${lot.supplierLotRef}` : lot.code) : null,
        hide: hide ? (hide.supplierCode ? `${hide.code} / ${hide.supplierCode}` : hide.code) : null,
        quantity: line.quantity.toFixed(4),
        uom: line.uom,
        reason: line.reason,
      }
    }),
    recipientName,
    message,
    letterAttached,
  })
}

/** purchasing.claims.manage: what the send would do now, and why it cannot yet. */
/**
 * B-W2b-14: why the claim letter cannot go with the mail (empty: it goes): the company's letterhead (c.c. art. 2250) and
 * the sender's files.read (a mail carries only a file its sender may read).
 */
async function letterProblemsOf(caller: CommandCaller, context: OfficeContext, claim: ClaimRow): Promise<Issue[]> {
  const problems = legalProblems(await companyLegalOf(caller, claim.companyId))
  if (!can(actorOf(context), FILES_READ, { companyId: claim.companyId })) problems.push({ path: 'letter/filesRead', ...inWords('The claim letter goes with the mail only for a sender who may read files: the mail goes as text.', 'La lettera va con la mail solo se chi la manda può leggere i file: ora parte solo il testo.') })
  return problems
}

export async function sendCheck(caller: CommandCaller, claimId: string) {
  const { context, claim } = await officeClaim(caller, claimId, PURCHASING_CLAIMS_MANAGE)
  // B-W2b-14: the claim letter goes with the mail when it may (else the mail is text only, as before).
  const letterProblems = await letterProblemsOf(caller, context, claim)
  return caller.withClient(async (client) => {
    const { party, contacts } = await contactsOf(client, claim.partyId)
    const suggested = contacts[0] ?? null
    const language = supplierLanguageOf(suggested?.language ?? null, party.language)
    const mail = await mailOf(client, claim, language, suggested?.name ?? null, null, letterProblems.length === 0)
    const lines = await readLines(client, claim.id)
    const problems: Issue[] = [
      ...sendProblems(factsOf(claim, lines)).map((message) => ({ path: 'claim', message })),
      ...(contacts.length === 0 ? [{ path: 'contactIds', ...inWords(`${party.legalName} has no active contact with an e-mail: add one to the supplier first, or send without a mail.`, `${party.legalName} non ha un contatto attivo con una e-mail: prima aggiungine uno al fornitore, o segna inviata senza mail.`) }] : []),
    ]
    return {
      ready: problems.length === 0,
      problems,
      recipients: contacts.map((contact) => ({ contactId: contact.id, name: contact.name, email: contact.email!, roles: contact.roles, language: contact.language, suggested: contact.id === suggested?.id })),
      language,
      subject: mail.subject,
      message: mail.body,
      /** B-W2b-14: does the claim letter (PDF) go with the mail, and if not why (the letterhead). */
      letter: { attached: letterProblems.length === 0, problems: letterProblems },
    }
  })
}

/**
 * The send inside the caller's command (the claim's row is held: its version bump, or it was made in this command):
 * DRAFT | REJECTED → SENT, the discrepancies reported, the mail queued on the claim's thread when asked.
 */
export async function sendInCommand(tools: CommandTools, context: OfficeContext, claimId: string, input: Omit<SendInput, 'version'>, letter: PreparedLetter | null = null, photos: readonly PhotoForSupplier[] = []): Promise<{ outboundId: string | null; recipients: number; letterId: string | null }> {
  const { tx, now } = tools
  const claim = await claimInCommand(tx, claimId)
  const remedy = input.remedy ?? (claim.remedy as ClaimRemedy | null)
  const lines = await readLines(tx, claimId)
  const problems = sendProblems({ ...factsOf(claim, lines), remedy })
  if (problems.length > 0) throw new InvalidStateError(saidInOne(problems))

  // The recipients: active contacts of the supplier with an e-mail.
  let to: string[] = []
  let language: DocumentLanguage = 'it'
  let recipientName: string | null = null
  if (input.mail) {
    const { party, contacts } = await contactsOf(tx, claim.partyId)
    const issues: Issue[] = []
    const chosen = [...new Set(input.mail.contactIds)].flatMap((contactId, index) => {
      const contact = isUuid(contactId) ? contacts.find((entry) => entry.id === contactId) : undefined
      if (!contact) issues.push({ path: `body/mail/contactIds/${index}`, ...inWords(`Not an active contact of ${party.legalName} with an e-mail.`, `Questo non è un contatto attivo di ${party.legalName} con una e-mail.`) })
      return contact ? [contact] : []
    })
    if (input.mail.contactIds.length === 0) issues.push({ path: 'body/mail/contactIds', ...inWords('Choose who gets the claim.', 'Scegli chi riceve la contestazione.') })
    if (chosen.length > CLAIM_LIMITS.recipients) issues.push({ path: 'body/mail/contactIds', ...inWords(`At most ${CLAIM_LIMITS.recipients} recipients.`, `Al massimo ${CLAIM_LIMITS.recipients} destinatari.`) })
    if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
    to = chosen.map((contact) => contact.email!)
    language = input.mail.language ?? supplierLanguageOf(chosen[0]!.language, party.language)
    recipientName = chosen.length === 1 ? chosen[0]!.name : null
  }

  const again = claim.status === 'REJECTED'
  await tx.supplierClaim.update({ where: { id: claimId }, data: { status: 'SENT', sentAt: now, sentById: actorIdOf(tools), remedy }, select: { id: true } })
  const reported = await followDiscrepancies(tools, claim, 'SENT')
  let outboundId: string | null = null
  let letterId: string | null = null
  let messageId: string | null = null
  // The photos the person added for the supplier, shared with that supplier's party: the evidence of what travelled.
  const shown: string[] = []
  for (const photo of photos) shown.push((await recordGeneratedFile(tools, photo, { details: { documentType: 'CLAIM_PHOTO_COPY', number: claim.number, madeFromFileId: photo.madeFromFileId } })).id)
  if (input.mail) {
    // B-W2b-14: the claim letter, kept as the claim's current version, goes with the mail.
    const kept = letter ? await keepLetterInCommand(tools, claimId, letter) : null
    letterId = kept?.id ?? null
    const mail = await mailOf(tx, { ...claim, remedy }, language, recipientName, input.mail.message ?? null, kept !== null)
    const sent = await sendEmail(tools, {
      record: { type: CLAIM_RECORD, id: claimId },
      sender: await senderOf(tx, context),
      to,
      cc: [...(input.mail.cc ?? [])],
      subject: input.mail.subject?.trim() ? input.mail.subject.trim() : mail.subject,
      body: mail.body,
      ...(kept || shown.length > 0 ? { attachments: [...(kept ? [kept.fileId] : []), ...shown] } : {}),
      locale: language,
    })
    outboundId = sent.outbound.id
    messageId = sent.messageId
  }
  // The request to answer it, in the supplier's portal (./tasks).
  const sender = await tx.user.findUnique({ where: { id: context.actorId }, select: { id: true, displayName: true } })
  await openClaimTask(tools, claim, { messageId, askedBy: sender ? { id: sender.id, name: sender.displayName } : null })
  const recipients = to.length + (input.mail?.cc?.length ?? 0)
  tools.audit({
    action: 'purchasing.claims.send',
    recordType: CLAIM_RECORD,
    recordId: claimId,
    companyId: claim.companyId,
    siteId: claim.siteId,
    before: { status: claim.status, remedy: claim.remedy },
    after: { status: 'SENT', remedy, again, outboundId, recipients, language: input.mail ? language : null, discrepanciesReported: reported, letterId, photos: shown.length },
  })
  tools.emit({ type: 'supplier_claim.sent', subject: claimId, companyId: claim.companyId, siteId: claim.siteId, payload: { supplierClaimId: claimId, number: claim.number, status: 'SENT', again, outboundId, recipients } })
  return { outboundId, recipients, letterId }
}

/** At most so many photos, and so many bytes of them, travel with the mail beside the letter (a mail carries 10 MB). */
const PHOTOS_AT_MOST = 5
const PHOTO_BYTES = 8 * 1024 * 1024

/** Why a photo a person ticked cannot go, in the path of its refusal (`body/photoIds/<which>/<why>`). */
const PHOTO_REFUSALS = {
  NOT_HERE: saidAlways('This photo is not on the claim any more, or it is still being checked.', 'Questa foto non è più nella contestazione, o si sta ancora controllando.'),
  OTHER_CUSTOMER: saidAlways('This photo came from the record of a customer: it does not go to a supplier.', 'Questa foto viene dalla scheda di un cliente: non va a un fornitore.'),
  SHOWS_PRICES: saidAlways('This photo shows prices: it does not go to a supplier.', 'Questa foto mostra dei prezzi: non va a un fornitore.'),
  NOT_OPEN: saidAlways('This photo does not open.', 'Questa foto non si apre.'),
  TOO_BIG: saidAlways('With this one the photos are too big together.', 'Con questa le foto insieme sono troppo pesanti.'),
} as const
type PhotoRefusal = keyof typeof PHOTO_REFUSALS

/** A photo made for the supplier, and the photo of ours it was made from (for our own record of what travelled). */
type PhotoForSupplier = PreparedGeneratedFile & { readonly madeFromFileId: string }

/**
 * The claim's own photos for the supplier: the picture alone, a file of its own named "photo-1.jpg" and so on, shared with its party. What
 * our file was called and what the camera wrote into it (where, when) stays here, and so do the claim's photos. It is no copy (a copy has
 * its source's bytes and keeps that link), so the wall a copy carries is asked here first: a photo that came from another customer's record
 * is not sent. Nor is one that shows prices. Too many, too big or not to be opened: the first that fit go, the others stay on the claim.
 * `chosen`: a person ticked exactly these, so one that cannot go is said (400), never left out in silence.
 */
async function photosToSend(files: FilesRuntime, caller: CommandCaller, claim: ClaimRow, chosen: readonly string[] | null = null): Promise<PhotoForSupplier[]> {
  const refuse = (id: string, why: PhotoRefusal) => new ValidationError(PHOTO_REFUSALS[why], [{ path: `body/photoIds/${chosen!.indexOf(id)}/${why}`, message: PHOTO_REFUSALS[why] }])
  if (chosen && chosen.length > PHOTOS_AT_MOST) throw new ValidationError(`At most ${PHOTOS_AT_MOST} photos go to the supplier.`, [{ path: 'body/photoIds', ...inWords(`At most ${PHOTOS_AT_MOST} photos go to the supplier.`, `Al fornitore vanno al massimo ${PHOTOS_AT_MOST} foto.`) }])
  const { rows, walled } = await caller.withClient(async (client) => {
    const found = await client.storedFile.findMany({
      where: { recordType: CLAIM_RECORD, recordId: claim.id, kind: 'PHOTO', category: 'CLAIM_PHOTO', status: 'AVAILABLE', ...(chosen ? { id: { in: chosen.filter(isUuid) } } : { priced: false }) },
      select: { id: true, priced: true, sizeBytes: true, sha256: true, storeAccountId: true, storageKey: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    return { rows: found, walled: await contentWalledFor(client, claim.partyId, found.map((row) => row.id)) }
  })
  for (const id of chosen ?? []) {
    const row = rows.find((entry) => entry.id === id)
    if (!row) throw refuse(id, 'NOT_HERE')
    if (walled.has(id)) throw refuse(id, 'OTHER_CUSTOMER')
    if (row.priced) throw refuse(id, 'SHOWS_PRICES')
  }
  const photos: PhotoForSupplier[] = []
  let bytes = 0
  for (const row of rows) {
    if (walled.has(row.id) || photos.length >= PHOTOS_AT_MOST) continue
    const ours = await readStoredFile(files, caller, row, row.sizeBytes)
    if (createHash('sha256').update(ours).digest('hex') !== row.sha256) throw new ConflictError('A photo in the file store is not the one that was added; nothing was sent.', 'Una foto non è più quella che era stata aggiunta: non è partito niente. Toglila e aggiungila di nuovo.')
    const body = await plainPhoto(ours)
    if (chosen && !body) throw refuse(row.id, 'NOT_OPEN')
    if (chosen && bytes + body!.length > PHOTO_BYTES) throw refuse(row.id, 'TOO_BIG')
    if (!body || bytes + body.length > PHOTO_BYTES) continue
    bytes += body.length
    const made = await putGeneratedFile(files, caller, { companyId: claim.companyId, recordType: CLAIM_RECORD, recordId: claim.id, kind: 'ATTACHMENT', originalName: `photo-${photos.length + 1}.jpg`, contentType: 'image/jpeg', body, visibility: ['OFFICE', 'PARTNER'], partyId: claim.partyId })
    photos.push({ ...made, madeFromFileId: row.id })
  }
  return photos
}

/**
 * purchasing.claims.manage: the claim to the supplier (see the file's comment). A repeated Idempotency-Key sends no second
 * mail. The letter is prepared first (outside the command: the file store), for the remedy the send chooses.
 */
export async function sendClaim(files: FilesRuntime, caller: CommandCaller, claimId: string, input: SendInput, idempotencyKey?: string, options: { readonly withPhotos?: boolean } = {}): Promise<{ claim: ClaimDetailView; emailId: string | null; letterId: string | null }> {
  const { context, claim } = await officeClaim(caller, claimId, PURCHASING_CLAIMS_MANAGE)
  // The letter in the mail's language: the one asked, else the first chosen contact's (as sendInCommand decides it).
  const language = input.mail ? (input.mail.language ?? (await caller.withClient((client) => mailLanguage(client, claim.partyId, input.mail!.contactIds[0])))) : undefined
  const prepared = input.mail && (await letterProblemsOf(caller, context, claim)).length === 0 ? (await prepareLetter(files, caller, claim, { language, remedy: input.remedy ?? (claim.remedy as ClaimRemedy | null) })).letter : null
  if (input.photoIds?.length && !can(actorOf(context), FILES_READ, { companyId: claim.companyId })) throw new ForbiddenError('Sending photos needs the right to read files over the company.', 'Per mandare le foto ti serve il diritto di leggere i file di questa società.')
  // They go with the mail, and stand on the claim in the supplier's portal: also when the supplier was told another way.
  const photos = options.withPhotos ? await photosToSend(files, caller, claim) : input.photoIds?.length ? await photosToSend(files, caller, claim, [...new Set(input.photoIds)]) : []
  const { result } = await command(
    caller,
    { name: 'purchasing.claims.send', idempotencyKey, input: { claimId, ...input }, record: { type: 'SupplierClaim', id: claimId, expectedVersion: input.version } },
    async (tools) => {
      const sent = await sendInCommand(tools, context, claimId, input, prepared, photos)
      return { claim: await detailInCommand(tools, claimId), emailId: sent.outboundId, letterId: sent.letterId }
    },
  )
  return result
}
