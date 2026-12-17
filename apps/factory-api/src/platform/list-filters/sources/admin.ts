import { FACTORY_PERMISSIONS, IMPORTS_VIEW, INTEGRATIONS_VIEW, SECURITY_EVENTS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { EMAIL_DELIVERY_VIEW } from '@nexus/factory-domain/email-delivery/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { PRIVACY_REQUESTS_VIEW } from '@nexus/factory-domain/privacy/retention/permissions'
import { CONTACT_LANGUAGE_FILTERS, DATA_REQUEST_FILTERS, ERROR_QUEUE_FILTERS, IMPORT_FILTERS, MAIL_LOG_FILTERS, SEARCH_FILTERS, SECURITY_EVENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin'
import { securityEventsDoor } from '../../audit/security-events/read'
import { errorCompanies, errorsDoor, errorsWall } from '../../admin/errors/errors'
import { deliveryCompanies, deliveryDoor, deliveryWall } from '../../email-out/delivery/log'
import { importsDoor, importsWall } from '../../imports/jobs'
import { processImporters } from '../../imports/registry'
import { officeOf } from '../../privacy/access'
import { entryCodes, officeOf as searchDoor } from '../../search/search'
import { contactParties } from '../../templates/language'
import { companyChoices, filterSource, namedCodes, partyChoices, peopleOf, plainChoices, rowChoices, type FilterSource } from '../source'

/** N33 — the choices of the filter bars of the admin pages, each through the list's own door and wall. */
export const ADMIN_FILTERS: readonly FilterSource[] = [
  // The people the events name (a floor worker is never named: their events are the Floor's).
  filterSource(SECURITY_EVENT_FILTERS, securityEventsDoor, SECURITY_EVENTS_VIEW, {
    who: peopleOf(async ({ db }) => (await db.securityEvent.findMany({ where: { surface: { in: ['OFFICE', 'PORTAL', 'API'] } }, distinct: ['actorId'], select: { actorId: true } })).map((row) => row.actorId)),
  }),
  // The mail log: the kinds of records the mails are about (a person is never one of them) and the companies that sent them.
  filterSource(MAIL_LOG_FILTERS, deliveryDoor, EMAIL_DELIVERY_VIEW, {
    recordType: plainChoices(async ({ db, actor }) => (await db.emailOutbound.findMany({ where: { AND: [deliveryWall(actor), { recordType: { not: 'User' } }] }, distinct: ['recordType'], select: { recordType: true } })).map((row) => row.recordType)),
    company: companyChoices(deliveryCompanies),
  }),
  filterSource(ERROR_QUEUE_FILTERS, errorsDoor, INTEGRATIONS_VIEW, {
    operation: plainChoices(async ({ db, actor }) => (await db.integrationErrorItem.findMany({ where: errorsWall(actor), distinct: ['operation'], select: { operation: true } })).map((row) => row.operation)),
    reason: plainChoices(async ({ db, actor }) => (await db.integrationErrorItem.findMany({ where: errorsWall(actor), distinct: ['reasonCode'], select: { reasonCode: true } })).map((row) => row.reasonCode)),
    company: companyChoices(errorCompanies),
  }),
  // Recent imports: what was loaded (the page has the words of the importers it knows), who started it, for which company.
  filterSource(IMPORT_FILTERS, importsDoor, IMPORTS_VIEW, {
    importer: rowChoices(async ({ db, actor }) =>
      (await db.importJob.findMany({ where: importsWall(actor), distinct: ['importerKey'], select: { importerKey: true } })).map(({ importerKey }) => ({ value: importerKey, label: processImporters().get(importerKey)?.importer.label ?? importerKey })),
    ),
    who: peopleOf(async ({ db, actor }) => (await db.importJob.findMany({ where: importsWall(actor), distinct: ['createdById'], select: { createdById: true } })).map((row) => row.createdById)),
    company: companyChoices((actor) => ({ importJobs: { some: importsWall(actor) } })),
  }),
  filterSource(DATA_REQUEST_FILTERS, officeOf, PRIVACY_REQUESTS_VIEW, {}),
  // The partner contacts' languages: the languages they read (their own, else their organisation's) and the organisations, never a contact's name.
  filterSource(CONTACT_LANGUAGE_FILTERS, officeOf, PARTIES_VIEW, {
    reads: namedCodes('language', async ({ db, actor }) => {
      const own = await db.partyContact.findMany({ where: { status: 'ACTIVE', party: contactParties(actor), language: { not: null } }, distinct: ['language'], select: { language: true } })
      const theirs = await db.party.findMany({ where: { AND: [contactParties(actor), { contacts: { some: { status: 'ACTIVE', language: null } } }] }, distinct: ['language'], select: { language: true } })
      return [...new Set([...own, ...theirs].flatMap((row) => (row.language ? [row.language] : [])))]
    }),
    organisation: partyChoices((actor) => ({ AND: [contactParties(actor), { contacts: { some: { status: 'ACTIVE' } } }] })),
  }),
  // All results: any office person may search, so any right opens the choices; each is read through the search's own wall (the entries they may see).
  filterSource(SEARCH_FILTERS, searchDoor, FACTORY_PERMISSIONS.all.map((definition) => definition.name as Permission), {
    type: plainChoices(({ db, actor }) => entryCodes(db, actor, 'recordType')),
    status: plainChoices(({ db, actor }) => entryCodes(db, actor, 'status')),
    company: rowChoices(async ({ db, actor }) => {
      const ids = await entryCodes(db, actor, 'companyId')
      return (await db.company.findMany({ where: { id: { in: ids } }, orderBy: { code: 'asc' }, select: { id: true, code: true, legalName: true } })).map((row) => ({ value: row.id, label: `${row.code} · ${row.legalName}` }))
    }),
  }),
]
