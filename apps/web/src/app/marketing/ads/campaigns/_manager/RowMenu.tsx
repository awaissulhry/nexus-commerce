'use client'

/** One menu for the whole list, standing on the ⋯ that was pressed. A menu per line would be 50 components more. */
import { useEffect } from 'react'
import { Menu, type MenuItemDef } from '@/design-system/components'

export interface MenuAt<R> { row: R; at: DOMRect; el: HTMLElement }

export function RowMenu({ at, el, name, items, onNavigate, onClose }: { at: DOMRect; el: HTMLElement; name: string; items: MenuItemDef[]; onNavigate: (href: string) => void; onClose: () => void }) {
  // When the button under it moves away, it closes. (The last event of a scroll that is over does not move it.)
  useEffect(() => {
    const off = () => { const now = el.getBoundingClientRect(); if (Math.abs(now.top - at.top) > 2 || Math.abs(now.left - at.left) > 2) onClose() }
    window.addEventListener('scroll', off, true); window.addEventListener('resize', off)
    return () => { window.removeEventListener('scroll', off, true); window.removeEventListener('resize', off) }
  }, [onClose, el, at])
  // First the menu goes, then the keyboard is back on the button: a window that opens next takes it from there and gives it
  // back when it closes.
  const close = (then?: () => void) => { onClose(); window.setTimeout(() => { if (el.isConnected) el.focus({ preventScroll: true }); then?.() }, 0) }
  return (
    <div className="am-menu-at" style={{ left: at.left, top: at.top, width: at.width, height: at.height }}>
      <Menu open onOpenChange={(o) => { if (!o) close() }} align="right" label={<span aria-hidden />} triggerProps={{ 'aria-label': `More for ${name}`, className: 'am-menu-btn' }} items={items.map((i) => ({ ...i, ...(i.onSelect ? { onSelect: () => close(i.onSelect) } : {}) }))}
        onNavigate={(e, i) => { if (i.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onClose(); onNavigate(i.href!) }} />
    </div>
  )
}
