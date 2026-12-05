'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { lifeChipOf } from '../../../../../lib/order-cells/model'
import { useCellWords } from '../../../../../lib/order-cells/words'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import type { OrderRow } from '../product-model'
import { useProductWords } from '../product-words'

/**
 * owr-s5-f5a (PRODUCTS rows 7 + 9; design prototype prod.js:80 = mat.js:60 `linkrow`: `orderPic(o, 28)`, `<b>num</b> · subject`,
 * `<small>lifeWords</small>`, › → the order's Lines) — the ONE order row of Overview › Where it is used and Materials › Open orders need:
 *
 *   picture  the ORDER's own (owr-s4-f11 W6 left it to this step): the ONE picture part (lib/record-picture RecordPicture — the order's
 *            chosen picture, else its first line's design picture, through the walled batch read the container gives: `pictures`);
 *            without that read (the design index, a test) the product's main picture, as before.
 *   words    "number · subject" (owr-s4-f11 W6: no subject → its customer); a draft has no number yet ("Draft"); under it the life word
 *            and the pieces of this product.
 *   door     the order's Lines (a Draft / Sent order: its page's Lines) — only for a person who may open orders (`href`).
 *
 * Draws its rows; fetches nothing.
 */
export function OrderLinkRows({ rows, pictures, productPicture }: { rows: readonly OrderRow[]; pictures?: ReadPictures | null; productPicture?: string | null }) {
  const { t } = useProductWords()
  const words = useCellWords()
  const lifeWords = (life: OrderRow['life']) => {
    const word = lifeChipOf({ life }).word
    return words.life(word.key, word.params)
  }
  return (
    <ul className="fw-pd-rows">
      {rows.map((row) => {
        const number = row.number ?? t('overview.used.draft')
        const inner = (
          <>
            {pictures ? (
              <RecordPicture source={row.kind === 'ORDER' ? 'order' : 'portalOrder'} recordId={row.id} number={number} size="log" read={pictures} />
            ) : productPicture ? (
              <img className="fw-pd-rowpic" src={productPicture} alt="" />
            ) : (
              <span className="fw-pd-rowpic" aria-hidden />
            )}
            <span className="fw-pd-rowtext">
              <span>
                <b>{number}</b> · {row.subject ?? row.customer ?? t('overview.used.noCustomer')}
              </span>
              <span className="fw-pd-rowsub">
                {lifeWords(row.life)} · {t('overview.used.pieces', { count: row.pieces })}
              </span>
            </span>
            {row.href ? <ChevronRight size={16} aria-hidden /> : null}
          </>
        )
        return (
          <li key={row.key}>
            {row.href ? (
              <Link className="fw-pd-row" href={row.href}>
                {inner}
              </Link>
            ) : (
              <span className="fw-pd-row">{inner}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
