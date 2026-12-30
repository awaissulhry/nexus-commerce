import { said, inWords, type Issue } from '../../core/errors'

/**
 * Fittings, alterations and remakes of made-to-measure units (B-W2b-360; SAL-054 "Fitting and showroom appointments", SAL-297
 * "Alteration loop after fitting", SAL-353 "Remake order for made-to-measure"; design sales.mtm › Fittings "Date, place, fitter ·
 * Outcome: fits / alteration needed · Alteration sent back, with the date moved by its time", mtm.fitting "Book a fitting: date and
 * time, place, fitter, invite (.ics) to the rider"). Pure: apps/factory-api's modules/sales/fittings asks these and answers in words
 * before the database's own rules (…_mtm_office_w2b_guards) would refuse.
 *
 *   an appointment   a FITTING of a rider's profile revision, a SHOWROOM visit or a MEASURING session with a customer: booked
 *                    ahead (it starts now or later, ends after it starts, within 24 hours), where in one line, with an office
 *                    person of ours and/or someone outside by name; moved while BOOKED; closed once: DONE or MISSED once it has
 *                    started (DONE says who was there), CANCELLED with why; then only its notes (and, for a done one without a
 *                    profile, the revision it led to, once)
 *   the reminder     once, REMINDER_HOURS_BEFORE before it starts, when it was booked (or last invited) earlier than that
 *   a fitting result per point of the profile's measures the change asked (a signed decimal in the point's unit, not zero), the
 *                    verdict OK (no change, nothing opened), ALTER (a point or the words; the days it adds, 1 to 365) or REMAKE
 *                    (the words: why it cannot be altered)
 *   a remake         of a returned made-to-measure unit: its goods scrapped (or held in quarantine), the new unit made to the
 *                    revision it was made to or to the rider's newest
 */

export const APPOINTMENT_KINDS = ['FITTING', 'SHOWROOM', 'MEASURING'] as const
export type AppointmentKind = (typeof APPOINTMENT_KINDS)[number]
export const APPOINTMENT_STATUSES = ['BOOKED', 'DONE', 'MISSED', 'CANCELLED'] as const
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]
/** How a booked appointment that took place (or did not) is closed; CANCELLED is its own action. */
export const CLOSE_OUTCOMES = ['DONE', 'MISSED'] as const
export type CloseOutcome = (typeof CLOSE_OUTCOMES)[number]
export const FITTING_VERDICTS = ['OK', 'ALTER', 'REMAKE'] as const
export type FittingVerdict = (typeof FITTING_VERDICTS)[number]
export const POINT_UNITS = ['cm', 'mm'] as const
export type PointUnit = (typeof POINT_UNITS)[number]

export const FITTING_LIMITS = Object.freeze({
  place: 200,
  name: 200,
  notes: 4000,
  cancelReason: 500,
  pointNote: 500,
  points: 60,
  alterationDays: 365,
  hours: 24,
  /** At most this many appointments in one list answer. */
  list: 200,
})

/** The reminder goes this many hours before the appointment starts. */
export const REMINDER_HOURS_BEFORE = 24
/** A few minutes for the clocks of the screen and the server. */
export const CLOCK_SLACK_MS = 5 * 60_000
const HOUR_MS = 3_600_000

/** Where a remade unit's returned goods may go, the usual one first (they never go back into stock as new: made to a body). */
export const REMAKE_OUTCOMES = ['SCRAP', 'QUARANTINE'] as const
export type RemakeOutcome = (typeof REMAKE_OUTCOMES)[number]

const oneLine = (value: string): boolean => !/[\r\n]/.test(value)
const kindWord = (kind: AppointmentKind): string => (kind === 'FITTING' ? 'The fitting' : kind === 'SHOWROOM' ? 'The showroom visit' : 'The measuring session')

// ---- appointments -----------------------------------------------------------------------------------------------------

export interface AppointmentDraft {
  readonly kind: AppointmentKind
  readonly startsAt: Date
  readonly endsAt: Date
  readonly place: string
  readonly riderName: string | null
  readonly withName: string | null
  readonly notes: string | null
  readonly hasProfile: boolean
}

/**
 * The problems of an appointment as it would be written (booked or moved), each at its body field: it starts now or later (a
 * fitting that took place without one is recorded on the order line), ends after it starts and within 24 hours, where in one
 * line, the names in one line, a fitting of a profile revision.
 */
