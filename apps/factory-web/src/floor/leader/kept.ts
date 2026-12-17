import type { BasketTeam } from '../basket/api'

/**
 * S5 N25 (owner round 2026-12-17: "Start for and Done for work with no network") — ONE kept team read per team leader on this phone, in
 * page memory only, as the worker's home (basket/home/kept.ts): with no network the leader's home draws the last team read for THIS
 * person on this visit and says when it was read, so a person can still be opened and their work started or finished (kept in the
 * phone's queue). Giving and taking back wait for the network. Never another person's; nothing is written to the device's storage.
 */
let kept: { readonly person: string; readonly team: BasketTeam; readonly at: number } | null = null

export function keepTeam(person: string, team: BasketTeam, at: number): void {
  kept = { person, team, at }
}

export const keptTeamOf = (person: string | null): { readonly team: BasketTeam; readonly at: number } | null => (person !== null && kept?.person === person ? { team: kept.team, at: kept.at } : null)
