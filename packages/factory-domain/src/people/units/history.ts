import { READY_MADE_KINDS, type ReadyMadeKind } from './rules'

/**
 * The History tab of a unit and of a person (owb-ss5 step 5.2; design order-workflow-2026-11-25 § 5zb "Control: every change is one
 * line in the History of the unit and of the person, with who and when. Nothing is erased"; prototype org.js olog / orgHistory).
 * Pure: the API reads the AuditLog rows of the record (newest first, only the actions of the ALLOW-lists below — never a
 * hide-list: a new kind of row stays out until it is put here, as the order log's faces in sales/order-log/faces.ts) and the
 * names, and this file says each row's words (English and Italian) and ONE lucide icon. The office reads it only (people.view over the record).
 *
 * The words never name a customer (a unit's customers are counted, never named), never a figure about one person's work, and no
 * personal detail beyond what the profile shows (the name, the role, the language). Who: an office person by name, else
 * "Office"; a system row "System"; a floor row "Floor" (the floor never writes the structure).
 */

/** The audit actions of the units' commands (apps/factory-api modules/people/units): the command names, one per kind of change. */
export const UNIT_ACTIONS = {
  create: 'people.units.create',
  update: 'people.units.update',
  move: 'people.units.move',
  merge: 'people.units.merge',
  close: 'people.units.close',
  readyMade: 'people.units.readyMade',
} as const

/** A unit's history (Team rows): today's team commands and the units' commands. */
export const UNIT_HISTORY_ACTIONS: readonly string[] = Object.freeze([
  'people.createTeam',
  'people.updateTeam',
  'people.archiveTeam',
  'people.setTeamLead',
  'people.moveTeamMembers',
  'people.endMembership',
  ...Object.values(UNIT_ACTIONS),
])

/** A person's history (Employee rows): joining the register, role and language changes, loans, moves made by a merge or a ready-made structure. */
export const PERSON_HISTORY_ACTIONS: readonly string[] = Object.freeze([
  'people.createEmployee',
  'people.employeeFromWorker',
  'people.employeeFromUser',
  'people.updateEmployee',
  'people.lendToLine',
  'people.endLoan',
  'people.removeLoan',
  UNIT_ACTIONS.merge,
  UNIT_ACTIONS.readyMade,
  // owr-s3-fin3 (prototype org.js:328 personSkill: the History keeps "Can work in" from → to)
  'people.setDepartments',
])

/** The Team rows that name a person, shown on that person's history too (moves, the lead, a membership ended). */
export const PERSON_TEAM_ACTIONS: readonly string[] = Object.freeze(['people.moveTeamMembers', 'people.setTeamLead', 'people.endMembership'])

/** The ready-made structures as the owner reads them (org.js ORG_TPL). */
export const READY_MADE_NAMES: Readonly<Record<ReadyMadeKind, string>> = Object.freeze({
  OWNER_TEAMS: 'The owner and the teams',
  SUPERVISORS: 'With supervisors',
  GENERAL_MANAGER: 'With a general manager',
})
const READY_MADE_NAMES_IT: Readonly<Record<ReadyMadeKind, string>> = Object.freeze({
  OWNER_TEAMS: 'Il titolare e le squadre',
  SUPERVISORS: 'Con supervisori',
  GENERAL_MANAGER: 'Con un direttore generale',
})

/** One audit row as the history reads it. */
export interface HistoryAudit {
  readonly id: string
  readonly at: string
  readonly audience: string
  readonly actorId: string
  readonly action: string
  readonly recordType: string
  readonly recordId: string
  readonly before: unknown
  readonly after: unknown
}

/** The names the API looked up: office people (actor ids), employees, units (Team ids). */
export interface HistoryNames {
  readonly actors: ReadonlyMap<string, string>
  readonly employees: ReadonlyMap<string, string>
  readonly units: ReadonlyMap<string, string>
}

/** Whose history: a unit (its id and code) or a person (their employee id). */
export type HistorySubject = { readonly kind: 'UNIT'; readonly unitId: string; readonly unitCode: string } | { readonly kind: 'PERSON'; readonly employeeId: string }

/** A row of the History tab (the Shape of owb-ss5.md). */
export interface HistoryRow {
  readonly at: string
  readonly who: string
  /** The words and who, in English and in Italian: the page shows the reader's. */
  readonly words: string
  readonly wordsIt: string
  readonly whoIt: string
  readonly icon: string
}

/** The language a row is said in. */
type Lang = 'en' | 'it'
const sayIn = (lang: Lang) => (en: string, it: string): string => (lang === 'it' ? it : en)