export function appointmentProblems(draft: AppointmentDraft, now: Date, timesChanged = true): Issue[] {
  const problems: Issue[] = []
  if (timesChanged && draft.startsAt.getTime() < now.getTime() - CLOCK_SLACK_MS) problems.push({ path: 'body/startsAt', ...inWords('An appointment is booked ahead: it starts now or later (a fitting that took place without one is recorded on the order line).', 'Un appuntamento si fissa prima: comincia adesso o più tardi. Una prova già fatta si registra sulla riga dell’ordine.') })
  if (draft.endsAt.getTime() <= draft.startsAt.getTime()) problems.push({ path: 'body/endsAt', ...inWords('It ends after it starts.', 'Finisce dopo che è cominciato.') })
  else if (draft.endsAt.getTime() - draft.startsAt.getTime() > FITTING_LIMITS.hours * HOUR_MS) problems.push({ path: 'body/endsAt', ...inWords(`It ends at most ${FITTING_LIMITS.hours} hours after it starts.`, `Finisce al massimo ${FITTING_LIMITS.hours} ore dopo l’inizio.`) })
  if (draft.place.trim() === '' || draft.place.length > FITTING_LIMITS.place || !oneLine(draft.place)) problems.push({ path: 'body/place', ...inWords(`Where: 1 to ${FITTING_LIMITS.place} characters of one line ("Showroom", "Mugello paddock", the dealer's shop).`, `Dove: da 1 a ${FITTING_LIMITS.place} caratteri su una riga (“Showroom”, “Paddock del Mugello”, il negozio).`) })
  if (draft.riderName !== null && (draft.riderName.trim() === '' || draft.riderName.length > FITTING_LIMITS.name || !oneLine(draft.riderName))) problems.push({ path: 'body/riderName', ...inWords(`The rider's name: 1 to ${FITTING_LIMITS.name} characters of one line.`, `Il nome della persona: da 1 a ${FITTING_LIMITS.name} caratteri su una riga.`) })
  if (draft.withName !== null && (draft.withName.trim() === '' || draft.withName.length > FITTING_LIMITS.name || !oneLine(draft.withName))) problems.push({ path: 'body/withName', ...inWords(`Who it is with: 1 to ${FITTING_LIMITS.name} characters of one line.`, `Con chi è: da 1 a ${FITTING_LIMITS.name} caratteri su una riga.`) })
  if (draft.notes !== null && (draft.notes.trim() === '' || draft.notes.length > FITTING_LIMITS.notes)) problems.push({ path: 'body/notes', ...inWords(`Notes: 1 to ${FITTING_LIMITS.notes} characters.`, `Note: da 1 a ${FITTING_LIMITS.notes} caratteri.`) })
  if (draft.kind === 'FITTING' && !draft.hasProfile) problems.push({ path: 'body/measurementProfileId', ...inWords("A fitting is of a rider's measurement profile version: name it.", 'Una prova è di una versione della scheda misure: indicala.') })
  return problems
}

/** Why a booked appointment cannot be moved, re-invited or cancelled (null: it can). */
export function bookedRefusal(status: AppointmentStatus, action: 'moved' | 'invited' | 'cancelled'): string | null {
  if (status === 'BOOKED') return null
  return said(`This appointment is ${status.toLowerCase()}: it is no longer ${action} (only its notes change; book a new one).`, 'Questo appuntamento è già chiuso: cambiano solo le sue note. Fissane uno nuovo.')
}

/** Why a booked appointment cannot be closed DONE or MISSED at `closedAt` (null: it can). DONE needs who was there. */
export function closeRefusal(appointment: { readonly status: AppointmentStatus; readonly kind: AppointmentKind; readonly startsAt: Date }, outcome: CloseOutcome, closedAt: Date, now: Date, who: { readonly withUserId: string | null; readonly withName: string | null }): string | null {
  if (appointment.status !== 'BOOKED') return said(`This appointment is ${appointment.status.toLowerCase()} already: it closes once.`, 'Questo appuntamento è già chiuso: si chiude una volta sola.')
  if (closedAt.getTime() > now.getTime() + CLOCK_SLACK_MS) return said('It is closed now or earlier, not in the future.', 'Si chiude adesso o prima, non nel futuro.')
  if (closedAt.getTime() < appointment.startsAt.getTime()) return said(`${kindWord(appointment.kind)} has not started yet: it is ${outcome === 'DONE' ? 'done' : 'missed'} once it has started (cancel it instead).`, 'Non è ancora cominciato: si chiude dopo l’inizio (oppure annullalo).')
  if (outcome === 'DONE' && who.withUserId === null && who.withName === null) return said('Say who was there: an office person of ours or a name (a dealer’s fitter).', 'Di’ chi c’era: una persona del nostro ufficio, o un nome (chi prende le misure da un rivenditore).')
  return null
}

