'use client'

import { useState, type ReactElement } from 'react'
import { ChevronDown, Factory, Plus, Users } from 'lucide-react'
import { Menu } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../record-panels/i18n'
import { useT } from '../../i18n/provider'
import { NewBridge } from '../bridge/containers'
import { CHAT_BRIDGE_NS } from '../bridge/model'
import { CHAT_GROUPS_NS } from '../groups/model'
import type { ChatSlotProps } from '../index'
import { useChatNav } from '../nav'
import { useChatPeopleHost } from '../profile/host'

/**
 * The list head's ONE "New": a group, or a chat with the floor (the office, where the server lets it). A reader with one of them presses it
 * straight; a reader with none sees no button.
 */
export function NewMenu(props: ChatSlotProps & { readonly narrow?: boolean }): ReactElement | null {
  return (
    <WithMessages namespaces={[CHAT_GROUPS_NS, CHAT_BRIDGE_NS]}>
      <NewMenuContainer {...props} />
    </WithMessages>
  )
}

function NewMenuContainer({ door, api, narrow = false }: ChatSlotProps & { readonly narrow?: boolean }): ReactElement | null {
  const t = useT(CHAT_GROUPS_NS)
  const bridgeT = useT(CHAT_BRIDGE_NS)
  const nav = useChatNav()
  const host = useChatPeopleHost()
  const [bridge, setBridge] = useState(false)
  if (door === 'floor' || !nav || !host.mayMakeGroups) return null
  const withFloor = door === 'office' && api.floor !== undefined
  const group = () => nav.setNewGroup(true)
  return (
    <>
      {withFloor ? (
        <Menu
          align="right"
          label={
            <>
              <Plus size={14} aria-hidden />
              <span>{t('groups.newShort')}</span>
              <ChevronDown size={13} aria-hidden />
            </>
          }
          triggerProps={{ className: 'nds-btn secondary sm', 'aria-label': t('groups.newShort') }}
          items={[
            { id: 'group', label: t('groups.new'), icon: <Users size={14} aria-hidden />, onSelect: group },
            { id: 'floor', label: bridgeT('new.title'), icon: <Factory size={14} aria-hidden />, onSelect: () => setBridge(true) },
          ]}
        />
      ) : (
        <Button size="sm" className={narrow ? 'icon' : ''} aria-label={t('groups.new')} title={t('groups.new')} onClick={group} data-new-group="">
          <Plus size={14} aria-hidden />
          {narrow ? null : <span>{t('groups.new')}</span>}
        </Button>
      )}
      {bridge ? (
        <NewBridge
          api={api}
          start={{ party: null, order: null }}
          onClose={() => setBridge(false)}
          onOpened={(chat) => {
            setBridge(false)
            nav.refresh()
            nav.openChat(chat)
          }}
        />
      ) : null}
    </>
  )
}
