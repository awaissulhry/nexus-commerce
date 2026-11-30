import type { ReactElement, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { WindowTone } from '../model'
import '../../department/department.css'
import '../../dept-solid/dept-solid.css'
import '../window-tile.css'

/**
 * owr-b-10 (design `prototype/js/ui.js:285` modalShell + M_ICON; `prototype/css/v2.css:850` `.micon`) — a window's name with its icon
 * tile left of it, in one of the DS group tones (the tile's colours: lib/department + lib/dept-solid, light and dark). The factory
 * Modal (lib/i18n/ds-parts) draws it as the DS Modal's title when a window names its `icon`; the DS Modal takes a node as its title,
 * so packages/ui stays as it is. The tile is decoration (aria-hidden): the window's name is its words alone.
 */
export function WindowTitle({ icon: Icon, tone = 'slate', children }: { readonly icon: LucideIcon; readonly tone?: WindowTone; readonly children: ReactNode }): ReactElement {
  return (
    <>
      <span className={`fw-wtile fw-dept-tone-${tone}`} aria-hidden="true">
        <Icon />
      </span>
      {children}
    </>
  )
}
