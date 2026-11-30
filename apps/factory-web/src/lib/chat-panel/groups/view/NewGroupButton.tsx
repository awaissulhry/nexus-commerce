'use client'

import { Plus } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { CHAT_GROUPS_NS } from '../model'
import '../groups.css'

/**
 * owr-s1-6 step 6.1 — the list head's "New group" (prototype chat.js:112: `btn sm`, the plus icon, `aria-pressed` while the form is
 * open; look rows r14 r15). Drawn only for a reader who may make a group (the container asks the host: BASE's
 * `threads.groups.manageOwn` / `portal.chatGroups.manage`); never on the floor.
 */
export function NewGroupButtonView({ pressed, onPress }: { readonly pressed: boolean; readonly onPress?: () => void }) {
  const t = useT(CHAT_GROUPS_NS)
  return (
    <Button size="sm" className="fw-cpg-new" aria-pressed={pressed} aria-expanded={pressed} onClick={() => onPress?.()} data-new-group="">
      <Plus size={14} aria-hidden />
      <span>{t('groups.new')}</span>
    </Button>
  )
}
