'use client'

import type { ReactNode } from 'react'
import { MessageCard } from '../../../../lib/order-message/view/MessageCard'
import type { PortalOrderPageModel } from '../use-order-page'
import { Section } from './sections'

/**
 * N32 (owner round 2026-12-17, Session 3; pictures 04–06) — "Your message" right under "Where your order is": the ONE message card
 * (lib/order-message) in the portal's own section, on the order's page and on a Draft / Sent order's. No message: no card.
 */
export function MessageLook({ page }: { readonly page: Pick<PortalOrderPageModel, 'message'> | null | undefined }): ReactNode {
  if (!page) return null
  return (
    <MessageCard
      model={page.message.model}
      actions={page.message.actions}
      frame={({ title, icon, tag, info, children }) => (
        <Section id="message" title={title} icon={icon} tone="blue" info={info} buttons={tag ? [<span key="tag">{tag}</span>] : []}>
          {children}
        </Section>
      )}
    />
  )
}
