/**
 * "It is ours": a garment that came back and was never sold to this customer. One question comes first: where does the app say that it is NOW? It is
 * asked in the preview and again in the press.
 *
 *   sold to them               not ours: the row is linked to that order
 *   sold to somebody else      not ours either
 *   packed for somebody        out of that box first
 *   released, on a shelf       no new piece: it moves from the shelf to quarantine
 *   released, on no shelf      the stock never counted it: it comes in, into quarantine
 *   made (never passed), void  into quarantine
 *   only a code is known       the person says if the stock counts it already
 *
 * Quarantine is the one way in, and Quality says the rest. One number is one garment, and it is taken back once until Quality said that it is good.
 */
export const OURS_REFUSALS = ['UNKNOWN', 'WHICH', 'SOLD_ROW', 'SAMPLE', 'ONE_NUMBER', 'SOLD_TO_THEM', 'SOLD_TO_OTHER', 'PACKED', 'TAKEN', 'NO_ITEM', 'COUNTED', 'NOT_ON_SHELF', 'OTHER_SITE'] as const
export type OursRefusal = (typeof OURS_REFUSALS)[number]

/** SHELF: from its shelf to quarantine, no new piece. NEW: the stock does not count it: it comes into quarantine. */
export type OursWay = 'SHELF' | 'NEW'

/** What the app knows of a garment by its number. */
export interface NumberFacts {
  readonly number: string
  readonly state: 'MADE' | 'RELEASED' | 'SHIPPED' | 'VOID'
  /** Made for no order: the stock of finished garments does not count samples. */
  readonly sample: boolean
  /** SHIPPED: to this customer? `order`: the order it left on, for who may see it. */
  readonly sent: { readonly toThem: boolean; readonly order: string | null } | null
  /** RELEASED and in a box of a shipment that has not left; its number for who may see it. */
  readonly packed: { readonly shipment: string | null } | null
  /** Taken back already, and Quality has not said since that it is good; the return's number for who may see it. */
  readonly waits: { readonly returnNumber: string | null } | null
  /** Its work order has garments of this size in the finished goods. */
  readonly inStock: boolean
}

export interface OursFacts {
  readonly pieces: number
  /** The number, when it stands on the label; null: only an item code or a barcode. */
  readonly byNumber: NumberFacts | null
  /** The answer to "Does the stock count it already?" (null: not said, or not asked). */
  readonly counted: boolean | null
  /** The pieces of this colour and size on the shelves of the finished goods, where the return is; `elsewhere`: at another site. */
  readonly onShelves: number
  readonly elsewhere: number
  readonly hasItemCode: boolean
}

export interface OursAnswer {
  readonly way: OursWay | null
  readonly refusal: OursRefusal | null
  /** NEW: the piece counts as one that its work order brought into stock (nobody reported it finished). */
  readonly forWorkOrder: boolean
  /** The person is asked "Does the stock count it already?": only a code is known, or such garments lie at another site only. */
  readonly asks?: boolean | undefined
}

const no = (refusal: OursRefusal): OursAnswer => ({ way: null, refusal, forWorkOrder: false })

export function oursAnswer(facts: OursFacts): OursAnswer {
  const garment = facts.byNumber
  if (garment) {
    if (garment.sample) return no('SAMPLE')
    if (garment.state === 'SHIPPED') return no(garment.sent?.toThem ? 'SOLD_TO_THEM' : 'SOLD_TO_OTHER')
    if (garment.packed) return no('PACKED')
    if (garment.waits) return no('TAKEN')
    if (facts.pieces !== 1) return no('ONE_NUMBER')
    if (!facts.hasItemCode) return no('NO_ITEM')
    if (garment.state === 'RELEASED' && garment.inStock) {
      if (facts.onShelves > 0) return { way: 'SHELF', refusal: null, forWorkOrder: false }
      if (facts.elsewhere === 0) return { way: 'NEW', refusal: null, forWorkOrder: false }
      // None lies here, and some lie at another site: is it one of those, or did a count here take it off when it was missing?
      if (facts.counted === null) return { ...no('COUNTED'), asks: true }
      return facts.counted ? { ...no('OTHER_SITE'), asks: true } : { way: 'NEW', refusal: null, forWorkOrder: false, asks: true }
    }
    return { way: 'NEW', refusal: null, forWorkOrder: garment.state !== 'VOID' }
  }
  if (!facts.hasItemCode) return no('NO_ITEM')
  if (facts.counted === null) return { ...no('COUNTED'), asks: true }
  if (!facts.counted) return { way: 'NEW', refusal: null, forWorkOrder: false, asks: true }
  return facts.onShelves >= facts.pieces ? { way: 'SHELF', refusal: null, forWorkOrder: false, asks: true } : { ...no('NOT_ON_SHELF'), asks: true }
}

export interface OursNames {
  readonly label: string
  readonly pieces: number
  readonly onShelves: number
  readonly order: string | null
  readonly shipment: string | null
  readonly returnNumber: string | null
}

/** The refusal in words that say what to do. */
export function oursWords(refusal: OursRefusal, names: OursNames): string {
  switch (refusal) {
    case 'UNKNOWN':
      return 'No garment of ours has this number or code. Look at its label once more.'
    case 'WHICH':
      return 'Say which garment it is: its number, or the code on its label.'
    case 'SOLD_ROW':
      return 'This was sold to them: credit, repair, replace it or send it back.'
    case 'SAMPLE':
      return `${names.label} is a sample made for no order: the stock does not count it. Put it back with the samples, and decide "Scrap" here: no money moves.`
    case 'ONE_NUMBER':
      return `One number is one garment, and ${names.pieces} came on this row: name the item code instead.`
    case 'SOLD_TO_THEM':
      return `${names.label} was sold to them${names.order ? ` on order ${names.order}` : ''}: link this row to that order.`
    case 'SOLD_TO_OTHER':
      return `${names.label} went to another customer${names.order ? ` on order ${names.order}` : ''}: it is theirs, not ours. It goes to its owner by hand; decide "Scrap" here: no money moves.`
    case 'PACKED':
      return `${names.label} is packed${names.shipment ? ` on shipment ${names.shipment}` : ' for a customer'}: take it out of that box first, or read its number once more.`
    case 'TAKEN':
      return `${names.label} was taken back${names.returnNumber ? ` on return ${names.returnNumber}` : ''} already, and it waits for Quality.`
    case 'NO_ITEM':
      return 'This colour and size has no item code yet, so the stock cannot take it: who looks after the products makes its sizes first.'
    case 'COUNTED':
      return 'Does the stock count it already? Say yes or no.'
    case 'NOT_ON_SHELF':
      return `The shelves of the finished goods hold ${names.onShelves} of it, and ${names.pieces} came back: the stock does not count them.`
    case 'OTHER_SITE':
      return `The stock counts ${names.label} at another site: the warehouse there sends it here in the books first (a transfer), then decide.`
  }
}
