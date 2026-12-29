/**
 * Settings › Company — everything about the firm in one form, over the two tables that hold it.
 *
 * `AccountSettings` holds the business as Nexus and Amazon know it (name, address in parts, main market); `BrandSettings` holds what
 * stands on documents (name, address lines, tax, logo, purchase orders). Until 2026-12-24 a person typed the name and the address
 * twice, on two pages, and the two could differ. Here each thing is one field: the name goes to both, and the lines on documents
 * are written from the parts.
 *
 *   readCompany   what the form shows, with a mark of the version it read
 *   saveCompany   only the fields that were sent; refused by field when one is wrong, or when somebody else saved in between
 *
 * An address on documents that is not the one in parts is said (`documentAddress`), and stays as it is until somebody saves the
 * address here.
 */
import { BORN_ZONE, BUSINESS_COUNTRIES, businessClock, isZone, type BusinessClock } from '@nexus/shared/business-profile'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { writeSettingsAudit } from '../../utils/settings-audit.js'
import { euroCentsOf, yesCheck } from '../buying/approval-limit.js'
import { forgetPlace } from '../numbers/period.js'
import { brandSnapshot, checkBrandUpdate, ensureBrandSettings, sanitizeBrandUpdate, type BrandSettingsInput } from './brand-settings.service.js'

export type ApprovalMode = 'never' | 'over' | 'always'
export interface CompanyValues {
  name: string; street: string; street2: string; postcode: string; city: string; province: string; country: string
  email: string; phone: string; website: string
  vat: string; taxCode: string; sdi: string; pec: string; vatScheme: string; oldTaxNumber: string
  signature: string; orderText: string; sender: string
  approval: ApprovalMode; approvalCents: number | null; approver: string
  market: string
  /** How the shop calls "pay on delivery", with commas (services/orders/unpaid.ts knows the usual names). */
  payOnDelivery: string
  /** The time zone that a person chose; '' = the time of the country, which then goes with the country. */
  timeZone: string
}
export type CompanyField = keyof CompanyValues
export interface CompanyView {
  values: CompanyValues
  /** Send it back with the save: a save over somebody else's newer one is refused. */
  version: string
  logoUrl: string | null
  /** The address that stands on documents, when it is not the one of the form. */
  documentAddress: string[] | null
  /** The name that stands on documents, when it is not the one of the form. */
  documentName: string | null
  /** The clock that counts now, and since when: null = nobody chose one. */
  clock: Pick<BusinessClock, 'timeZone' | 'how'> & { since: string | null }
  /** Kept, but nothing reads it. */
  unused: { currency: string }
  people: Array<{ name: string; email: string }>
  /** What the last purchase orders cost in euro cents, newest first; null for one without a rate. Null = this person may not see money. */
  lastOrders: Array<number | null> | null
}

const LAST_ORDERS = 5
const countryName = (code: string) => { try { return new Intl.DisplayNames(['it'], { type: 'region' }).of(code) ?? code } catch { return code } }
/** The address as documents print it: street, postcode city (province), country. */
export function addressLinesOf(v: Pick<CompanyValues, 'street' | 'street2' | 'postcode' | 'city' | 'province' | 'country'>): string[] {
  const place = [v.postcode, v.city, v.province ? `(${v.province})` : ''].filter(Boolean).join(' ')
  if (!v.street && !place) return []
  return [v.street, v.street2, place, countryName(v.country)].map((l) => l.trim()).filter(Boolean)
}
/** The same address, whatever the commas, brackets and capitals say. */
const plain = (lines: readonly string[]) => lines.join(' ').toLowerCase().replace(/\bitaly\b/g, 'italia').replace(/[^a-z0-9àèéìòù]+/g, ' ').trim()

type Account = NonNullable<Awaited<ReturnType<typeof prisma.accountSettings.findFirst>>>
type Brand = Awaited<ReturnType<typeof ensureBrandSettings>>
const versionOf = (account: Account | null, brand: Brand) => `${account?.updatedAt.getTime() ?? 0}.${brand.updatedAt.getTime()}`

