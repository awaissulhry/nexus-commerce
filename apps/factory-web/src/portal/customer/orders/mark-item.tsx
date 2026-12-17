import { Mail, MailOpen } from 'lucide-react'
import type { MenuItemDef } from '@nexus/ui/components'
import type { PortalOrderPageModel } from './use-order-page'

/** N15 (owner round 2026-12-17, Session 3): "Mark as not read" / "Mark as read" in an order's ⋯ — only where no message card holds it. */
export const markMenuItem = (page: Pick<PortalOrderPageModel, 'mark' | 'unread'>, t: (key: string) => string): MenuItemDef => ({
  id: 'mark',
  label: t(page.unread ? 'mark.read' : 'mark.unread'),
  icon: page.unread ? <MailOpen size={15} aria-hidden /> : <Mail size={15} aria-hidden />,
  onSelect: () => page.mark?.(!page.unread),
})
