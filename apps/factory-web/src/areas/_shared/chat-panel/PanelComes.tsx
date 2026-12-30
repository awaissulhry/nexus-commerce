import { useRef, type ReactNode } from 'react'
import { usePanelRoom } from '../../../lib/chat-panel/room'
import type { ChatPanelCore } from '../../../lib/chat-panel/use-chat-panel'
import { useT } from '../../../lib/i18n/provider'

/** The place of the open panel while its program comes: the panel's own frame (lib/chat-panel/view/ChatPanel.tsx), as wide, at the same side, with its name. When it does not come, that is said in here. */
export function PanelComes({ core, id, children }: { readonly core: ChatPanelCore; readonly id: string; /** Grey, or that it did not come. */ readonly children?: ReactNode }) {
  const t = useT('chat-panel')
  const panel = useRef<HTMLElement>(null)
  usePanelRoom(panel, core.layout)
  return (
    <aside ref={panel} id={id} className={`fw-cp is-office is-${core.layout}`} aria-label={t('panel.label')} aria-busy="true" tabIndex={-1} style={{ ['--fw-cp-w' as string]: core.layout === 'phone' ? '100%' : `${Math.round(core.width)}px` }}>
      {children}
    </aside>
  )
}
