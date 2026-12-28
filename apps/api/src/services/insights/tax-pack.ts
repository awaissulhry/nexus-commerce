/**
 * "For the accountant": one ZIP with everything of the Tax tab for the chosen days, and the mail that brings it.
 *
 * The ZIP holds the tables, all invoices and credit notes that ALREADY have a number (making the ZIP never gives
 * one), and a text that says what is in it and what is missing.
 *
 * SWITCH: NEXUS_ENABLE_ACCOUNTANT_MAIL=1 (off by default), and the general one for all mail
 * (NEXUS_ENABLE_OUTBOUND_EMAILS=true). With either off nothing is handed to the mail service and the page says so. A mail
 * goes out only when a person presses "Send now" on the words they read.
 */
import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { envEnabled } from '../../utils/env-flag.js'
import { auditLogService } from '../audit-log.service.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { sendEmail } from '../email/transport.js'
import { generateCreditNoteXml, generateFatturaPaXml } from '../fattura-pa.service.js'
import { invoiceHtml } from '../fiscal-pdf.service.js'
import { PeriodError } from '../numbers/period.js'
import { takingsWorkbook, taxFile, vatWorkbook } from './tab-files.js'
import { partInName, partOf, taxTab, type Asked } from './tabs.js'

export const ACCOUNTANT_MAIL_SWITCH = 'NEXUS_ENABLE_ACCOUNTANT_MAIL'
export const accountantMailOn = () => envEnabled(ACCOUNTANT_MAIL_SWITCH) && process.env.NEXUS_ENABLE_OUTBOUND_EMAILS === 'true'
/** What most mailboxes take is 25 MB once encoded. */
const MAX_MAIL_BYTES = 18 * 1024 * 1024
/** Each document is made on its own; a year of a large shop would take minutes. */
const MAX_DOCUMENTS = 500

export interface TaxPack { name: string; content: Buffer; files: string[]; missing: string[] }

const safeName = (text: string) => text.replace(/[^A-Za-z0-9._-]+/g, '-')
const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 200)

export async function taxPack(ask: Asked): Promise<TaxPack> {
  const zip = new JSZip()
  const files: string[] = []
  const add = (path: string, content: string | Buffer) => { zip.file(path, content); files.push(path) }
  const tax = await taxTab(ask)
  const days = `${ask.period.firstDay}_${ask.period.lastDay}${partInName(ask.filter)}`
  const missing = tax.fix.map((f) => `${f.title}. ${f.detail}`)

  add(`vat-by-country_${days}.xlsx`, await vatWorkbook(tax))
  for (const [file, name] of [['oss', 'oss'], ['invoices', 'invoices'], ['credit-notes', 'credit-notes'], ['orders', 'all-orders']] as const) add(`${name}_${days}.csv`, (await taxFile(ask, file)).body)
  // Takings are always of the whole business: in a ZIP of one channel they would be taken for its part.
  // Twice the same list: Excel for a person, CSV for a program of the accountant.
  if (!tax.part) for (const takings of [await takingsWorkbook(ask), await taxFile(ask, 'takings')]) add(takings.name, takings.body)
  if (tax.paidBefore.length) add(`paid-back-before_${days}.csv`, (await taxFile(ask, 'paid-before')).body)
  if (tax.fix.some((f) => f.kind === 'WRONG_PAPERS') || tax.newPapers.goodsOnly) { const list = await taxFile(ask, 'wrong-papers'); add(list.name, list.body) }

  const documents = tax.invoices.length + tax.creditNotes.length
  if (documents > MAX_DOCUMENTS) missing.push(`The ${documents} documents are not in this ZIP: it holds at most ${MAX_DOCUMENTS}. Take a shorter period. The lists hold all of them.`)
  else {
    /** Why there is no XML → the invoices: one line for a reason, not one for every private buyer. */
    const withoutXml = new Map<string, string[]>()
    for (const invoice of tax.invoices) {
      const name = `invoices/${safeName(invoice.number)}`
      try { add(`${name}.html`, await invoiceHtml(invoice.orderId)) } catch (error) { missing.push(`Invoice ${invoice.number}: the page to print could not be made. ${words(error)}`) }
      // The XML keeps the file name that the exchange office asks for.
      try { const { filename, xml } = await generateFatturaPaXml(invoice.orderId); add(`invoices/${safeName(filename)}`, xml) } catch (error) { withoutXml.set(words(error), [...(withoutXml.get(words(error)) ?? []), invoice.number]) }
    }
    for (const [why, numbers] of withoutXml) missing.push(`${numbers.length === 1 ? 'Invoice' : 'Invoices'} ${numbers.sort().slice(0, 20).join(', ')}${numbers.length > 20 ? ` and ${numbers.length - 20} more` : ''}: no XML. ${why}`)
    const refundOf = new Map((await prisma.creditNote.findMany({ where: { id: { in: tax.creditNotes.map((n) => n.id) } }, select: { id: true, refundId: true } })).map((n) => [n.id, n.refundId]))
    for (const note of tax.creditNotes) {
      try { const { filename, xml } = await generateCreditNoteXml(refundOf.get(note.id)!); add(`credit-notes/${safeName(filename)}`, xml) } catch (error) { missing.push(`Credit note ${note.number}: no XML. ${words(error)}`) }
    }
  }
  const others = tax.invoices.filter((i) => i.buyer !== 'COMPANY'), twice = others.filter((i) => i.takings).length
  if (others.length) missing.push(`${others.length} of the ${tax.invoices.length} invoices ${others.length === 1 ? 'is' : 'are'} for private buyers, or for buyers that nobody marked.${twice ? ` ${twice} of these sales can stand in the takings too: the list of invoices names ${twice === 1 ? 'it' : 'them'}. Count ${twice === 1 ? 'it' : 'them'} once.` : ''}`)
  if (tax.newPapers.goodsOnly) missing.push(`${tax.newPapers.goodsOnly} papers say the goods at their full price, without shipping and discounts. The list papers-to-check.csv has what the buyers paid.${tax.newPapers.on ? '' : ' New papers say it like this too, until the business turns the new way on.'}`)
  missing.push('The VAT report of Amazon is not in Nexus. Get it in Seller Central: Reports, Tax Document Library.')
  if (tax.paidBefore.length) missing.push(`${tax.paidBefore.length} refunds were paid back before Nexus could prove it. They have no credit note number: see paid-back-before_${days}.csv and decide.`)
  if (tax.part) missing.unshift(`ONLY ${tax.part.toUpperCase()}: these are not the numbers of the whole business. The takings by day are not here.`)
  if (!tax.period.over) missing.unshift('The period is not over: these numbers still change.')
  zip.file('read-me.txt', [
    `Numbers for the accountant, ${ask.period.firstDay} to ${ask.period.lastDay}.${tax.part ? ` ONLY ${tax.part}, not the whole business.` : ''}`, 'Amounts are euro without VAT, when the head of a column says nothing else.', 'The accountant must check them. Nexus sends nothing to the tax office.', '',
    'In this ZIP:', ...files.map((f) => `- ${f}`), '', 'Missing, or to check:', ...missing.map((m) => `- ${m}`), '',
  ].join('\r\n'))
  return { name: `tax_${days}.zip`, content: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), files: [...files, 'read-me.txt'], missing }
}