/** The time of a country, whatever stands in the row. */
const timeOf = (country: string) => businessClock({ timezone: '', country }).timeZone
const clockOf = (account: Account | null) => businessClock(account && { ...account, since: account.timezoneSince })
/** The name that the first business was born with (migration 20260908a): it says nothing, so the box is empty until a person types one. */
const BORN_NAME = 'Existing business'
const nameOf = (account: Account | null) => (account?.businessName?.trim() === BORN_NAME ? '' : account?.businessName ?? '')
/** A row that nobody ever filled in holds "US", as it was born. The whole app takes it for an Italian business, so the form says Italy too. */
const countryOf = (account: Account | null) => (!account || clockOf(account).how === 'HOME' ? 'IT' : account.country)

/** The province stood only in the lines of the documents ("36100 Vicenza VI"): the form has a box of its own for it. */
function provinceOnDocuments(account: Account | null, brand: Brand): string {
  if (!account?.postalCode || !account.city) return ''
  for (const line of brand.addressLines) {
    const m = /^(\S+)\s+(.+?)[\s,]+\(?([A-Z]{2})\)?$/.exec(line.trim())
    if (m && m[1] === account.postalCode && m[2].toLowerCase() === account.city.toLowerCase()) return m[3]
  }
  return ''
}

function valuesOf(account: Account | null, brand: Brand): CompanyValues {
  const s = (v: string | null | undefined) => v ?? ''
  return {
    name: nameOf(account) || s(brand.companyName), street: s(account?.addressLine1), street2: s(account?.addressLine2), postcode: s(account?.postalCode), city: s(account?.city), province: s(account?.state) || provinceOnDocuments(account, brand), country: countryOf(account),
    email: s(brand.contactEmail), phone: s(brand.contactPhone), website: s(brand.websiteUrl),
    vat: s(brand.piva), taxCode: s(brand.codiceFiscale), sdi: s(brand.sdiCode), pec: s(brand.pecEmail), vatScheme: s(brand.vatScheme), oldTaxNumber: s(brand.taxId),
    signature: s(brand.signatureBlockText), orderText: s(brand.defaultPoNotes), sender: s(brand.factoryEmailFrom),
    approval: brand.requireApprovalForPo ? 'always' : brand.poApprovalThresholdCents === null ? 'never' : 'over', approvalCents: brand.poApprovalThresholdCents, approver: s(brand.poApprovalApproverEmail),
    market: s(account?.primaryMarketplace), payOnDelivery: (account?.payOnDeliveryNames ?? []).join(', '), timeZone: account && clockOf(account).how === 'CHOSEN' && account.timezone !== timeOf(account.country) ? account.timezone : '',
  }
}

export async function readCompany(seesMoney: boolean): Promise<CompanyView> {
  const [account, brand, members, orders] = await Promise.all([
    prisma.accountSettings.findFirst(), ensureBrandSettings(),
    prisma.workspaceMembership.findMany({ where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } }, select: { user: { select: { displayName: true, email: true } } }, orderBy: { createdAt: 'asc' } }),
    seesMoney ? prisma.purchaseOrder.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: LAST_ORDERS, select: { totalCents: true, currencyCode: true } }) : null,
  ])
  const values = valuesOf(account, brand)
  const own = addressLinesOf(values)
  return {
    values, version: versionOf(account, brand), logoUrl: brand.logoUrl,
    documentAddress: brand.addressLines.length > 0 && plain(brand.addressLines) !== plain(own) ? brand.addressLines : null,
    documentName: brand.companyName && brand.companyName.trim() !== values.name ? brand.companyName : null,
    clock: { timeZone: clockOf(account).timeZone, how: clockOf(account).how, since: account?.timezoneSince?.toISOString() ?? null },
    unused: { currency: account?.currency ?? '' },
    people: members.map(({ user }) => ({ name: user.displayName.trim() || user.email, email: user.email.toLowerCase() })),
    lastOrders: orders ? await Promise.all(orders.map((o) => euroCentsOf(prisma, o.totalCents, o.currencyCode))) : null,
  }
}
/** How many of these orders would ask first. An order without a rate asks: nobody can say that it is below the limit. */
export const asksFirst = (orders: ReadonlyArray<number | null>, mode: ApprovalMode, cents: number | null): number =>
  orders.filter((c) => yesCheck({ always: mode === 'always', limitCents: mode === 'over' ? cents : null }, c ?? 0, c === null ? null : 1).needsYes).length

