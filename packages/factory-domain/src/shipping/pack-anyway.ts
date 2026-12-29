import type { CheckResult } from '../core/overrides'
import type { PackParcel, TransportBy } from './shipments'

/**
 * owr-ov-d (BLOCKS D26): our van (SENDER) or the customer's own collection (RECIPIENT) is packed without every parcel weighed —
 * a WARNING passed with a reason (PACK_WITHOUT_WEIGHTS). A carrier's parcels are always weighed (its label is bought for the
 * weight); a DDT still needs every parcel weighed (D35, the accountant's answer). The …_order_page_guards shipment guard holds
 * the same (factory_shipment_guard, redefined by …_owr_ov_d_overrides_guards).
 */
export const PACK_WITHOUT_WEIGHTS = 'PACK_WITHOUT_WEIGHTS'

const HOW: Readonly<Partial<Record<TransportBy, string>>> = Object.freeze({ SENDER: 'our van', RECIPIENT: "the customer's own collection" })

const HOW_IT: Readonly<Partial<Record<TransportBy, string>>> = Object.freeze({ SENDER: 'il nostro furgone', RECIPIENT: 'il ritiro del cliente' })

/** The warning (null: every parcel weighed, or a carrier's shipment: then packingProblems keeps the stop). */
export function weightsCheck(parcels: readonly Pick<PackParcel, 'seq' | 'grossWeightKg'>[], transportBy: TransportBy): CheckResult | null {
  const how = HOW[transportBy]
  const unweighed = [...parcels].sort((a, b) => a.seq - b.seq).filter((parcel) => parcel.grossWeightKg === null).map((parcel) => parcel.seq)
  if (how === undefined || unweighed.length === 0) return null
  return {
    code: PACK_WITHOUT_WEIGHTS,
    words: `Parcel ${unweighed.join(', ')} not weighed: packed for ${how} without every parcel weighed. A DDT still needs every parcel weighed.`,
    said: {
      en: `Parcel ${unweighed.join(', ')} not weighed: packed for ${how} without every parcel weighed. A DDT still needs every parcel weighed.`,
      it: `${unweighed.length === 1 ? 'Il collo' : 'I colli'} ${unweighed.join(', ')} non ${unweighed.length === 1 ? 'è pesato' : 'sono pesati'}: si imballa per ${HOW_IT[transportBy]} senza il peso di ogni collo. Per il DDT serve ancora il peso di ogni collo.`,
    },
    overridable: true,
  }
}
