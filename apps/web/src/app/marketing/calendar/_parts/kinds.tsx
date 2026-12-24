/** The kinds of dates: always the icon, the colour AND the word. The colours stand in `kinds.module.css`. */
import { BadgePercent, Bell, CalendarHeart, Image as ImageIcon, Landmark, Megaphone, PackageOpen, PlaneTakeoff, ShoppingCart, StickyNote, Tag, Truck, type LucideIcon } from 'lucide-react'
import type { Kind } from '../_lib/answers'

export interface KindInfo { id: Kind; label: string; one: string; icon: LucideIcon; from: string }
export const KINDS: KindInfo[] = [
  { id: 'sale', label: 'Sales', one: 'Sale', icon: BadgePercent, from: 'Pricing' },
  { id: 'price', label: 'Price changes', one: 'Price change', icon: Tag, from: 'Pricing' },
  { id: 'order', label: 'Order by', one: 'Order by', icon: ShoppingCart, from: 'Replenishment' },
  { id: 'arrive', label: 'Goods arrive', one: 'Goods arrive', icon: PackageOpen, from: 'Purchase orders' },
  { id: 'amazon', label: 'To Amazon', one: 'To Amazon', icon: PlaneTakeoff, from: 'Outbound' },
  { id: 'carrier', label: 'Carriers', one: 'Carrier', icon: Truck, from: 'Outbound' },
  { id: 'event', label: 'Events', one: 'Event', icon: CalendarHeart, from: 'The event list and public dates' },
  { id: 'ads', label: 'Ads', one: 'Ads', icon: Megaphone, from: 'Ads' },
  { id: 'content', label: 'Content', one: 'Content', icon: ImageIcon, from: 'Products' },
  { id: 'tax', label: 'Tax', one: 'Tax', icon: Landmark, from: 'The tax calendar' },
  { id: 'reminder', label: 'Reminders', one: 'Reminder', icon: Bell, from: 'This page and Suppliers' },
  { id: 'note', label: 'Notes', one: 'Note', icon: StickyNote, from: 'This page' },
]
export const kindOf = (id: Kind) => KINDS.find((k) => k.id === id)!
