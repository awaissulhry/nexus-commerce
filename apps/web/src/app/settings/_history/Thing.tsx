import { FileText, Package, Settings, ShoppingBag, Truck } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import s from './history.module.css'

const ICON = { product: Package, order: ShoppingBag, orders: ShoppingBag, shipment: Truck, purchaseOrder: FileText, inboundShipment: Package, settings: Settings, channels: Settings } as const
/** A thing by its photo (or a small picture of its kind), its name and one quiet line. */
export function Thing({ photo, title, detail, kind, href }: { photo: string | null; title: string; detail: string; kind: string; href?: string | null }) {
  const Icon = ICON[kind as keyof typeof ICON] ?? Package
  return (
    <span className={s.thing}>
      {photo ? <Thumbnail src={photo} alt="" /> : <span className={s.box}><Icon size={15} aria-hidden /></span>}
      <span className={s.two}>{href ? <Link href={href} className={s.link} title={title}>{title}</Link> : <b title={title}>{title}</b>}<small title={detail}>{detail}</small></span>
    </span>
  )
}
