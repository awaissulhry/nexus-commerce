/**
 * Records about ONE person, whose conversation is no chat with the customer: a rider's measurements (data about a body). The portal has no
 * right that keeps them from the rest of the customer's people, so what the office writes there goes to a person it chooses, by email.
 */
const BY_MAIL_ONLY: readonly string[] = Object.freeze(['MeasurementProfile'])

export const writtenByMailOnly = (recordType: string): boolean => BY_MAIL_ONLY.includes(recordType)

export const BY_MAIL_ONLY_REFUSAL = Object.freeze({
  it: 'Le misure riguardano una persona sola: il portale del cliente non le mostra a nessuno. Scrivi un’email a quella persona.',
  en: 'Measurements are about one person: the customer’s portal shows them to nobody. Write that person an email.',
})