type Json = Record<string, unknown>
const obj = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const dayOf = (value: unknown): string | null => (typeof value === 'string' && value.length >= 10 ? value.slice(0, 10) : null)
const readyMadeName = (value: unknown, lang: Lang): string =>
  typeof value === 'string' && (READY_MADE_KINDS as readonly string[]).includes(value) ? (lang === 'it' ? READY_MADE_NAMES_IT : READY_MADE_NAMES)[value as ReadyMadeKind] : sayIn(lang)('ready-made', 'pronta')

/** Who wrote a row, as the office reads it. */
export function whoOf(row: Pick<HistoryAudit, 'audience' | 'actorId'>, actors: ReadonlyMap<string, string>, lang: Lang = 'en'): string {
  const say = sayIn(lang)
  switch (row.audience) {
    case 'OFFICE':
      return actors.get(row.actorId) ?? say('Office', 'Ufficio')
    case 'SYSTEM':
      return say('System', 'Sistema')
    case 'FLOOR':
      return say('Floor', 'Reparto')
    default:
      return say('Portal', 'Portale')
  }
}

/** The words of the fields a profile change touched (people.units.update). */
const FIELD_WORDS: Readonly<Record<string, string>> = Object.freeze({
  kindWord: 'the kind',
  pictureKind: 'the picture',
  pictureIcon: 'the picture',
  pictureColour: 'the picture',
  about: 'what it does',
  standInEmployeeId: 'who stands in',
  standInUntil: 'who stands in',
  worksForPartyIds: 'the customers it works for',
  maxBaskets: 'baskets at one time',
  takesNewOrders: 'takes new orders',
  takesOrders: 'takes orders',
  lineId: 'the line',
})
const FIELD_WORDS_IT: Readonly<Record<string, string>> = Object.freeze({
  kindWord: 'il tipo',
  pictureKind: 'l’immagine',
  pictureIcon: 'l’immagine',
  pictureColour: 'l’immagine',
  about: 'che cosa fa',
  standInEmployeeId: 'chi sostituisce',
  standInUntil: 'chi sostituisce',
  worksForPartyIds: 'i clienti per cui lavora',
  maxBaskets: 'cesti insieme',
  takesNewOrders: 'prende nuovi ordini',
  takesOrders: 'prende ordini',
  lineId: 'la linea',
})

const movedWords = (from: string | null, to: string | null, lang: Lang): string =>
  sayIn(lang)(
    `${to === null ? 'Moved to the top' : `Moved under ${to}`} (was ${from === null ? 'at the top' : `under ${from}`})`,
    `${to === null ? 'Spostata in cima' : `Spostata sotto ${to}`} (prima ${from === null ? 'in cima' : `sotto ${from}`})`,
  )

