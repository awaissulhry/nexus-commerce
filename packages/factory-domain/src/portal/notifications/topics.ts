import { inWords, type Issue } from '../../core/errors'

/**
 * A partner person's e-mail settings (B-W2b-167; COL-063, PLT-148; SAL-056 is its DUP; design portal.frame E-mail settings,
 * portal.signin first-visit "E-mail summaries", portal.customer.account › E-mail settings). One frequency per person and topic
 * (portal-frame.prisma PartnerEmailPreference; no row: the default below):
 *
 *   INSTANT  as it happens       DAILY  in the daily summary       WEEKLY  in the weekly summary       OFF  not e-mailed
 *
 * The TRANSACTIONAL topics (orders, shipped, invoices: "order, delivery and invoice mail always on") are locked on, as it
 * happens, with the reason "Needed to run your orders": the API never stores another value for them. Everything else is
 * non-essential: a daily summary by default — messages as it happens (B-TH-045) — and one switch (or the unsubscribe link in
 * every mail) turns all of it off (GDPR). Notifications stay in the portal's bell whatever the e-mail settings say.
 */

// B-PR-31 (production plan §5 "bell and mail (topic PRODUCTION, daily mail by default)"; the schema's PartnerEmailTopic has it
// since B-PR-15): + PRODUCTION — a customer's orders in production: a stage reached, at risk or late, a hold, an urgency changed
// by us, the answer to a production ask, a problem it reported answered. Non-essential: a daily summary until changed.
export const PARTNER_EMAIL_TOPICS = ['ORDERS', 'DATES', 'SHIPPED', 'INVOICES', 'CLAIMS', 'DOCUMENTS', 'MESSAGES', 'REMINDERS', /* B-PR-31 */ 'PRODUCTION'] as const
export type PartnerEmailTopic = (typeof PARTNER_EMAIL_TOPICS)[number]
export const PARTNER_EMAIL_FREQUENCIES = ['INSTANT', 'DAILY', 'WEEKLY', 'OFF'] as const
export type PartnerEmailFrequency = (typeof PARTNER_EMAIL_FREQUENCIES)[number]

export const TRANSACTIONAL_TOPICS: readonly PartnerEmailTopic[] = Object.freeze(['ORDERS', 'SHIPPED', 'INVOICES'])
export const isTransactional = (topic: PartnerEmailTopic): boolean => TRANSACTIONAL_TOPICS.includes(topic)
export const NON_ESSENTIAL_TOPICS: readonly PartnerEmailTopic[] = Object.freeze(PARTNER_EMAIL_TOPICS.filter((topic) => !isTransactional(topic)))

/** A transactional topic's one frequency; a non-essential topic's default (no row). */
export const TRANSACTIONAL_FREQUENCY: PartnerEmailFrequency = 'INSTANT'
export const DEFAULT_FREQUENCY: PartnerEmailFrequency = 'DAILY'

// ---- B-TH-045 (threads plan TH-3, thread-G05; Owner decision 5): a message from us waits for its answer, so a person with no
// setting of their own hears of it AS IT HAPPENS (a daily summary would delay the answer by a day). Every other non-essential
// topic keeps the daily summary; a stored setting (or the one switch, or the unsubscribe link) always wins.
export const DEFAULT_FREQUENCIES: Readonly<Partial<Record<PartnerEmailTopic, PartnerEmailFrequency>>> = Object.freeze({ MESSAGES: 'INSTANT' })

/**
 * The accountant (a guest) hears of one thing: a month was handed over. That is one e-mail a month, and they wait for it, so for them a document
 * that is ready is mailed as it happens; what they choose themselves wins here too.
 */
export const GUEST_DEFAULT_FREQUENCIES: Readonly<Partial<Record<PartnerEmailTopic, PartnerEmailFrequency>>> = Object.freeze({ DOCUMENTS: 'INSTANT' })

/**
 * What can reach a person who is no customer, by what they come for (User.partnerKind):
 *
 *   a supplier, a workshop   our orders to them (their kit and progress too), a claim, a document or a yes we ask for, messages and reminders
 *   an accountant (a guest)  a month handed over, our answers, and what we asked them for: no orders, goods or claims
 *
 * A customer, and a person of no stored kind, has them all.
 */
