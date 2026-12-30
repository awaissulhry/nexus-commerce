import { useRef } from 'react'
import { PartComes } from '../../../lib/ahead/PartComes'
import { usePanelRoom } from '../../../lib/chat-panel/room'
import type { ChatPanelCore } from '../../../lib/chat-panel/use-chat-panel'
import { useT } from '../../../lib/i18n/provider'

/** The place of the open panel while its program comes: the panel's own frame (lib/chat-panel/view/ChatPanel.tsx), as wide, at the same side, with its name. */
export function PanelComes({ core, id }: { readonly core: ChatPanelCore; readonly id: string }) {
  const t = useT('chat-panel')
  const panel = useRef<HTMLElement>(null)
  usePanelRoom(panel, core.layout)
  return (
    <aside ref={panel} id={id} className={`fw-cp is-office is-${core.layout}`} aria-label={t('panel.label')} aria-busy="true" tabIndex={-1} style={{ ['--fw-cp-w' as string]: core.layout === 'phone' ? '100%' : `${Math.round(core.width)}px` }}>
      <PartComes />
    </aside>
  )
}