/** Whether the rider's reminder is due now (see the file's head). */
export function reminderDue(appointment: { readonly status: AppointmentStatus; readonly startsAt: Date; readonly inviteSentAt: Date | null; readonly reminderSentAt: Date | null; readonly createdAt: Date }, now: Date): boolean {
  if (appointment.status !== 'BOOKED' || appointment.reminderSentAt !== null) return false
  const start = appointment.startsAt.getTime()
  if (start <= now.getTime() || start - now.getTime() > REMINDER_HOURS_BEFORE * HOUR_MS) return false
  const told = (appointment.inviteSentAt ?? appointment.createdAt).getTime()
  return start - told > REMINDER_HOURS_BEFORE * HOUR_MS
}

/** Two appointments of the same person overlap. */
export const overlaps = (a: { readonly startsAt: Date; readonly endsAt: Date }, b: { readonly startsAt: Date; readonly endsAt: Date }): boolean => a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime()

// ---- the rider's mails ---------------------------------------------------------------------------------------------------

export type MailLanguage = 'it' | 'en'

const KIND_WORDS: Readonly<Record<MailLanguage, Readonly<Record<AppointmentKind, string>>>> = Object.freeze({
  it: { FITTING: 'prova', SHOWROOM: 'visita in showroom', MEASURING: 'presa delle misure' },
  en: { FITTING: 'fitting', SHOWROOM: 'showroom visit', MEASURING: 'measuring session' },
})

export const appointmentKindWords = (kind: AppointmentKind, language: MailLanguage): string => KIND_WORDS[language][kind]

/** "martedì 2 dicembre 2026, 10:00–11:00" / "Tuesday 2 December 2026, 10:00–11:00", on the clock of who writes it. */
export function whenWords(startsAt: Date, endsAt: Date, language: MailLanguage, timeZone: string): string {
  const locale = language === 'it' ? 'it-IT' : 'en-GB'
  // Assembled from the parts (the punctuation of a long date differs between ICU versions).
  const parts = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(startsAt)
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((entry) => entry.type === type)?.value ?? ''
  const time = (instant: Date): string => {
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant)
    return `${clock.find((entry) => entry.type === 'hour')?.value ?? '00'}:${clock.find((entry) => entry.type === 'minute')?.value ?? '00'}`
  }
  return `${part('weekday')} ${part('day')} ${part('month')} ${part('year')}, ${time(startsAt)}–${time(endsAt)}`
}

