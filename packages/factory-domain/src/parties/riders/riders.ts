import { said } from '../../core/errors'
import type { PartyKind, PartyRole, PartyStatus } from '../rules'
import { isCustomer } from '../rules'

/**
 * Riders under a team or dealer (B-W2b-290; SAL-021; design sales.customers grid "Riders (people, W2b)", record › Overview
 * "Measurement profiles (riders, W2b)"), pure. A rider is a PERSON party (a customer: it may buy, and its measurement
 * profiles are its own) that rides for a team or is fitted through a dealer: factory-db's Party.teamPartyId (B-W2b-279).
 * W1 kept a rider as a contact of the team with a measurement profile; that stays as it is, and a rider record is now a
 * person of its own under the team.
 *
 *   rider   a PERSON party with the customer (or brand) role, not archived, not its own team
 *   team    an ORGANISATION with the customer or brand role, not archived, of the rider's company or tenant-wide; a party
 *           with riders stays an organisation (the database refuses a kind change; W1's PATCH answers 409 in words)
 */

export interface RiderFacts {
  readonly id: string
  readonly code: string
  readonly kind: PartyKind
  readonly roles: readonly PartyRole[]
  readonly status: PartyStatus
  readonly companyId: string | null
}

/** Why `rider` cannot ride for `team`, in words; null when it may. */
export function teamProblem(rider: RiderFacts, team: RiderFacts): string | null {
  if (rider.id === team.id) return said(`${rider.code} cannot ride for itself.`, `${rider.code} non può correre per se stesso.`)
  if (rider.kind !== 'PERSON') return said(`${rider.code} is an organisation: only a person rides for a team. Riders are people under a team or dealer.`, `${rider.code} è un’organizzazione: per una squadra corre solo una persona.`)
  if (!isCustomer(rider.roles)) return said(`${rider.code} is not a customer: give the rider the customer role first.`, `${rider.code} non è un cliente: prima dagli quel ruolo.`)
  if (rider.status === 'ARCHIVED') return said(`${rider.code} is archived: reactivate it first.`, `${rider.code} è archiviato: prima riattivalo.`)
  if (team.kind !== 'ORGANISATION') return said(`${team.code} is a person: a rider rides for a team or dealer, an organisation.`, `${team.code} è una persona: un pilota corre per una squadra o un rivenditore.`)
  if (!isCustomer(team.roles)) return said(`${team.code} is not a customer or a brand: a team or dealer buys from us.`, `${team.code} non è un cliente o un marchio: una squadra o un rivenditore compra da noi.`)
  if (team.status === 'ARCHIVED') return said(`${team.code} is archived: a rider is put under a team that is not archived.`, `${team.code} è archiviato: un pilota va in una squadra attiva.`)
  if (team.companyId !== null && rider.companyId !== team.companyId) return said(`${team.code} belongs to one of our companies and ${rider.code} to ${rider.companyId === null ? 'every company' : 'another'}: a rider rides for a team of its own company, or for one of every company.`, `${team.code} e ${rider.code} non sono della stessa azienda: un pilota corre per una squadra della sua azienda, o di tutte.`)
  return null
}
