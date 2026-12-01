import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'

/**
 * A customer as an order read names it: its legal name — `legalName` (the order page's read) or `name` (the orders sheet's row) — and
 * its trade name when it has one (owr-s2-30 / owr-s2-37b: additive, null or absent in an older answer).
 */
export type NamedParty = { readonly tradeName?: string | null } & ({ readonly legalName: string } | { readonly name: string })

/**
 * owr-s2-37a (look round 6 C-name; prototype `custOf(o).name`: "Seed Racing") — the customer's SHORT name wherever the office writes it:
 * the trade name, else the legal name. ONE rule for the orders sheet (owr-s2-37b: the Customer column, the phone cards, the List, the
 * customer-asks window), the order page (its band, Order facts, Linked records, the Changes tab, M-59's chip, Money) — and it is the
 * domain's own (`partyNameOf`: the chat says the same), never a copy. A blank trade name is no name.
 */
export const customerNameOf = (party: NamedParty): string => partyNameOf({ legalName: 'legalName' in party ? party.legalName : party.name, tradeName: party.tradeName ?? null })