/** The day and hour in a subject: "15 gen, 10:30" / "15 Jan, 10:30" (the whole of it stands in the mail). */
function shortWhen(at: Date, language: MailLanguage, timeZone: string): string {
  const parts = new Intl.DateTimeFormat(language === 'it' ? 'it-IT' : 'en-GB', { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((entry) => entry.type === type)?.value ?? ''
  return `${part('day')} ${part('month').replace('.', '')}, ${part('hour')}:${part('minute')}`
}

export interface MailFacts {
  readonly kind: AppointmentKind
  readonly riderName: string | null
  readonly startsAt: Date
  readonly endsAt: Date
  /** The clock of the company that writes. */
  readonly timeZone: string
  readonly place: string
  /** Who of ours (or outside) the rider meets, when known. */
  readonly withWho: string | null
  /** The garment it is about, in words (the template's name), when known. */
  readonly garment: string | null
}

export type AppointmentMail = 'INVITE' | 'UPDATE' | 'REMINDER' | 'CANCEL'

/**
 * The words of a mail to the rider (no body data, no price, no link; the .ics travels beside it). The cancellation never says why
 * (the reason is the office's).
 */
export function appointmentMail(mail: AppointmentMail, language: MailLanguage, facts: MailFacts): { subject: string; body: string } {
  const what = appointmentKindWords(facts.kind, language)
  const when = whenWords(facts.startsAt, facts.endsAt, language, facts.timeZone)
  const garment = facts.garment ? ` (${facts.garment})` : ''
  const day = shortWhen(facts.startsAt, language, facts.timeZone)
  if (language === 'it') {
    const hello = facts.riderName ? `Buongiorno ${facts.riderName},` : 'Buongiorno,'
    const with_ = facts.withWho ? `\nCon: ${facts.withWho}` : ''
    const block = `Quando: ${when}\nDove: ${facts.place}${with_}`
    if (mail === 'CANCEL') return { subject: `Annullato: ${what}, ${day}`, body: `${hello}\n\nla ${what}${garment} prevista per ${when} a ${facts.place} è annullata.\n\nScriveteci per fissare un'altra data.\n\nGrazie.` }
    if (mail === 'REMINDER') return { subject: `Promemoria: ${what}, ${day}`, body: `${hello}\n\nvi ricordiamo la ${what}${garment}:\n\n${block}\n\nSe non potete venire, scriveteci.\n\nGrazie.` }
    if (mail === 'UPDATE') return { subject: `Nuova data: ${what}, ${day}`, body: `${hello}\n\nla ${what}${garment} è cambiata:\n\n${block}\n\nIn allegato l'invito aggiornato per il calendario.\n\nGrazie.` }
    return { subject: `Appuntamento: ${what}, ${day}`, body: `${hello}\n\nvi confermiamo la ${what}${garment}:\n\n${block}\n\nIn allegato l'invito per il calendario.\n\nGrazie.` }
  }
  const hello = facts.riderName ? `Hello ${facts.riderName},` : 'Hello,'
  const with_ = facts.withWho ? `\nWith: ${facts.withWho}` : ''
  const block = `When: ${when}\nWhere: ${facts.place}${with_}`
  if (mail === 'CANCEL') return { subject: `Cancelled: ${what}, ${day}`, body: `${hello}\n\nthe ${what}${garment} on ${when} at ${facts.place} is cancelled.\n\nWrite to us to book another date.\n\nThank you.` }
  if (mail === 'REMINDER') return { subject: `Reminder: ${what}, ${day}`, body: `${hello}\n\na reminder of your ${what}${garment}:\n\n${block}\n\nIf you cannot come, write to us.\n\nThank you.` }
  if (mail === 'UPDATE') return { subject: `New date: ${what}, ${day}`, body: `${hello}\n\nyour ${what}${garment} changed:\n\n${block}\n\nThe updated calendar invite is attached.\n\nThank you.` }
  return { subject: `Appointment: ${what}, ${day}`, body: `${hello}\n\nwe confirm your ${what}${garment}:\n\n${block}\n\nThe calendar invite is attached.\n\nThank you.` }
}

// ---- a fitting's result ------------------------------------------------------------------------------------------------

export interface PointChangeInput {
  readonly change: string
  readonly unit?: string | null | undefined
  readonly note?: string | null | undefined
}

export interface PointChange {
  readonly change: string
  readonly unit: PointUnit
  readonly note?: string
}

const CHANGE = /^[+-]?[0-9]{1,4}(\.[0-9]{1,2})?$/
const POINT_CODE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/

/**
 * The point changes asked, checked against the profile's measures ({ code: { value, unit } }): each point one of them, the change
 * a signed decimal (up to 4 digits and 2 decimals, not zero) in the unit it was measured in (cm or mm; given or taken from the
 * profile), a note of one line (1 to 500); at most 60 points. Returns the stored form ({ code: { change, unit, note? } }) and the
 * problems at body/pointChanges/<code>/….
 */
/**
 * How much of the measure a fitting may change: a quarter of it, half when the garment is made again. More is no change: somebody wrote the new
 * measure ("102" for a chest of 100), and it would be sewn from.
 */
export const mostOfMeasure = (verdict: FittingVerdict): number => (verdict === 'REMAKE' ? 0.5 : 0.25)
export const tooMuchChange = (change: string, measure: string, verdict: FittingVerdict): boolean => Number(measure) > 0 && Math.abs(Number(change)) > Number(measure) * mostOfMeasure(verdict)

export function pointChangesOf(asked: Readonly<Record<string, PointChangeInput>>, measured: Readonly<Record<string, { readonly value: string; readonly unit: string }>>, verdict: FittingVerdict = 'ALTER'): { changes: Record<string, PointChange>; problems: Issue[] } {
  const changes: Record<string, PointChange> = {}
  const problems: Issue[] = []
  const entries = Object.entries(asked)
  if (entries.length > FITTING_LIMITS.points) problems.push({ path: 'body/pointChanges', ...inWords(`A fitting asks changes to at most ${FITTING_LIMITS.points} points.`, `Una prova chiede modifiche al massimo in ${FITTING_LIMITS.points} punti.`) })
  for (const [code, entry] of entries.slice(0, FITTING_LIMITS.points)) {
    const at = `body/pointChanges/${code}`
    if (!POINT_CODE.test(code)) {
      problems.push({ path: at, ...inWords(`"${code.slice(0, 60)}" is not a point code.`, `“${code.slice(0, 60)}” non è il codice di un punto.`) })
      continue
    }
    const measure = measured[code]
    if (!measure) {
      problems.push({ path: at, ...inWords(`Point ${code} is not one of the measures of the version fitted.`, `Il punto ${code} non è tra le misure della versione provata.`) })
      continue
    }
    const change = entry.change.trim()
    if (!CHANGE.test(change) || Number(change) === 0) problems.push({ path: `${at}/change`, ...inWords(`The change of ${code} is a signed number, not zero, of up to 4 digits and 2 decimals ("+2.0", "-1.5").`, `La modifica di ${code} è un numero con il segno, diverso da zero, con al massimo 4 cifre e 2 decimali (“+2,0”, “-1,5”).`) })
    else if (tooMuchChange(change, measure.value, verdict)) problems.push({ path: `${at}/change`, ...inWords(`${change} at ${code} is too much for a measure of ${measure.value}: write what to change ("+2.0"), not the new measure.`, `${change} nel punto ${code} è troppo per una misura di ${measure.value}: scrivi di quanto cambiare (“+2,0”), non la misura nuova.`) })
    const measuredUnit = measure.unit.toLowerCase()
    const unit = (entry.unit ?? measuredUnit).toLowerCase()
    if (!(POINT_UNITS as readonly string[]).includes(unit)) problems.push({ path: `${at}/unit`, ...inWords(`The change of ${code} is in cm or mm.`, `La modifica di ${code} è in cm o in mm.`) })
    else if (measuredUnit !== '' && unit !== measuredUnit) problems.push({ path: `${at}/unit`, ...inWords(`The change of ${code} is in the unit it was measured in (${measuredUnit}).`, `La modifica di ${code} è nell’unità in cui è stato misurato (${measuredUnit}).`) })
    const note = entry.note?.trim() ?? ''
    if (entry.note !== undefined && entry.note !== null && (note === '' || note.length > FITTING_LIMITS.pointNote || !oneLine(note))) problems.push({ path: `${at}/note`, ...inWords(`The note of ${code}: 1 to ${FITTING_LIMITS.pointNote} characters of one line.`, `La nota di ${code}: da 1 a ${FITTING_LIMITS.pointNote} caratteri su una riga.`) })
    changes[code] = { change: change.startsWith('+') || change.startsWith('-') ? change : `+${change}`, unit: unit as PointUnit, ...(note !== '' ? { note } : {}) }
  }
  return { changes, problems }
}

/** The verdict's own rules (see the file's head), each at its body field. */
export function verdictProblems(input: { readonly verdict: FittingVerdict; readonly points: number; readonly notes: string | null; readonly alterationDays: number | null }): Issue[] {
  const problems: Issue[] = []
  if (input.notes !== null && (input.notes.trim() === '' || input.notes.length > FITTING_LIMITS.notes)) problems.push({ path: 'body/notes', ...inWords(`The words: 1 to ${FITTING_LIMITS.notes} characters.`, `Le parole: da 1 a ${FITTING_LIMITS.notes} caratteri.`) })
  if (input.verdict === 'OK' && input.points > 0) problems.push({ path: 'body/pointChanges', ...inWords('It fits: no point changes.', 'Il capo va bene: nessun punto cambia.') })
  if (input.verdict === 'ALTER' && input.points === 0 && input.notes === null) problems.push({ path: 'body/pointChanges', ...inWords('An alteration names the points to change, or says what to change in the words.', 'Una modifica dice i punti da cambiare, o lo scrive a parole.') })
  if (input.verdict === 'REMAKE' && input.notes === null) problems.push({ path: 'body/notes', ...inWords('A remake says why the unit cannot be altered.', 'Un rifacimento dice perché il capo non si può modificare.') })
  if (input.alterationDays !== null) {
    if (input.verdict !== 'ALTER') problems.push({ path: 'body/alterationDays', ...inWords('Days only for an alteration.', 'I giorni solo per una modifica.') })
    else if (!Number.isInteger(input.alterationDays) || input.alterationDays < 1 || input.alterationDays > FITTING_LIMITS.alterationDays) problems.push({ path: 'body/alterationDays', ...inWords(`The days the alteration adds: 1 to ${FITTING_LIMITS.alterationDays}.`, `I giorni in più per la modifica: da 1 a ${FITTING_LIMITS.alterationDays}.`) })
  }
  return problems
}

/** The work an alteration asks, in words, from the point changes and the words ("Chest +2.0 cm; Sleeve -1.0 cm (shorter)"). */
export function alterationWords(changes: Readonly<Record<string, PointChange>>, names: Readonly<Record<string, string>>, notes: string | null, max = 2000): string {
  const points = Object.entries(changes).map(([code, change]) => `${names[code] ?? code} ${change.change} ${change.unit}${change.note ? ` (${change.note})` : ''}`)
  const words = [points.length > 0 ? points.join('; ') : null, notes].filter((part): part is string => part !== null && part.trim() !== '').join('. ')
  return (words === '' ? 'Alteration after the fitting.' : words).slice(0, max)
}

/** What comes next after a fitting result, in words (null: nothing). */
export function nextStepOf(result: { readonly verdict: FittingVerdict; readonly alterationRepairId: string | null; readonly newProfileId: string | null; readonly salesOrderLineId: string | null }): string | null {
  if (result.verdict === 'OK') return null
  if (result.verdict === 'ALTER') return result.alterationRepairId ? null : said('Open the alteration (the garment goes to the alteration workshop with the changes asked).', 'Apri la modifica (il capo va in sartoria con i cambiamenti chiesti).')
  if (!result.newProfileId) return said('Measure the rider again (a new version of the measures), then make the remake from the return of the unit.', 'Misura di nuovo la persona (una versione nuova delle misure), poi fai il rifacimento dal reso del capo.')
  return said('Make the remake from the return of the unit, on the new version once the factory confirmed it.', 'Fai il rifacimento dal reso del capo, sulla versione nuova dopo che la fabbrica l’ha confermata.')
}

// ---- a remake --------------------------------------------------------------------------------------------------------------

/** Why a remade unit's goods cannot go `outcome` (null: they can). */
export function remakeOutcomeProblem(outcome: string): string | null {
  return (REMAKE_OUTCOMES as readonly string[]).includes(outcome) ? null : said('A remade unit was made to a body: it is scrapped or held in quarantine, never put back into stock.', 'Un capo da rifare era fatto su un corpo: si scarta o si tiene in quarantena, non torna mai a magazzino.')
}

/**
 * Why the remake cannot be made to the revision named (null: it can): the revision the unit was made to, or the rider's newest
 * revision of the same garment type (a fitting's new measures).
 */
export function remakeProfileProblem(madeTo: { readonly id: string; readonly revision: number; readonly partyId: string; readonly riderName: string; readonly garmentType: string }, named: { readonly id: string; readonly revision: number; readonly partyId: string; readonly riderName: string; readonly garmentType: string }, newestRevision: number): string | null {
  if (named.id === madeTo.id) return null
  if (named.partyId !== madeTo.partyId || named.riderName !== madeTo.riderName || named.garmentType !== madeTo.garmentType) return said(`A remake is made to ${madeTo.riderName}'s ${madeTo.garmentType} measures: the version it was made to (${madeTo.revision}) or the newest.`, `Un rifacimento si fa sulle misure ${madeTo.garmentType} di ${madeTo.riderName}: la versione con cui era fatto (${madeTo.revision}) o la più nuova.`)
  if (named.revision !== newestRevision) return said(`Version ${named.revision} is not the newest (version ${newestRevision} is): remake to the version it was made to (${madeTo.revision}) or to the newest.`, `La versione ${named.revision} non è la più nuova (è la ${newestRevision}): rifai sulla versione con cui era fatto (${madeTo.revision}) o sulla più nuova.`)
  return null
}
