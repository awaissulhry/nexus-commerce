import type { CallRefusal } from '../calls/rules'

/**
 * The team leader's Team card writes (owb- order workflow, S5 LM round, owb-fl-lm4; lead 88's yes, LF/shared-asks.md 18:30; design
 * prototype teams.js leaderTeamCard, teamNeedModal, teamShort, teamAsk, teamsPage "Asked by a team leader"), pure. apps/factory-api
 * applies them (modules/production/baskets/team-day.ts):
 *
 *   - People missing today: a NUMBER of the team for the site's business day, 0 to 9, set by the team's own leader (floor.lead) with
 *     − / +. Never a name: who is missing is not told, only how many. Shown in place of the counted number (members not signed in)
 *     once the leader set it that day.
 *   - Ask the office for help: ONE tap, three kinds (more people today, another team for an order, too much work this week), sent as a
 *     help call of a type by code (no enum change, like PAPER): TEAM_PEOPLE, TEAM_OTHER_TEAM, TEAM_LESS_WORK. The office (the production
 *     manager) is told at once: these types never wait for the 10-minute escalation and are never a tile of a station's help screen.
 *     One open ask per team: a second while one is open is told "The office is told." Done on the office's Teams page closes it.
 *
 * Nothing here names or measures a person.
 */

const refusal = (code: string, message: string, fix: string): CallRefusal => Object.freeze({ code, message, fix })

// ---- people missing today -----------------------------------------------------------------------------------------------------

/** The leader's number: 0 (nobody missing) to 9 (the − is held at 0, the + at 9). */
export const TEAM_MISSING_LIMITS = Object.freeze({ min: 0, max: 9 })

export const isTeamMissing = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= TEAM_MISSING_LIMITS.min && value <= TEAM_MISSING_LIMITS.max

/** One step of − or + from `current`, held inside 0 to 9. */
export function missingStep(current: number, step: -1 | 1): number {
  const from = isTeamMissing(current) ? current : Math.min(TEAM_MISSING_LIMITS.max, Math.max(TEAM_MISSING_LIMITS.min, Math.round(Number(current) || 0)))
  return Math.min(TEAM_MISSING_LIMITS.max, Math.max(TEAM_MISSING_LIMITS.min, from + step))
}

/** The number the Team card shows: the leader's for today when set, else today's counted one (members not signed in now). */
export function missingShown(set: number | null | undefined, counted: number): { readonly missing: number; readonly missingSet: boolean } {
  return set === null || set === undefined ? { missing: counted, missingSet: false } : { missing: set, missingSet: true }
}

// ---- ask the office for help --------------------------------------------------------------------------------------------------

/** The three asks of the window, in the design's order. */
export const TEAM_ASK_KINDS = ['PEOPLE', 'TEAM', 'LESS'] as const
export type TeamAskKind = (typeof TEAM_ASK_KINDS)[number]

/** The help-call type code of each ask (the HELP_CALL reason list names them; seeded on every site). */
export const TEAM_ASK_CODE: Readonly<Record<TeamAskKind, string>> = Object.freeze({ PEOPLE: 'TEAM_PEOPLE', TEAM: 'TEAM_OTHER_TEAM', LESS: 'TEAM_LESS_WORK' })

export const TEAM_ASK_CODES = Object.freeze(TEAM_ASK_KINDS.map((kind) => TEAM_ASK_CODE[kind])) as readonly string[]

export const isTeamAskKind = (value: unknown): value is TeamAskKind => (TEAM_ASK_KINDS as readonly unknown[]).includes(value)
export const isTeamAskCode = (code: unknown): boolean => TEAM_ASK_CODES.includes(code as string)

/** The ask a help-call type code is, or null (any other call type). */
export function teamAskKindOf(code: string): TeamAskKind | null {
  return TEAM_ASK_KINDS.find((kind) => TEAM_ASK_CODE[kind] === code) ?? null
}

/** The office's words of each ask (teams.js KIND: "<Team> asks: more people today"). */
export const TEAM_ASK_WORDS: Readonly<Record<TeamAskKind, string>> = Object.freeze({
  PEOPLE: 'more people today',
  TEAM: 'another team for an order',
  LESS: 'less work this week: it is too much',
})

// ---- refusals (a 409 with words, as a help call's) ------------------------------------------------------------------------------

export const TEAM_DAY_REFUSALS = Object.freeze({
  /** The signed-in worker leads no active team at the device's site today. */
  NO_TEAM: refusal('NO_TEAM', 'You lead no team at this site.', 'The office sets the teams: ask the production manager.'),
  /** The team has an open ask: one at a time, until the office says Done. */
  ASK_OPEN: refusal('ASK_OPEN', 'The office is told.', 'Wait for the office: it marks the ask done.'),
  /** The site has no help-call type of this ask (switched off, or never added). */
  ASK_TYPE_MISSING: refusal('ASK_TYPE_MISSING', 'This site cannot take this ask yet. Ask the office to add it (Floor rules & codes › Help-call routing).', 'Tell the production manager in person meanwhile.'),
  /** A help call of a team ask is sent from the Team card only, never from a station's help screen. */
  NOT_A_STATION_CALL: refusal('NOT_A_STATION_CALL', 'This ask is sent from the team card.', "Open your team's home and tap Ask the office for help."),
} satisfies Record<string, CallRefusal>)