/** The words and icon of a Team row (a unit's own history), or null when it says nothing (a save without a change). */
function unitWords(row: HistoryAudit, subject: Extract<HistorySubject, { kind: 'UNIT' }>, names: HistoryNames, lang: Lang): { words: string; icon: string } | null {
  const say = sayIn(lang)
  const before = obj(row.before)
  const after = obj(row.after)
  const person = (id: unknown): string | null => (typeof id === 'string' ? (names.employees.get(id) ?? null) : null)
  switch (row.action) {
    case 'people.createTeam':
      return { words: say('Made', 'Creata'), icon: 'plus' }
    case 'people.units.create':
      return { words: str(after.parentName) ? say(`Made under ${str(after.parentName)}`, `Creata sotto ${str(after.parentName)}`) : say('Made at the top', 'Creata in cima'), icon: 'plus' }
    case 'people.updateTeam':
    case 'people.units.update': {
      if (after.unchanged === true) return null
      const parts: string[] = []
      if (str(after.name) !== null && str(before.name) !== null) parts.push(`${say('the name', 'il nome')} (${str(before.name)} → ${str(after.name)})`)
      // In the profile window's order (the stored row is jsonb: its keys come back in no order of ours).
      for (const key of Object.keys(FIELD_WORDS).filter((field) => field in after)) {
        const word = (lang === 'it' ? FIELD_WORDS_IT : FIELD_WORDS)[key]
        if (key === 'standInEmployeeId') {
          const name = person(after.standInEmployeeId)
          const shown = `${say('who stands in', 'chi sostituisce')} (${name ?? say('nobody', 'nessuno')})`
          if (!parts.includes(shown)) parts.push(shown)
        } else if (word && !parts.includes(word) && !(key === 'standInUntil' && 'standInEmployeeId' in after)) parts.push(word)
      }
      if (parts.length === 0) return null
      return { words: `${say('Profile changed', 'Profilo cambiato')}: ${parts.join(', ')}`, icon: 'pencil' }
    }
    case 'people.archiveTeam':
    case 'people.units.close':
      return { words: say('Closed', 'Chiusa'), icon: 'archive' }
    case 'people.setTeamLead': {
      const from = person(before.leadEmployeeId)
      const to = person(after.leadEmployeeId)
      if ((before.leadEmployeeId ?? null) === (after.leadEmployeeId ?? null)) return null
      return { words: `${say('Leader', 'Chi guida')}: ${from ?? say('nobody', 'nessuno')} → ${to ?? say('nobody', 'nessuno')}`, icon: 'crown' }
    }
    case 'people.moveTeamMembers': {
      const moved = list(after.moved).map(obj)
      const into = moved.filter((entry) => entry.to === subject.unitCode).map((entry) => person(entry.employeeId) ?? say('a person', 'una persona'))
      const out = moved.filter((entry) => entry.from === subject.unitCode).map((entry) => person(entry.employeeId) ?? say('a person', 'una persona'))
      const parts = [...(into.length > 0 ? [`${say('Moved in', 'Arrivano')}: ${into.join(', ')}`] : []), ...(out.length > 0 ? [`${say('Moved out', 'Escono')}: ${out.join(', ')}`] : [])]
      return parts.length === 0 ? null : { words: parts.join(' · '), icon: 'arrow-right-left' }
    }
    case 'people.endMembership':
      return { words: say(`${person(before.employeeId) ?? 'A person'} left the unit`, `${person(before.employeeId) ?? 'Una persona'} ha lasciato l’unità`), icon: 'user-minus' }
    case 'people.units.move':
      return after.unchanged === true ? null : { words: movedWords(str(before.parentName), str(after.parentName), lang), icon: 'move' }
    case 'people.units.merge': {
      if (str(after.keptName) !== null) return { words: say(`Merged into ${str(after.keptName)}: closed`, `Unita a ${str(after.keptName)}: chiusa`), icon: 'merge' }
      const merged = list(after.merged).map((entry) => str(obj(entry).name) ?? say('a unit', 'un’unità'))
      const moved = [
        plural(num(after.people), say('person', 'persona'), say('people', 'persone')),
        plural(num(after.orders), say('open order', 'ordine aperto'), say('open orders', 'ordini aperti')),
        plural(num(after.units), say('unit', 'unità'), say('units', 'unità')),
      ]
      return { words: say(`${merged.join(', ')} became one with it: ${moved.join(', ')} moved here`, `${merged.join(', ')}: ora è una cosa sola con questa. Arrivano qui: ${moved.join(', ')}`), icon: 'merge' }
    }
    case 'people.units.readyMade': {
      const name = readyMadeName(after.kind, lang)
      const place = str(after.to) ? say(`under ${str(after.to)}`, `sotto ${str(after.to)}`) : say('at the top', 'in cima')
      switch (after.change) {
        case 'MAKE':
          return { words: say(`Made by the ready-made structure “${name}”, ${place}`, `Creata dalla struttura pronta «${name}», ${place}`), icon: 'layers' }
        case 'REOPEN':
          return { words: say(`Opened again by the ready-made structure “${name}”, ${place}`, `Riaperta dalla struttura pronta «${name}», ${place}`), icon: 'layers' }
        case 'MOVE':
          return { words: `${movedWords(str(before.parentName), str(after.to), lang)} ${say(`by the ready-made structure “${name}”`, `dalla struttura pronta «${name}»`)}`, icon: 'layers' }
        case 'CLOSE':
          return { words: say(`Closed by the ready-made structure “${name}”`, `Chiusa dalla struttura pronta «${name}»`), icon: 'layers' }
        default:
          return null
      }
    }
    default:
      return null
  }
}

