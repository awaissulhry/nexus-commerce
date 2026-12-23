import type { ContactStep, ContactUntil } from '@nexus/factory-domain/threads/designer/contact'
import { newIdempotencyKey, type ApiClient } from '../api/client'
import { contactsSchema, onePassSchema, openContactsSchema, passesSchema, setContactSchema, stopContactsSchema, undoneSchema, type ContactsRead, type Pass, type PassesRead } from './schemas'

/**
 * The designer's wall over the wire (apps/factory-api platform/threads/designer): the contact of a factory designer with a customer, and what goes
 * between them through the office. One port, so a design case can hand another.
 */

export interface OrderRef {
  readonly type: 'SalesOrder' | 'PortalOrderRequest'
  readonly id: string
}

export interface ContactPick {
  readonly userId: string
  readonly partyId: string
  /** Null: all orders of the customer. */
  readonly order: OrderRef | null
  readonly step: ContactStep
  readonly until: ContactUntil
  readonly untilDay: string | null
  /** The contact this pick moves: the one for all orders, or this order's (else both would stand). */
  readonly replaces?: 'ALL' | OrderRef
}

const enc = encodeURIComponent
const passes = (order: OrderRef) => `/threads/${enc(order.type)}/${enc(order.id)}/designer-passes`

export function designerContactApiOf(client: ApiClient) {
  return {
    here: (at: { readonly partyId: string } | OrderRef, signal?: AbortSignal): Promise<ContactsRead> =>
      client.get('/designer-contacts', { query: 'partyId' in at ? { partyId: at.partyId } : { recordType: at.type, recordId: at.id }, schema: contactsSchema, ...(signal ? { signal } : {}) }),
    open: (signal?: AbortSignal) => client.get('/designer-contacts/open', { schema: openContactsSchema, ...(signal ? { signal } : {}) }),
    set: (pick: ContactPick) =>
      client.request('PUT', '/designer-contacts', {
        body: { userId: pick.userId, partyId: pick.partyId, ...(pick.order ? { recordType: pick.order.type, recordId: pick.order.id } : {}), step: pick.step, until: pick.until, untilDay: pick.untilDay, ...(pick.replaces ? { replaces: pick.replaces === 'ALL' ? pick.replaces : { recordType: pick.replaces.type, recordId: pick.replaces.id } } : {}) },
        schema: setContactSchema,
        idempotencyKey: newIdempotencyKey(),
      }),
    stopAll: (only: { readonly partyId?: string } = {}) => client.post('/designer-contacts/stop', { body: only, schema: stopContactsSchema, idempotencyKey: newIdempotencyKey() }),
    undo: (actId: string, key: string) => client.post(`/designer-contacts/acts/${enc(actId)}/undo`, { schema: undoneSchema, idempotencyKey: key }),
    passes: (order: OrderRef, signal?: AbortSignal): Promise<PassesRead> => client.get(passes(order), { schema: passesSchema, ...(signal ? { signal } : {}) }),
    handOver: (order: OrderRef, body: { readonly kind: 'MESSAGE' | 'ASK'; readonly body: string; readonly attachments?: readonly string[] }, key: string) => client.post(passes(order), { body, schema: onePassSchema, idempotencyKey: key }),
    show: (order: OrderRef, body: { readonly userId: string; readonly messageId?: string; readonly approvalRequestId?: string }) => client.post(`${passes(order)}/show`, { body, schema: onePassSchema, idempotencyKey: newIdempotencyKey() }),
    send: (pass: Pick<Pass, 'id' | 'version'>, more: { readonly body?: string; readonly namesNoOtherCustomer?: boolean; readonly sameFileOk?: boolean; readonly pricesInWordsOk?: boolean } = {}) =>
      client.post(`/designer-passes/${enc(pass.id)}/send`, { body: { version: pass.version, ...more }, schema: onePassSchema }),
    decline: (pass: Pick<Pass, 'id' | 'version'>) => client.post(`/designer-passes/${enc(pass.id)}/decline`, { body: { version: pass.version }, schema: onePassSchema, idempotencyKey: newIdempotencyKey() }),
    takeBack: (pass: Pick<Pass, 'id' | 'version'>, key?: string) => client.post(`/designer-passes/${enc(pass.id)}/take-back`, { body: { version: pass.version }, schema: onePassSchema, idempotencyKey: key ?? newIdempotencyKey() }),
    undoPass: (pass: Pick<Pass, 'id' | 'version'>, key: string) => client.post(`/designer-passes/${enc(pass.id)}/undo`, { body: { version: pass.version }, schema: onePassSchema, idempotencyKey: key }),
  }
}

export type DesignerContactApi = ReturnType<typeof designerContactApiOf>
