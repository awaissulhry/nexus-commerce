/**
 * A note of the system that names a person tells them something to do. Its notice, and the row on their Today, say who and what in their own language
 * (the sentence of this key, `supplier` by its name): never only "the system mentioned you". The note itself stands on the record's conversation in
 * the company's language, with the reasons.
 */
export const SYSTEM_SAYS = ['notifications.purchasing.notGone', 'notifications.purchasing.mailNotGone', 'notifications.purchasing.approvedNotGone', 'notifications.purchasing.deliveryNotTold'] as const
export type SystemSays = { readonly key: (typeof SYSTEM_SAYS)[number]; readonly supplier: string }

/** The row of Today for each of them (insights/personal PERSONAL_TEMPLATES). */
export const SAYS_ON_TODAY: Readonly<Record<SystemSays['key'], string>> = Object.freeze({
  'notifications.purchasing.notGone': 'MENTION.ORDER_NOT_GONE',
  'notifications.purchasing.mailNotGone': 'MENTION.ORDER_MAIL_NOT_GONE',
  'notifications.purchasing.approvedNotGone': 'MENTION.ORDER_APPROVED_NOT_GONE',
  'notifications.purchasing.deliveryNotTold': 'MENTION.DELIVERY_NOT_TOLD',
})
export const isSystemSays = (key: string): key is SystemSays['key'] => (SYSTEM_SAYS as readonly string[]).includes(key)