const TOPICS_OF: Readonly<Partial<Record<string, readonly PartnerEmailTopic[]>>> = Object.freeze({
  SUPPLIER: ['ORDERS', 'CLAIMS', 'DOCUMENTS', 'MESSAGES', 'REMINDERS'],
  SUBCONTRACTOR: ['ORDERS', 'CLAIMS', 'DOCUMENTS', 'MESSAGES', 'REMINDERS'],
  GUEST: ['DOCUMENTS', 'MESSAGES', 'REMINDERS'],
})
export type MailedKind = string | null | undefined
const ofKind = <T>(by: Readonly<Partial<Record<string, T>>>, kind: MailedKind): T | undefined => (kind && Object.hasOwn(by, kind) ? by[kind] : undefined)
/** The topics a person is shown and may set. */
export const topicsFor = (kind?: MailedKind): readonly PartnerEmailTopic[] => ofKind(TOPICS_OF, kind) ?? PARTNER_EMAIL_TOPICS
/** Of those, the mails that always come: what "no non-essential e-mail" and the link in a mail leave on. */
export const alwaysMailed = (kind?: MailedKind): readonly PartnerEmailTopic[] => topicsFor(kind).filter(isTransactional)

/** A non-essential topic's default when the person stored none. `guest`: the accountant's. */
export const defaultFrequencyOf = (topic: PartnerEmailTopic, guest = false): PartnerEmailFrequency => (guest ? GUEST_DEFAULT_FREQUENCIES[topic] : undefined) ?? DEFAULT_FREQUENCIES[topic] ?? DEFAULT_FREQUENCY
// ---- end B-TH-045

type TopicWords = { readonly it: string; readonly en: string }
const LOCKED_REASON: TopicWords = Object.freeze({ it: 'Servono per gestire i vostri ordini.', en: 'Needed to run your orders.' })
/** To a supplier and a workshop the orders are ours. */
const OUR_ORDERS: TopicWords = Object.freeze({ it: 'Servono per gestire i nostri ordini.', en: 'Needed to run our orders.' })
/** Why a topic is locked on. */
export const lockedReason = (kind?: MailedKind): TopicWords => (kind === 'SUPPLIER' || kind === 'SUBCONTRACTOR' ? OUR_ORDERS : LOCKED_REASON)

export const TOPIC_WORDS: Readonly<Record<PartnerEmailTopic, TopicWords>> = Object.freeze({
  ORDERS: { it: 'Ordini confermati', en: 'Orders confirmed' },
  DATES: { it: 'Date cambiate', en: 'Dates changed' },
  SHIPPED: { it: 'Spedizioni', en: 'Shipped' },
  INVOICES: { it: 'Fatture', en: 'Invoices' },
  CLAIMS: { it: 'Resi e reclami', en: 'Returns and claims' },
  DOCUMENTS: { it: 'Documenti pronti', en: 'Documents ready' },
  MESSAGES: { it: 'Messaggi', en: 'Messages' },
  REMINDERS: { it: 'Promemoria', en: 'Reminders' },
  // B-PR-31
  PRODUCTION: { it: 'Produzione', en: 'Production' },
})

/** A topic by the name its reader knows it by: an accountant's documents are the files of a month, a supplier's are those we ask for. */
const WORDS_OF: Readonly<Partial<Record<string, Readonly<Partial<Record<PartnerEmailTopic, TopicWords>>>>>> = Object.freeze({
  SUPPLIER: { ORDERS: { it: "Ordini d'acquisto", en: 'Purchase orders' }, CLAIMS: { it: 'Reclami', en: 'Claims' }, DOCUMENTS: { it: 'Documenti che vi chiediamo', en: 'Documents we ask for' } },
  SUBCONTRACTOR: { ORDERS: { it: 'Lavorazioni', en: 'Jobs' }, CLAIMS: { it: 'Reclami', en: 'Claims' }, DOCUMENTS: { it: 'Documenti che vi chiediamo', en: 'Documents we ask for' } },
  GUEST: { DOCUMENTS: { it: 'File contabili pronti', en: 'Accounting files ready' } },
})
export const topicWords = (topic: PartnerEmailTopic, kind?: MailedKind): TopicWords => ofKind(WORDS_OF, kind)?.[topic] ?? TOPIC_WORDS[topic]