const ACCOUNT_FIELD: Partial<Record<CompanyField, string>> = { name: 'businessName', street: 'addressLine1', street2: 'addressLine2', postcode: 'postalCode', city: 'city', province: 'state', country: 'country', market: 'primaryMarketplace' }
const BRAND_FIELD: Partial<Record<CompanyField, keyof BrandSettingsInput>> = {
  name: 'companyName', email: 'contactEmail', phone: 'contactPhone', website: 'websiteUrl', vat: 'piva', taxCode: 'codiceFiscale', sdi: 'sdiCode', pec: 'pecEmail', vatScheme: 'vatScheme', oldTaxNumber: 'taxId',
  signature: 'signatureBlockText', orderText: 'defaultPoNotes', sender: 'factoryEmailFrom', approver: 'poApprovalApproverEmail',
}
const ADDRESS: readonly CompanyField[] = ['street', 'street2', 'postcode', 'city', 'province', 'country']
const FIELDS = new Set<string>([...Object.keys(ACCOUNT_FIELD), ...Object.keys(BRAND_FIELD), 'approval', 'approvalCents', 'timeZone', 'payOnDelivery'])
const FASTER = { ok: false as const, status: 409 as const, error: 'Somebody else changed the company in between. Reload the page, then change it again.' }
/** "Contrassegno, Nachnahme" as a list: each name once, whatever its capitals. */
const namesOf = (text: string): string[] => text.split(/[,;\n]/).map((n) => n.trim()).filter((n, i, all) => n && all.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i)
/** What a row holds that was never there: the first save can go back to it. */
const BORN = { businessName: '', addressLine1: '', addressLine2: '', city: '', state: '', postalCode: '', country: 'US', timezone: BORN_ZONE, timezoneSince: null, primaryMarketplace: null, payOnDeliveryNames: [] as string[] }
export type SaveCompany = { ok: true; view: CompanyView } | { ok: false; status: 400 | 409; error: string; fields?: Partial<Record<CompanyField, string>> }

