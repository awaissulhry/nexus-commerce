'use client'

/** One menu for the whole list, standing on the ⋯ that was pressed. A menu per line would be 50 components more. */
import { useEffect, useState } from 'react'
import { Menu, type MenuItemDef } from '@/design-system/components'

export interface MenuAt<R> { row: R; at: DOMRect; el: HTMLElement }

export function RowMenu({ at, el, name, items, onNavigate, onClose }: { at: DOMRect; el: HTMLElement; name: string; items: MenuItemDef[]; onNavigate: (href: string) => void; onClose: () => void }) {
  // It stays on its button when the page scrolls (to show its first line, the browser scrolls by itself), and goes when the
  // button is out of sight.
  const [spot, setSpot] = useState(at)
  useEffect(() => {
    const follow = () => { if (!el.isConnected) return; const now = el.getBoundingClientRect(); if (now.bottom < 0 || now.top > window.innerHeight) onClose(); else setSpot((was) => (Math.abs(was.top - now.top) + Math.abs(was.left - now.left) > 1 ? now : was)) }
    window.addEventListener('scroll', follow, true); window.addEventListener('resize', follow)
    return () => { window.removeEventListener('scroll', follow, true); window.removeEventListener('resize', follow) }
  }, [onClose, el])
  // First the menu goes, then the keyboard is back on the button: a window that opens next takes it from there and gives it
  // back when it closes.
  const close = (then?: () => void) => { onClose(); window.setTimeout(() => { if (el.isConnected) el.focus({ preventScroll: true }); then?.() }, 0) }
  return (
    <div className="am-menu-at" style={{ left: spot.left, top: spot.top, width: spot.width, height: spot.height }}>
      <Menu open onOpenChange={(o) => { if (!o) close() }} align="right" label={<span aria-hidden />} triggerProps={{ 'aria-label': `More for ${name}`, className: 'am-menu-btn' }} items={items.map((i) => ({ ...i, ...(i.onSelect ? { onSelect: () => close(i.onSelect) } : {}) }))}
        onNavigate={(e, i) => { if (i.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onClose(); onNavigate(i.href!) }} />
    </div>
  )
}
