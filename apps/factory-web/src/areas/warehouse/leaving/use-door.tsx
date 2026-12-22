'use client'

import { useState, type ReactElement } from 'react'
import { plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale } from '../../../lib/i18n/provider'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useOfficeApi } from '../../../lib/session/context'
import { recordCollection } from '../shipments/collection/api'
import { doorStopsOf, passedOf, WHO_TOOK, type DoorDraft, type DoorItem, type Passed } from './door'
import { LEAVING_NS } from './model'
import { DoorWindow } from './DoorWindow'

/**
 * The one question of a door (./door.ts), for a window that lets goods leave by itself ("Pack…", "Send on", "Send pieces", the shipment's own
 * window and page): a refused press asks with `ask`, the window is drawn with `window`, and the press goes again with what the person passed.
 *
 *   catch (error) { if (door.ask(error, { id, number }, (passed) => void press(passed), passed)) return; … }
 */
export interface DoorQuestion {
  /** True: the refusal is what the door asks, and the window is open. `before`: what the refused press had passed already. */
  readonly ask: (error: unknown, item: Omit<DoorItem, 'stops'>, again: (passed: Passed, draft: DoorDraft) => void, before?: Passed) => boolean
  readonly close: () => void
  readonly window: ReactElement | null
}
export interface DoorOptions {
  readonly busy: boolean
  /** The door's own words for its button. */
  readonly act?: string
  /** Reads the page's record again: a printed label, and who fetched the goods, moved its version. */
  readonly reload?: () => unknown
  /** `later`: goods that are not packed yet can not say who fetched them; the caller keeps it after they left. */
  readonly who?: 'before' | 'later'
  /** The person closed the question: nothing left. */
  readonly onDismiss?: () => void
}

export function useDoor({ busy, act, reload, who = 'before', onDismiss }: DoorOptions): DoorQuestion {
  const api = useOfficeApi()
  const locale = useLocale()
  const [asked, setAsked] = useState<{ readonly item: DoorItem; readonly before: Passed; readonly again: (passed: Passed, draft: DoorDraft) => void } | null>(null)
  const [working, setWorking] = useState(false)
  const go = async (draft: DoorDraft) => {
    if (!asked) return
    const { item, before, again } = asked
    let whoReason: string | null = null
    const keptFirst = who === 'before' && item.stops.some((stop) => stop.code === WHO_TOOK)
    if (item.stops.some((stop) => stop.code === WHO_TOOK)) {
      whoReason = createTranslator(locale, catalogueFor(locale, LEAVING_NS, 'office'))('took.reason')
      if (keptFirst) {
        const plate = plateOf(draft.who.plate)
        setWorking(true)
        const kept = await recordCollection(api, item.id, { collectedByName: draft.who.name.trim(), vehiclePlate: plate || null }, newIdempotencyKey()).catch(() => null)
        setWorking(false)
        if (kept?.missing.length === 0) whoReason = null
      }
    }
    if (draft.solved.length > 0 || keptFirst) await reload?.()
    again(passedOf(item, draft, before, whoReason), draft)
  }
  return {
    ask: (error, item, again, before = {}) => {
      const stops = doorStopsOf(error)
      if (!stops) return false
      setAsked({ item: { ...item, stops }, before, again })
      return true
    },
    close: () => setAsked(null),
    window: asked ? <DoorWindow key={asked.item.stops.map((stop) => stop.code).join()} items={[asked.item]} busy={busy || working} act={act} onClose={() => {
      if (busy || working) return
      setAsked(null)
      onDismiss?.()
    }} onGo={(draft) => void go(draft)} /> : null,
  }
}
