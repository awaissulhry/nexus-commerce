'use client'

import { useState, type ReactElement, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import { CHAT_PANEL_NS, formOf, type ChatDoor } from '../door'
import type { ChatPanelApi } from '../index'
import { groupRefusalKey } from './model'
import './delete.css'

/** The group the window deletes: its id and version, its picture and name, how many messages and people. */
export interface DeleteGroup {
  readonly id: string
  readonly version: number
  readonly name: string
  readonly picture: ReactNode
  /** owr-s1-9: the info's `messageCount` ("{n} messages · {people}", chat.js:227-229); null — not read: the line says the people alone. */
  readonly messages: number | null
  readonly people: number
}

/**
 * owr-s1-5 step 5.4 (prototype chat.js `chatModal` deltopic; look rows r31, r32) — "Delete this group?": the group's picture + name ·
 * "{n} messages · {people}" · "The group and its messages go away for everyone. The history keeps who deleted it and when." · Cancel ·
 * Delete the group (danger) → `DELETE /chat/groups/:id?version=` (portal twin, through the door's port); `409 GROUP_FACTORY_WROTE` /
 * `403 NOT_YOUR_GROUP` in words. Web B's group info opens it (owr-s1-6); `onDeleted` says "The group is deleted." and goes to the list.
 * owr-s1-10 (look r32): the design's window width (560 = the DS `md`) and its `.bcard` (white, the grey start bar), as the message's.
 */
export function GroupDeleteWindow(props: { open: boolean; door: ChatDoor; api: ChatPanelApi; group: DeleteGroup | null; onClose: () => void; onDeleted: () => void }): ReactElement | null {
  if (!props.open || !props.group) return null
  return (
    <WithMessages namespaces={[CHAT_PANEL_NS]}>
      <Window {...props} group={props.group} />
    </WithMessages>
  )
}

function Window({ door, api, group, onClose, onDeleted }: { door: ChatDoor; api: ChatPanelApi; group: DeleteGroup; onClose: () => void; onDeleted: () => void }) {
  const t = useT(CHAT_PANEL_NS)
  const form = formOf(door)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const remove = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await api.deleteGroup(group.id, group.version)
      onDeleted()
    } catch (error) {
      setProblem(t(groupRefusalKey(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      size="md"
      icon={Trash2}
      tone="red"
      title={t('group.delTitle')}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose}>{t(`${form}.cancel`)}</Button>
          <Button variant="danger" onClick={() => void remove()} disabled={busy}>
            <Trash2 size={14} aria-hidden /> {t(`${form}.deleteGroup`)}
          </Button>
        </>
      }
    >
      <div className="fw-cp-delcard">
        {group.picture}
        <div className="fw-cp-delcard-text">
          <span className="fw-cp-delcard-who">{group.name}</span>
          <span className="fw-cp-delcard-words">{group.messages === null ? t('people', { count: group.people }) : t('group.count', { messages: t('group.messages', { count: group.messages }), people: t('people', { count: group.people }) })}</span>
        </div>
      </div>
      <p className="fw-cp-delline">{t('group.delLine')}</p>
      {problem ? (
        <p className="fw-cp-delproblem" role="alert">
          {problem}
        </p>
      ) : null}
    </Modal>
  )
}
