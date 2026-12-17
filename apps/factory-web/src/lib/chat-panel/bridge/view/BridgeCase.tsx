'use client'

import type { ReactElement } from 'react'
import { RecordThread, type RecordThreadModel } from '../../../record-thread/RecordThread'
import type { HeadModel } from '../../../record-thread/head/model'
import { RecordThreadHead } from '../../../record-thread/head/view/RecordThreadHead'
import { PartnerColumn, type PartnerColumnModel } from '../../../record-thread/partner/view/PartnerColumn'
import { ThreadMessages } from '../../../record-thread/parts/ThreadMessages'
import { WithMessages } from '../../../../record-panels/i18n'
import type { ChatPanelApi } from '../../index'
import type { ChatTab, ConversationRow } from '../../model'
import type { ChatNav } from '../../nav'
import type { ChatView } from '../../state'
import { ChatPanel } from '../../view/ChatPanel'
import { CHAT_BRIDGE_NS } from '../model'
import { FloorInsideView, type FloorInsideModel } from './FloorInside'
import { NewBridgeWindow, type NewBridgeModel } from './NewBridgeWindow'

/**
 * A design case of the chat with the floor (bridge/fixtures.ts `SCR-006-bridge`): the new-chat window, the chat itself in the ONE panel on
 * both doors (the real panel over a port that answers the case's people), its floor people in the info, the rooms of the floor in the list.
 */
export type BridgeCaseModel =
  | { readonly kind: 'window'; readonly window: NewBridgeModel }
  | { readonly kind: 'inside'; readonly inside: FloorInsideModel }
  | { readonly kind: 'office'; readonly chat: ConversationRow; readonly api: ChatPanelApi; readonly thread: RecordThreadModel; readonly head: HeadModel; readonly width: number }
  | { readonly kind: 'portal'; readonly chat: ConversationRow; readonly api: ChatPanelApi; readonly column: PartnerColumnModel; readonly width: number; readonly phone: boolean }
  | { readonly kind: 'list'; readonly rows: readonly ConversationRow[]; readonly api: ChatPanelApi; readonly tab: ChatTab; readonly width: number }

const still = () => undefined
const navOf = (view: ChatView, door: 'office' | 'portal'): ChatNav => ({ view, door, openChat: still, openInfo: still, openPerson: still, openFind: still, openList: still, back: still, close: still, refresh: still, newGroup: false, setNewGroup: still })

export function BridgeCase({ model }: { readonly model: BridgeCaseModel }): ReactElement {
  if (model.kind === 'window') return <NewBridgeWindow model={model.window} actions={{ onClose: still }} />
  if (model.kind === 'inside')
    return (
      <WithMessages namespaces={[CHAT_BRIDGE_NS]}>
        <div className="fw-cpp" style={{ inlineSize: 'min(440px, 100%)' }}>
          <FloorInsideView model={model.inside} actions={{ onToggleAdd: still, onPick: still, onShown: still, onUnpick: still, onAdd: still, onTakeOut: still }} />
        </div>
      </WithMessages>
    )
  const door = model.kind === 'portal' ? 'portal' : 'office'
  const view: ChatView = model.kind === 'list' ? { kind: 'list' } : { kind: 'chat', chat: { type: 'ChatGroup', id: model.chat.key.recordId, label: model.chat.title.groupName ?? '' } }
  const phone = model.kind === 'portal' && model.phone
  return (
    <div className="fw-cp-case" style={{ display: 'flex', blockSize: phone ? '844px' : '960px' }}>
      {phone ? null : <div style={{ flex: '1 1 auto' }} />}
      <ChatPanel
        door={door}
        id="design-bridge-panel"
        view={view}
        nav={navOf(view, door)}
        width={model.width}
        layout={phone ? 'phone' : 'beside'}
        list={{ state: 'ready', rows: model.kind === 'list' ? [...model.rows] : [model.chat], nextCursor: null }}
        tab={model.kind === 'list' ? model.tab : 'ALL'}
        unreadMessages={0}
        api={model.api}
        conversation={
          model.kind === 'office' ? (
            <ThreadMessages>
              <RecordThread model={model.thread} slots={{ head: <RecordThreadHead model={model.head} actions={{ onCloseThread: still, onReopen: still }} /> }} actions={{ onDraft: still, onSend: still, onFiles: still, onRemoveFile: still, onRetryFile: still, onShareFile: still, onPicker: still, onAddRecordFiles: still, onLines: still, onCheckBack: still, onCheckRetry: still, onOutside: still, onConfirm: still, onStay: still, onDiscard: still, onShowFile: still }} />
            </ThreadMessages>
          ) : model.kind === 'portal' ? (
            <PartnerColumn model={model.column} />
          ) : null
        }
        openHrefOf={() => null}
        narrow={model.width < 400}
        focusSeq={0}
        onTab={still}
        onPick={still}
        onRetry={still}
        onWidth={still}
      />
    </div>
  )
}