export async function saveCompany(input: Record<string, unknown>, version: string, seesMoney: boolean): Promise<SaveCompany> {
  const [account, brand] = await Promise.all([prisma.accountSettings.findFirst(), ensureBrandSettings()])
  if (version !== versionOf(account, brand)) return FASTER
  const now = valuesOf(account, brand)
  const next: CompanyValues = { ...now }
  const changed = new Set<CompanyField>()
  for (const [key, raw] of Object.entries(input)) {
    if (!FIELDS.has(key)) continue
    const field = key as CompanyField
    const value = field === 'approvalCents' ? (raw === null || raw === '' ? null : Math.round(Number(raw))) : field === 'payOnDelivery' ? namesOf(String(raw ?? '')).join(', ') : String(raw ?? '').trim()
    if (now[field] === value) continue
    ;(next as unknown as Record<string, unknown>)[field] = value
    changed.add(field)
  }
  const fields: Partial<Record<CompanyField, string>> = {}
  if (changed.has('name') && (next.name.length < 2 || next.name.length > 80)) fields.name = 'A name has 2 to 80 letters.'
  for (const f of ADDRESS) if (changed.has(f) && next[f] !== null && String(next[f]).length > 200) fields[f] = 'At most 200 letters.'
  if (!BUSINESS_COUNTRIES.includes(next.country)) fields.country = 'Choose a country.'
  if (next.market && !BUSINESS_COUNTRIES.includes(next.market)) fields.market = 'Choose a market.'
  if (changed.has('payOnDelivery') && (namesOf(next.payOnDelivery).length > 10 || namesOf(next.payOnDelivery).some((n) => n.length > 60))) fields.payOnDelivery = 'At most 10 names, each at most 60 letters.'
  if (next.timeZone && !isZone(next.timeZone)) fields.timeZone = 'Choose a time zone.'
  if (next.timeZone === timeOf(next.country)) next.timeZone = ''
  if (!['never', 'over', 'always'].includes(next.approval)) fields.approval = 'Choose one of the three.'
  if (next.approval === 'over' && (next.approvalCents === null || !Number.isFinite(next.approvalCents) || next.approvalCents <= 0)) fields.approvalCents = 'Type an amount over 0.'
  if (next.approval !== 'never' && (changed.has('approval') || changed.has('approver')) && !next.approver) fields.approver = 'Choose who says yes.'

  const brandInput: Record<string, unknown> = {}
  for (const [field, column] of Object.entries(BRAND_FIELD)) if (changed.has(field as CompanyField)) brandInput[column] = next[field as CompanyField]
  if (ADDRESS.some((f) => changed.has(f))) brandInput.addressLines = addressLinesOf(next)
  // What the form shows stands on documents and mails after a save, also when nobody touched it. A new business is born with its name
  // in Nexus alone: a person who filled in everything else saw the name there, and every paper and mail still said that it is missing.
  if (changed.size > 0 && next.name && !brand.companyName?.trim()) brandInput.companyName = next.name
  if (changed.size > 0 && brand.addressLines.length === 0 && addressLinesOf(next).length > 0) brandInput.addressLines = addressLinesOf(next)
  if (changed.has('approval') || changed.has('approvalCents')) { brandInput.requireApprovalForPo = next.approval === 'always'; brandInput.poApprovalThresholdCents = next.approval === 'over' ? next.approvalCents : null }
  const update = sanitizeBrandUpdate(brandInput as BrandSettingsInput)
  const wrong = checkBrandUpdate(update, brand)
  const FORM: Record<string, CompanyField> = { piva: 'vat', codiceFiscale: 'taxCode', sdiCode: 'sdi', pecEmail: 'pec', vatScheme: 'vatScheme', routing: 'sdi' }
  for (const [column, words] of Object.entries(wrong)) fields[FORM[column] ?? 'name'] ??= words
  if (Object.keys(fields).length > 0) return { ok: false, status: 400, error: 'Look at the marked fields.', fields }

  const accountData: Record<string, unknown> = {}
  for (const [field, column] of Object.entries(ACCOUNT_FIELD)) if (changed.has(field as CompanyField)) accountData[column] = field === 'market' ? next.market || null : next[field as CompanyField]
  if (changed.has('payOnDelivery')) accountData.payOnDeliveryNames = namesOf(next.payOnDelivery)
  // The country that the form shows is the country that is saved, also when nobody touched it: a new row is born with "US".
  if (Object.keys(accountData).length > 0 && next.country !== account?.country) accountData.country = next.country
  // The time zone goes with it. New York is also what a row is born with, so a person who says "United States" says New York.
  if (changed.has('timeZone') || 'country' in accountData) {
    accountData.timezone = next.timeZone || timeOf(next.country)
    if (!next.timeZone && next.country !== 'US') accountData.timezoneSince = null
    else if (changed.has('timeZone') || !account?.timezoneSince) accountData.timezoneSince = new Date()
  }
  const saved = await prisma.$transaction(async (tx) => {
    // Two people at once: the second one waits here, finds the newer version, and hears it.
    await tx.$queryRaw`SELECT id FROM "BrandSettings" WHERE id = ${brand.id} FOR UPDATE`
    if (version !== versionOf(await tx.accountSettings.findFirst(), await tx.brandSettings.findUniqueOrThrow({ where: { id: brand.id } }))) return false
    if (Object.keys(accountData).length > 0) {
      if (account) await tx.accountSettings.update({ where: { id: account.id }, data: accountData })
      else await tx.accountSettings.create({ data: accountData })
    }
    if (Object.keys(update).length > 0) await tx.brandSettings.update({ where: { id: brand.id }, data: update })
    return true
  })
  if (!saved) return FASTER
  forgetPlace()
  const pick = (row: object, keys: string[]) => Object.fromEntries(keys.map((k) => [k, (row as Record<string, unknown>)[k] ?? null]))
  // One save is one line in the history, over both tables, so one Undo takes all of it back (`settings-revert.service.ts`).
  const keys = [...Object.keys(accountData), ...Object.keys(update)], was = { ...BORN, ...account, ...brandSnapshot(brand) }
  if (keys.length > 0) await writeSettingsAudit({ key: 'company', action: 'update', before: pick(was, keys), after: pick({ ...was, ...accountData, ...update }, keys) })
  return { ok: true, view: await readCompany(seesMoney) }
}
