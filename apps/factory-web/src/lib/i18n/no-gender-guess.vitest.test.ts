import { describe, expect, it } from 'vitest'
import { CATALOGUE } from './messages'

/**
 * Video look CUS-00-it (PR-7): "Il vostro amministratore: Bianca Brand. Chiedete a lui di cambiare il vostro accesso." made every
 * admin a man ("a lui"), whoever it is — and {names} may be several people. The app never knows a person's gender, so the Italian
 * words about a person it names, or one the reader deals with (the admin, a colleague, the worker, the signer), say the name or
 * "la persona", or turn the sentence so that nothing agrees with the person: "Chiedete al vostro amministratore ({names}) di …",
 * "Invito inviato a {name}", "{name} non fa più parte del progetto". These are the keys the sweep of 2026-12-20 found saying
 * lui / lei / gli or agreeing a word with a person. A role noun used as a role ("il vostro amministratore", "un altro ispettore")
 * and a pronoun for a thing ("l'ordine … con lui") stay as Italian writes them.
 */

const of = (namespace: string, keys: readonly string[]) => keys.map((key) => [namespace, key] as const)
const PERSON_WORDS: ReadonlyArray<readonly [string, string]> = [
  ...of('portal', ['access.admins']),
  ...of('portal-account', ['users.yourAdmin', 'deactivate.moveTo_one', 'deactivate.moveTo_other', 'deactivate.aloneTitle_one', 'deactivate.aloneTitle_other', 'deactivate.nothingOpen', 'invite.subtitle', 'invite.failed.seats', 'team.receipt.addToProject_one', 'team.receipt.addToProject_other']),
  ...of('portal-accountant', ['office.done.invited', 'office.done.invitedOn']),
  ...of('portal-access', ['done.removed', 'limits.approver.inactiveSaved', 'limits.approver.inactive', 'confirm.suspend.body']),
  ...of('admin-security-depth', ['person.confirm.what_one', 'person.confirm.what_other', 'person.empty', 'person.held.none', 'person.title']),
  ...of('admin-privacy-depth', ['dp.erase.title', 'dp.erase.doneTitle', 'dp.erase.titleLoading']),
  ...of('admin', ['users.worker.made', 'user.held.notJoined', 'user.give.raises', 'user.done.suspend', 'user.done.reactivate', 'user.done.deactivate']),
  ...of('customer-people', ['riders.teamLine', 'rider.made', 'done.riderAdded', /* PR-16 */ 'archive.contact.invited']),
  ...of('factory-structure', ['notice.added']),
  ...of('floor-incident', ['people.how', 'refusal.INJURED_NOT_INJURY']),
  ...of('floor', ['home.switched']),
  ...of('plant-settings', ['routing.example.escalate', 'routing.example.again']),
  ...of('products-projects-people', ['notice.addedTeam', 'notice.addedOutside', 'notice.removed', 'out.removeBodyTeam', 'why.MENTIONED', 'why.ADDED', 'why.addedBy']),
  ...of('products-projects', ['bulk.done.colleague_one', 'bulk.done.colleague_other']),
  ...of('production-notes', ['result.notMentioned', 'check.cannotRead']),
  ...of('record-thread-helpers', ['mention.cannotRead']),
  ...of('people-settings', ['payroll.consultantProblem.NOT_ACTIVE', 'payroll.consultantHint']),
  ...of('dispatch', ['notice.assigned', 'notice.removed']),
  ...of('people', ['notice.loaned']),
  ...of('records', ['followers.notice.added', 'followers.notice.refused', 'followers.addedBy']),
  ...of('chat-profile', ['info.addedToast', 'info.takenOutToast']),
  ...of('home-alerts', ['assign.told']),
  ...of('home-tasks', ['notice.assigned']),
  ...of('floor-machine', ['refusal.LOCK_NOT_ALLOWED.fix']),
  ...of('floor-myinspections', ['held.notYours']),
  ...of('quality', ['held.assignedOther']),
  ...of('floor-basket', ['anyway.TAKE_OVER_RUNNING', 'anyway.act.takeOverRunning']),
  ...of('floor-lineview', ['anyway.TAKE_OVER_RUNNING']),
  ...of('record-shares', ['invite.note', 'invite.how', 'held.ended']),
  ...of('sales-service', ['new.contactHint']),
  ...of('planning-milestones', ['form.ownerHint']),
  ...of('safety-reports', ['intake.reporterOfficeHint']),
  ...of('privacy', ['pv.dpia.signedByHint', 'pv.held.dpiaSigner']),
  // PR-16 (video look CUS-02): the sign-in's "Se {email} è invitato" — the sweep's forms had no "invited"; with it, the same word in two more.
  ...of('portal-signin', ['code.sent']),
  ...of('auth', ['invite.subtitle']),
]

