/**
 * Which mails keep coming whatever a person switches off, by the topics the API locks on for them (factory-domain portal/notifications/topics.ts):
 *
 *   ALL    a customer: orders, deliveries and invoices
 *   OURS   a supplier or a workshop: our orders to them
 *   NONE   an accountant: only the mails to sign in
 */
export type MailsThatStay = 'ALL' | 'OURS' | 'NONE'
export const mailsThatStay = (locked: readonly string[]): MailsThatStay => (locked.length === 0 ? 'NONE' : locked.some((topic) => topic !== 'ORDERS') ? 'ALL' : 'OURS')
export const lockedTopics = (topics: readonly { readonly topic: string; readonly locked: boolean }[]): string[] => topics.filter((topic) => topic.locked).map((topic) => topic.topic)