/** The words and icon of a row on a person's history (their Employee rows and the Team rows that name them), or null. */
function personWords(row: HistoryAudit, subject: Extract<HistorySubject, { kind: 'PERSON' }>, names: HistoryNames, lang: Lang): { words: string; icon: string } | null {
  const say = sayIn(lang)
  const before = obj(row.before)
  const after = obj(row.after)
  const me = subject.employeeId
  const unit = names.units.get(row.recordId) ?? say('a unit', 'un’unità')
  switch (row.action) {
    case 'people.createEmployee':
    case 'people.employeeFromWorker':
    case 'people.employeeFromUser':
      return { words: say('Added to the people register', 'Aggiunta al registro delle persone'), icon: 'user-plus' }
    case 'people.updateEmployee': {
      if (after.unchanged === true) return null
      const parts: string[] = []
      if ((before.jobRole ?? null) !== (after.jobRole ?? null)) parts.push(`${say('Role', 'Ruolo')}: ${str(before.jobRole) ?? say('none', 'nessuno')} → ${str(after.jobRole) ?? say('none', 'nessuno')}`)
      if ((before.locale ?? null) !== (after.locale ?? null)) parts.push(`${say('Reads and speaks', 'Legge e parla')}: ${str(before.locale) ?? '—'} → ${str(after.locale) ?? '—'}`)
      if (before.firstName !== after.firstName || before.lastName !== after.lastName || before.displayName !== after.displayName) parts.push(say('Name changed', 'Nome cambiato'))
      if ((before.siteId ?? null) !== (after.siteId ?? null)) parts.push(say('Moved to another site', 'Spostata in un altro stabilimento'))
      return { words: parts.length > 0 ? parts.join(' · ') : say('Record changed', 'Scheda cambiata'), icon: 'pencil' }
    }
    case 'people.lendToLine': {
      const until = dayOf(after.endsAt)
      return { words: until ? say(`Lent to another line until ${until}`, `Prestata a un’altra linea fino al ${until}`) : say('Lent to another line', 'Prestata a un’altra linea'), icon: 'handshake' }
    }
    case 'people.endLoan':
      return { words: say('A loan ended early', 'Un prestito è finito prima'), icon: 'clock' }
    case 'people.removeLoan':
      return { words: say('A planned loan was taken back', 'Un prestito previsto è stato ritirato'), icon: 'undo-2' }
    // owr-s3-fin3 (prototype org.js:328: `olog({ note:'Can work in', from, to })`, "No department" when none)
    case 'people.setDepartments': {
      if (after.unchanged === true) return null
      const words = (value: unknown) => list(value).map(str).filter((name): name is string => name !== null).join(', ') || say('No department', 'Nessun reparto')
      return { words: `${say('Can work in', 'Può lavorare in')}: ${words(before.departments)} → ${words(after.departments)}`, icon: 'layers' }
    }
    case 'people.units.merge': {
      const to = str(obj(after.to).name) ?? say('the kept unit', 'l’unità rimasta')
      const from = str(obj(after.from).name)
      return { words: say(
          `Moved to ${to} (the units were merged${from ? `; was in ${from}${after.wasLeader === true ? ', its leader' : ''}` : ''})`,
          `Spostata in ${to} (le unità sono diventate una${from ? `; prima in ${from}${after.wasLeader === true ? ', che guidava' : ''}` : ''})`,
        ), icon: 'merge' }
    }
    case 'people.units.readyMade': {
      const from = str(obj(after.from).name) ?? say('a unit', 'un’unità')
      return { words: say(
          `Taken out of ${from}: waits in “In no unit yet” (ready-made structure “${readyMadeName(after.kind, lang)}”)`,
          `Tolta da ${from}: aspetta in «Ancora in nessuna unità» (struttura pronta «${readyMadeName(after.kind, lang)}»)`,
        ), icon: 'user-minus' }
    }
    case 'people.moveTeamMembers': {
      const mine = list(after.moved).map(obj).find((entry) => entry.employeeId === me)
      if (!mine) return null
      const from = str(mine.from)
      const to = str(mine.to)
      if (from === null && to === null) return null
      const words = from === null ? say(`Moved into team ${to}`, `Arriva nella squadra ${to}`) : to === null ? say(`Taken out of team ${from}`, `Tolta dalla squadra ${from}`) : say(`Moved from team ${from} to team ${to}`, `Passa dalla squadra ${from} alla squadra ${to}`)
      return { words, icon: 'arrow-right-left' }
    }
    case 'people.setTeamLead':
      if (after.leadEmployeeId === me && before.leadEmployeeId !== me) return { words: say(`Leads ${unit}`, `Guida ${unit}`), icon: 'crown' }
      if (before.leadEmployeeId === me && after.leadEmployeeId !== me) return { words: say(`No longer leads ${unit}`, `Non guida più ${unit}`), icon: 'crown' }
      return null
    case 'people.endMembership':
      return before.employeeId === me ? { words: say(`Left ${unit}`, `Ha lasciato ${unit}`), icon: 'user-minus' } : null
    default:
      return null
  }
}

/** The rows of a history, newest first as read (a row that says nothing is left out). */
export function historyRows(rows: readonly HistoryAudit[], subject: HistorySubject, names: HistoryNames): HistoryRow[] {
  return rows.flatMap((row) => {
    const face = (lang: Lang) => (subject.kind === 'UNIT' ? unitWords(row, subject, names, lang) : personWords(row, subject, names, lang))
    const [en, it] = [face('en'), face('it')]
    return en && it ? [{ at: row.at, who: whoOf(row, names.actors), whoIt: whoOf(row, names.actors, 'it'), words: en.words, wordsIt: it.words, icon: en.icon }] : []
  })
}
