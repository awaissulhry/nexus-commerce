'use client'

/** Searches of one eBay campaign become keywords of it, or are blocked in it: the window of that campaign, with the searches in it. */
import { useMemo } from 'react'
import type { AdsManagerAnswer, AdsManagerCampaignLine, AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AddWordsWindow } from '../../_one/windows/AddWordsWindow'
import { shopHeldWhy } from '../changes'
import { NotRead, Reading } from '../parts'
import { useRead } from '../read'
import type { WindowProps } from './Windows'

export function EbayWordsWindow({ act, lines, days, onClose, onChanged }: Pick<WindowProps, 'days' | 'onClose' | 'onChanged'> & { act: 'keyword' | 'block'; lines: AdsManagerSearchLine[] }) {
  const first = lines[0]!, id = first.campaign!.id, read = useRead<AdsManagerAnswer>(`/advertising/manager/lines?${new URLSearchParams({ level: 'campaigns', channels: 'ebay', campaign: id, size: '20', status: 'on,sleeping,paused,draft,ended,archived' })}`)
  const camp = read.data?.lines.find((l): l is AdsManagerCampaignLine => l.level === 'campaigns' && l.id === id) ?? null
  const start = useMemo(() => ({ group: first.group?.id ?? null, words: lines.map((l) => ({ word: l.name, bidCents: l.numbers.cpcCents })) }), [first, lines])
  const no = !camp ? (read.data ? 'This campaign is not here any more.' : null) : camp.kind === 'ebay_smart' ? 'In a smart campaign eBay finds the searches: you cannot bid on one or block one.' : camp.status === 'ended' || camp.status === 'archived' ? 'This campaign is over: it takes no words any more.' : shopHeldWhy(camp)
  if (camp && !no) return <AddWordsWindow kind={act === 'keyword' ? 'keywords' : 'block'} start={start} line={camp} days={days} onClose={onClose} onChanged={onChanged} />
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title={act === 'keyword' ? 'Make a keyword' : 'Block a search'} subtitle={first.campaign!.name} footer={<><span className="am-grow" /><Button onClick={onClose}>Close</Button></>}>
      {read.error && !read.data ? <NotRead what="The campaign" why={read.error} again={() => read.again()} /> : no ? <p className="am-sub">{no}</p> : <Reading rows={4} label="the campaign" />}
    </Modal>
  )
}
