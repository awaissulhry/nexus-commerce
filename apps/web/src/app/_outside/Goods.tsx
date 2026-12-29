import type { BuyerWords } from './buyerWords'
import s from './outside.module.css'

export interface PageGoods { name: string; size: string | null; quantity: number; image: string | null }

/** What was bought, one line for each: photo, name, size, how many. */
export function Goods({ goods, w }: { goods: readonly PageGoods[]; w: BuyerWords }) {
  return goods.map((item, i) => (
    <div className={s.item} key={i}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the shop's own photo, from its own address */}
      {item.image ? <img className={s.picture} src={item.image} alt="" loading="lazy" /> : <span className={s.picture} aria-hidden />}
      <span><b>{item.name}</b><small>{[item.size && `${w.parcel.size} ${item.size}`, `${item.quantity} ×`].filter(Boolean).join(' · ')}</small></span>
    </div>
  ))
}