// ── the mail ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PackMail { sent: boolean; state: 'SENT' | 'OFF' | 'FAILED'; why: string | null; to: string }
const MAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/
const OFF_WORDS = 'Mail to the accountant is switched off here. Download the ZIP and send it yourself.'

export async function sendTaxPack(ask: Asked, input: { to?: unknown; message?: unknown }, who: string | null): Promise<PackMail> {
  const to = typeof input.to === 'string' ? input.to.trim() : ''
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  if (!MAIL.test(to)) throw new PeriodError('Write the e-mail address of the accountant, one address.')
  if (!message) throw new PeriodError('Write a message first.')
  if (message.length > 4_000) throw new PeriodError('The message is too long: at most 4,000 signs.')
  const answer = (state: PackMail['state'], why: string | null): PackMail => ({ sent: state === 'SENT', state, why, to })
  if (!accountantMailOn()) return answer('OFF', OFF_WORDS)
  const identity = await resolveBusinessIdentity()
  if (!identity.ok) return answer('FAILED', 'Settings › Company needs a company name, an address and an e-mail first: the accountant must see who writes.')
  const pack = await taxPack(ask)
  if (pack.content.length > MAX_MAIL_BYTES) return answer('FAILED', 'The ZIP is too big for a mail. Download it and send it another way, or take a shorter period.')
  const { brandName, emailFrom } = identity.identity
  const settings = await prisma.brandSettings.findFirst({ select: { contactEmail: true } })
  const result = await sendEmail({
    to, from: emailFrom, subject: `${brandName}: VAT ${ask.period.firstDay} – ${ask.period.lastDay}${partOf(ask.filter) ? ` (only ${partOf(ask.filter)})` : ''}`, text: message, tag: 'accountant-pack',
    ...(settings?.contactEmail?.trim() ? { replyTo: settings.contactEmail.trim() } : {}),
    // The same words with the same ZIP to the same person: the mail service sends them once.
    idempotencyKey: `accountant-${createHash('sha256').update(JSON.stringify([brandName, to, message, ask.period.firstDay, ask.period.lastDay, partInName(ask.filter), new Date().toISOString().slice(0, 13)])).digest('hex').slice(0, 40)}`,
    attachments: [{ filename: pack.name, content: pack.content, contentType: 'application/zip' }],
  })
  const state = result.dryRun ? 'OFF' : result.ok ? 'SENT' : 'FAILED'
  if (state === 'FAILED') logger.warn('[insights] the mail to the accountant failed', { error: result.error })
  await auditLogService.write({ userId: who, entityType: 'InsightsTaxPack', entityId: `${ask.period.firstDay}_${ask.period.lastDay}`, action: state === 'SENT' ? 'send' : 'send-failed', metadata: { files: pack.files.length, missing: pack.missing.length } })
  return answer(state, state === 'SENT' ? null : state === 'OFF' ? OFF_WORDS : result.noAnswer ? 'The mail service gave no answer. The mail may have arrived: ask before you send it again.' : 'The mail service did not take the mail. Check the address, then send it again.')
}
export const mailState = () => ({ on: accountantMailOn(), why: accountantMailOn() ? null : OFF_WORDS })
