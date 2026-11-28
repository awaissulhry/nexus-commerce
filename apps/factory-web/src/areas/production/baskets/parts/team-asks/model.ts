import type { TeamAsk } from '../../api'

/**
 * owb-fl-lm4 (design prototype teams.js teamsPage reqHTML) — the office's line "Asked by a team leader", pure: the rows to draw (the
 * open asks, oldest first, as the API sends them) and whether the section is drawn at all (the prototype draws it only while an ask
 * is open). Done only where the reader may say it (`canDone`: production.calls.answer at the call's site): no dead button.
 */

/** The section is drawn only while there is an ask (never an empty "Asked by a team leader"). */
export const showsTeamAsks = (asks: readonly TeamAsk[] | null): boolean => asks !== null && asks.length > 0

/** The team's picture as the people-picture parts take it (letters, or an icon, on a tone). */
export const teamPictureSourceOf = (team: TeamAsk['team']) => ({ name: team.name, who: 'team' as const, kind: team.pictureKind ?? null, icon: team.pictureIcon ?? null, colour: team.pictureColour ?? null })
