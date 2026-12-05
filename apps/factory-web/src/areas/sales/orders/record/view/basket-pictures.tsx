import type { ReactNode } from 'react'
import { DeptPictures } from '../../../../../lib/department/view/DeptStrip' // owr-s2-where-tiles: the baskets' pictures, both doors
import type { OrderRecordModel } from '../record-model'

/**
 * owr-s2-where (prototype ui.js:73 deptStrip: `here.slice(0, 4).map((b) => basketPic(b, 30))`) — the pictures of the baskets in ONE
 * department, from S5's board cards (each card's `picture`: the order's picture as the reader may see it); a basket with none draws a quiet
 * garment tile. None in the department: undefined (the tile says its "—"). owr-s2-tiles: Overview's Where it is now AND Production now
 * (P rec.js:438 deptStrip, the same tiles on both tabs).
 */
export function basketPicturesOf(baskets: NonNullable<OrderRecordModel['flow']>['baskets'], deptNo: number): ReactNode | undefined {
  const here = (baskets ?? []).filter((basket) => basket.dept?.no === deptNo).slice(0, 4)
  if (here.length === 0) return undefined
  return <DeptPictures pictures={here.map((basket) => ({ key: basket.card.bundleId, src: (basket.card as { readonly picture?: { readonly src?: string | null } | null }).picture?.src ?? null }))} />
}