/** `\b` for Italian: JavaScript's own word edge does not know "è" or "à". */
const EDGE = String.raw`(?:(?<![\p{L}\p{N}])(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}])(?![\p{L}\p{N}]))`
const edge = (source: string) => new RegExp(source.split(String.raw`\b`).join(EDGE), 'iu')
/** The forms that guessed a gender: a pronoun, a pronoun joined to a verb, a word agreeing with a named person. */
const GENDERED: readonly RegExp[] = [
  String.raw`\b(?:lui|lei|gli)\b`,
  String.raw`\b(?:invitalo|invitala|invitarlo|segnalalo|toglierlo)\b`,
  String.raw`\{\w+\} (?:è|si è|non è|non è più|ora è) (?:stat[oa]|aggiunt[oa]|tolt[oa]|res[oa]|fatt[oa] male|attiv[oa]|un pilota)\b`,
  String.raw`\{\w+\} (?:è uscit[oa]|assegnat[oa]|tolt[oa]|prestat[oa])\b`,
  String.raw`^(?:Connesso|Connessa|Sospeso|Riattivato|Disattivato|Aggiunto|Aggiunti|Tolto|Collega aggiunto|è stato|non più attiva|aggiunto da|Rendere anonimo|Rendi anonimo|Non è (?:connessa|connesso|ancora entrata))\b`,
  String.raw`\b(?:viene|è) (?:avvisat[oa]|menzionat[oa]|disconness[oa]|misurat[oa]|res[oa] anonim[oa])\b`,
  String.raw`\bfinché non viene riattivat[oa]\b`,
  String.raw`\b(?:si è presentat[oa]|lo nomina|lo elenca|lo aspetta|Questo collega|è stato invitato)\b`,
  // PR-16: "{email} è invitato", "È ancora invitato", "Sei stato invitato" — "invited" agreed with the person.
  String.raw`\b(?:è|sei) (?:ancora |stat[oa] )?invitat[oa]\b`,
].map(edge)

describe('the Italian words never guess a person\'s gender (video look CUS-00-it)', () => {
  it('names the person or says "la persona" where it said lui, lei or gli, or agreed a word with the person', () => {
    expect(PERSON_WORDS.length).toBeGreaterThan(70)
    for (const [namespace, key] of PERSON_WORDS) {
      const text = CATALOGUE.it[namespace]?.[key]
      expect(text, `it ${namespace}:${key}`).toBeTypeOf('string')
      expect(CATALOGUE.en[namespace]?.[key], `en ${namespace}:${key}`).toBeTypeOf('string')
      expect(GENDERED.filter((form) => form.test(text!)).map(String), `it ${namespace}:${key} — ${text}`).toEqual([])
    }
  })

  it('PR-16: the sign-in\'s code step speaks of the address, never of a person ("è invitato"), and tells nobody who has a login', () => {
    expect(CATALOGUE.it['portal-signin']?.['code.sent']).toBe('Se conosciamo {email}, una e-mail è in arrivo. Il link e il codice valgono 15 minuti. Potete chiedere di nuovo tra 1 minuto.')
    expect(CATALOGUE.en['portal-signin']?.['code.sent']).toBe('If we know {email}, a mail is on its way. Its link and its code work for 15 minutes. You can ask again in 1 minute.')
  })

  it('the portal\'s My access asks the reader\'s admin by name, never "a lui"', () => {
    expect(CATALOGUE.it.portal?.['access.admins']).toBe('Chiedete al vostro amministratore ({names}) di cambiare il vostro accesso.')
    expect(CATALOGUE.it['portal-account']?.['users.yourAdmin']).toBe('Chiedete al vostro amministratore ({names}) di invitare un collega o cambiare un ruolo.')
  })
})
