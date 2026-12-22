'use client'

import { Check, Clock, Ellipsis, MessageCircle, Package, Pause, Pencil, Play, RefreshCw, Rewind, Send, Trash2, TriangleAlert, Undo2, type LucideIcon } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { ActId, OrderAct, WaitingButton } from '../model'
import '../acts.css'

const NS = 'portal-order-acts'

const ICONS: Readonly<Record<ActId, LucideIcon>> = {
  SOONER: Clock,
  NOT_URGENT: Rewind,
  WAIT: Pause,
  GO_ON: Play,
  WRONG: TriangleAlert,
  CHANGE: Pencil,
  CHAT: MessageCircle,
  AGAIN: RefreshCw,
  SEND: Send,
  TAKE_BACK: Undo2,
  SEND_AGAIN: RefreshCw,
  DELETE: Trash2,
}

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** The acts as the items of a menu; `t`: the words of this folder. */
export const actMenuItems = (t: Translate, acts: readonly OrderAct[], onAct: (id: ActId) => void): MenuItemDef[] =>
  acts.map((act) => {
    const Icon = ICONS[act.id]
    return {
      id: act.id,
      label: t(act.words),
      icon: <Icon size={16} aria-hidden />,
      ...(act.id === 'DELETE' ? { tone: 'danger' as const } : {}),
      ...(act.why ? { disabled: true, description: 'key' in act.why ? t(act.why.key) : act.why.words } : { onSelect: () => onAct(act.id) }),
    }
  })

/** ⋯ of one order: the same acts in the same words wherever the order is shown; one that cannot be done now says why under it. */
export function OrderActsMenu({ name, acts, onAct, touch = false }: { readonly name: string; readonly acts: readonly OrderAct[]; readonly onAct: (id: ActId) => void; readonly touch?: boolean }) {
  const t = useT(NS)
  if (acts.length === 0) return null
  return (
    <Menu
      className="fw-oact-menu"
      align="right"
      touch={touch}
      label={<Ellipsis size={18} aria-hidden />}
      triggerProps={{ 'aria-label': t('menu', { name }), title: t('menu', { name }) }}
      items={actMenuItems(t, acts, onAct)}
    />
  )
}

/** The one button that waits on an order, beside its ⋯. */
export function WaitsButton({ name, waits, onPress }: { readonly name: string; readonly waits: WaitingButton | null; readonly onPress: () => void }) {
  const t = useT(NS)
  if (waits === null) return null
  if (waits.kind === 'YES')
    return (
      <Button size="sm" variant="primary" aria-label={t('waits.yesFor', { name, count: waits.count })} onClick={onPress}>
        <Check size={14} aria-hidden /> {t('waits.YES')}
      </Button>
    )
  if (waits.kind === 'SEND')
    return (
      <Button size="sm" variant="primary" aria-label={t('waits.sendFor', { name })} onClick={onPress}>
        <Send size={14} aria-hidden /> {t('waits.SEND')}
      </Button>
    )
  if (waits.kind === 'AGAIN')
    return (
      <Button size="sm" aria-label={t('waits.againFor', { name })} onClick={onPress}>
        <RefreshCw size={14} aria-hidden /> {t('waits.AGAIN')}
      </Button>
    )
  if (waits.kind === 'PACKAGE')
    return (
      <Button size="sm" aria-label={t('waits.packageFor', { name, count: waits.pieces })} onClick={onPress}>
        <Package size={14} aria-hidden /> {t('waits.PACKAGE')}
      </Button>
    )
  return (
    <Button size="sm" aria-label={t('waits.forYouFor', { name, count: waits.count })} onClick={onPress}>
      {t('waits.FOR_YOU', { count: waits.count })}
    </Button>
  )
}