export const isTopic = (value: unknown): value is PartnerEmailTopic => typeof value === 'string' && (PARTNER_EMAIL_TOPICS as readonly string[]).includes(value)
export const isFrequency = (value: unknown): value is PartnerEmailFrequency => typeof value === 'string' && (PARTNER_EMAIL_FREQUENCIES as readonly string[]).includes(value)

/** How often a topic reaches the person: a transactional one always as it happens; else the stored row, else its default (B-TH-045). */
export function frequencyOf(topic: PartnerEmailTopic, stored: ReadonlyMap<PartnerEmailTopic, PartnerEmailFrequency>, guest = false): PartnerEmailFrequency {
  if (isTransactional(topic)) return TRANSACTIONAL_FREQUENCY
  return stored.get(topic) ?? defaultFrequencyOf(topic, guest)
}

/** Every topic of the person with its frequency, whether it is locked, and whether it is the default (no row). */
export function settingsOf(stored: ReadonlyMap<PartnerEmailTopic, PartnerEmailFrequency>, kind?: MailedKind) {
  return topicsFor(kind).map((topic) => ({ topic, frequency: frequencyOf(topic, stored, kind === 'GUEST'), locked: isTransactional(topic), stored: !isTransactional(topic) && stored.has(topic) }))
}

/** All non-essential mail is off (the one switch, or the unsubscribe link). */
export const allNonEssentialOff = (stored: ReadonlyMap<PartnerEmailTopic, PartnerEmailFrequency>, kind?: MailedKind): boolean => topicsFor(kind).every((topic) => isTransactional(topic) || frequencyOf(topic, stored, kind === 'GUEST') === 'OFF')

export interface SettingsChange {
  /** Per topic. A transactional topic may be sent only as INSTANT (it changes nothing). */
  readonly topics?: readonly { readonly topic: PartnerEmailTopic; readonly frequency: PartnerEmailFrequency }[] | undefined
  /** One frequency for every non-essential topic (the first visit's "E-mail summaries"; OFF = unsubscribe from all). */
  readonly nonEssential?: PartnerEmailFrequency | undefined
}

/** What is wrong with a change: a transactional topic set to anything but as it happens, a topic named twice, nothing asked. */
export function changeProblems(change: SettingsChange): Issue[] {
  const problems: Issue[] = []
  if ((change.topics?.length ?? 0) === 0 && change.nonEssential === undefined) problems.push({ path: 'body', ...inWords('Name the topics to change, or one frequency for all non-essential mail.', 'Scegliete gli argomenti da cambiare, oppure una sola frequenza per tutte le e-mail non essenziali.') })
  const seen = new Set<string>()
  for (const [index, entry] of (change.topics ?? []).entries()) {
    if (seen.has(entry.topic)) problems.push({ path: `body/topics/${index}/topic`, ...inWords('Each topic once.', 'Ogni argomento una volta sola.') })
    seen.add(entry.topic)
    if (isTransactional(entry.topic) && entry.frequency !== TRANSACTIONAL_FREQUENCY) {
      problems.push({ path: `body/topics/${index}/frequency`, ...inWords(`Order, delivery and invoice mail is always sent as it happens: ${LOCKED_REASON.en.toLowerCase()}`, 'Le e-mail su ordini, consegne e fatture partono sempre subito: servono per gestire i vostri ordini.') })
    }
  }
  return problems
}

/** The non-essential rows a change writes (topic → frequency), after `nonEssential` and then the per-topic entries. */
export function rowsOfChange(change: SettingsChange): Map<PartnerEmailTopic, PartnerEmailFrequency> {
  const rows = new Map<PartnerEmailTopic, PartnerEmailFrequency>()
  if (change.nonEssential !== undefined) for (const topic of NON_ESSENTIAL_TOPICS) rows.set(topic, change.nonEssential)
  for (const entry of change.topics ?? []) if (!isTransactional(entry.topic)) rows.set(entry.topic, entry.frequency)
  return rows
}
