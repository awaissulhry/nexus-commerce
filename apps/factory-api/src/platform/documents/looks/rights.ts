import { DOCUMENTS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { can, reachesEveryParty, type Actor } from '@nexus/factory-domain/core/permissions'
import type { LookScope } from '@nexus/factory-domain/documents/look/contracts'
import { INVOICES_MANAGE } from '@nexus/factory-domain/invoicing/permissions'
import { DOCUMENT_TEMPLATES_MANAGE } from '@nexus/factory-domain/templates/permissions'

/** Who may see and change a look (./looks.ts, ./pictures.ts): the brand wall of how the papers look. */

/** One of everybody's: documents.view over the company; one of a customer: over that customer too. */
export const mayRead = (actor: Actor, companyId: string, partyId: string | null): boolean => can(actor, DOCUMENTS_VIEW, { companyId, ...(partyId ? { partyId } : {}) })

/** For one customer: over that customer; for everybody: over every customer of the company (it dresses all their papers). */
export const mayManage = (actor: Actor, companyId: string, partyId: string | null = null): boolean =>
  partyId ? can(actor, DOCUMENT_TEMPLATES_MANAGE, { companyId, partyId }) : reachesEveryParty(actor, DOCUMENT_TEMPLATES_MANAGE, { companyId })

/** Who may change this version: who keeps the looks, or for one invoice who may write its draft. */
export const mayChange = (actor: Actor, look: { readonly companyId: string; readonly partyId: string | null; readonly scope: LookScope }): boolean =>
  mayManage(actor, look.companyId, look.partyId) || (look.scope === 'PAPER' && look.partyId !== null && can(actor, INVOICES_MANAGE, { companyId: look.companyId, partyId: look.partyId }))

export const lookRefused = (code: 'NOT_A_DRAFT' | 'NOT_IN_USE' | 'NOT_THE_NEWEST', message: string): DomainError => new DomainError('conflict', message, [{ path: `refusal/${code}`, message }])
