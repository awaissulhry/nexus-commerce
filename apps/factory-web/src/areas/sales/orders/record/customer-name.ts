import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import type { Order } from '../api'

/**
 * owr-s2-37a step 1 (look round 6 C-name; prototype rec.js `custOf(o).name`: "Seed Racing") — the customer's SHORT name wherever the
 * office order page writes it: the trade name (owr-s2-30's additive `party.tradeName` on the order read), else the legal name; null
 * without a customer. ONE rule, the domain's (`partyNameOf`: B-4's band ref says the same) — never a copy of it here.
 */
export const customerNameOf = (order: Pick<Order, 'party'>): string | null => (order.party ? partyNameOf({ legalName: order.party.legalName, tradeName: order.party.tradeName ?? null }) : null)
