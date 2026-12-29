/**
 * Messages › mail — the names one incoming mail has in the inbound ledger, and its switch. The ledger row keeps ids only:
 * { emailId, sourceId, receivedAt, door? }. Sender, subject and words stay at the mail provider until the handler reads them.
 */
export const MAIL_EVENT = { channel: 'MAIL', type: 'email.received' } as const
export const INBOUND_MAIL_SWITCH = 'NEXUS_ENABLE_INBOUND_MAIL'
export interface MailEventPayload {
  emailId: string; sourceId: string; receivedAt: string
  /** It came in by the door of this business, proven with its own secret: then only its own key may read it, never the one of the server. */
  door?: 'BUSINESS'
}
