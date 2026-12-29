import { inWords } from '../core/errors'
/**
 * The owner digest's and alert routes' rules the database holds (factory-db …_insights_depth_w2b_guards, B-W2b-381) read back from
 * the database's own words, pure (B-W2b-435). The routes of apps/factory-api modules/insights/digest and platform/alerts/routes check
 * these first, in words; when a write still reaches a rule (a race: the company's switch turned off between the read and the send,
 * a role archived meanwhile), the API answers 409 in these words (core/errors) instead of a 500.
 */

export const DIGEST_REFUSAL_ISSUES = Object.freeze({
  mailOff: 'digest/MAIL_OFF',
  office: 'digest/OFFICE_PERSON',
  state: 'digest/STATE',
  kept: 'digest/KEPT',
  sendTime: 'body/sendTime',
  weekdays: 'body/weekdays',
  locale: 'body/locale',
  timeZone: 'body/timeZone',
  sections: 'body/sections',
  switchState: 'switch/STATE',
  routeWider: 'route/WIDER',
  routePlace: 'route/PLACE',
  routeWho: 'route/WHO',
  routeKept: 'route/KEPT',
} as const)

const MAIL_OFF = /^digest: digest \S+ goes out only while/
const OFFICE = /^digest: digest \S+ is an office person/
const SENT_ORDER = /^digest: (digest \S+ did not go out in the future|the last time digest \S+ went out only moves forward|digest \S+ is set before it first goes out)/
const STATE = /^digest: (digest \S+ is turned on with when and by whom|while digest \S+ is on)/
const KEPT = /^digest: (the person and the key of digest|the key of digest)/
const TIME = /^digest: digest \S+ goes out at a time of day/
const DAYS = /^digest: digest \S+ goes out on ISO weekdays/
const LOCALE = /^digest: digest \S+ is written in Italian/
const ZONE = /^digest: digest \S+ keeps the clock of a known time zone/
const SECTIONS = /^digest: digest \S+ lists at least one section/
const SWITCH = /^insights: (the company and the key of settings|the key of settings|the morning e-mail of company|while the morning e-mail of company|the settings of company)/
const ROUTE_WIDER = /^alerts: route \S+ never widens its rule/
const ROUTE_PLACE = /^alerts: route \S+ names a \S+ that does not exist/
const ROUTE_WHO = /^alerts: route \S+ tells (the holders of one office role or one office person|an office person who is invited or active|the holders of an office role that is not archived)/
const ROUTE_KEPT = /^alerts: (route \S+ is added or removed, never changed|the key of route)/

/** The words and issue path of a refusal of the database's digest, switch and route rules, or null when the message is another one. */
export function databaseDigestRefusal(message: string): { readonly path: string; readonly message: string } | null {
  const I = DIGEST_REFUSAL_ISSUES
  if (MAIL_OFF.test(message)) return { path: I.mailOff, ...inWords("The morning e-mail goes out only while it is on and its company's morning e-mail is switched on.", 'L’e-mail del mattino parte solo se è accesa, e se è accesa anche per la sua società.') }
  if (OFFICE.test(message)) return { path: I.office, ...inWords('The morning e-mail is for office people only.', 'L’e-mail del mattino è solo per le persone dell’ufficio.') }
  if (SENT_ORDER.test(message)) return { path: I.state, ...inWords('The morning e-mail was marked as sent by another run meanwhile: nothing more to do.', 'L’e-mail del mattino nel frattempo è già partita: non c’è altro da fare.') }
  if (STATE.test(message)) return { path: I.state, ...inWords('The morning e-mail changed meanwhile: read it again and save once more.', 'L’e-mail del mattino è cambiata nel frattempo: ricarica la pagina e salva di nuovo.') }
  if (KEPT.test(message)) return { path: I.kept, ...inWords('A morning e-mail stays the person’s own: it is never moved to someone else.', 'L’e-mail del mattino resta di quella persona: non passa mai a un’altra.') }
  if (TIME.test(message)) return { path: I.sendTime, ...inWords('A time of day is HH:MM (07:30).', 'Scrivi l’ora come 07:30.') }
  if (DAYS.test(message)) return { path: I.weekdays, ...inWords('Weekdays are 1 (Monday) to 7 (Sunday), ascending, each once, at least one.', 'Scegli almeno un giorno, da 1 (lunedì) a 7 (domenica), ognuno una volta sola.') }
  if (LOCALE.test(message)) return { path: I.locale, ...inWords('The morning e-mail is written in Italian or English.', 'L’e-mail del mattino è in italiano o in inglese.') }
  if (ZONE.test(message)) return { path: I.timeZone, ...inWords('Choose a known time zone (Europe/Rome).', 'Scegli un fuso orario dell’elenco (Europe/Rome).') }
  if (SECTIONS.test(message)) return { path: I.sections, ...inWords('Choose at least one section, each once.', 'Scegli almeno una sezione, ognuna una volta sola.') }
  if (SWITCH.test(message)) return { path: I.switchState, ...inWords("The company's morning e-mail switch changed meanwhile: read it again and switch once more.", 'L’e-mail del mattino della società è cambiata nel frattempo: ricarica la pagina e riprova.') }
  if (ROUTE_WIDER.test(message)) return { path: I.routeWider, ...inWords('A route never reaches wider than its rule: choose a place inside the rule’s company or site.', 'Un avviso non arriva più lontano della sua regola: scegli un posto dentro la società o lo stabilimento della regola.') }
  if (ROUTE_PLACE.test(message)) return { path: I.routePlace, ...inWords('That place does not exist (a customer is a party we sell to, or a brand).', 'Questo posto non c’è (un cliente è uno a cui vendiamo, o un marchio).') }
  if (ROUTE_WHO.test(message)) return { path: I.routeWho, ...inWords('A route tells the holders of one office role that is not archived, or one active office person.', 'L’avviso va a chi ha un ruolo d’ufficio attivo, o a una persona attiva dell’ufficio.') }
  if (ROUTE_KEPT.test(message)) return { path: I.routeKept, ...inWords('A route is added or removed, never changed: remove it and add a new one.', 'Un destinatario si aggiunge o si toglie, non si cambia: toglilo e aggiungine uno nuovo.') }
  return null
}
