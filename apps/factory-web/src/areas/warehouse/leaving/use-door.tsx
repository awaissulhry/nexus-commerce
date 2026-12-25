'use client'

import { useRef, useState, type ReactElement } from 'react'
import { useToast } from '@nexus/ui/components'
import { plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale } from '../../../lib/i18n/provider'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useOfficeApi } from '../../../lib/session/context'
import { recordCollection } from '../shipments/collection/api'
import { doorStopsOf, EMPTY_DRAFT, nameOf, nextDraft, passedOf, takerOf, WHO_TOOK, type DoorDraft, type DoorItem, type Passed } from './door'
import { useAskAgain } from './ask-again'
import { LEAVING_NS, saidNoOf } from './model'
import { DoorWindow } from './DoorWindow'
import { readsLists } from '../../../lib/i18n/program-lists'

readsLists(LEAVING_NS)

/**
 * The one question of a door (./door.ts), for a window that lets goods leave by itself ("Pack…", "Send on", "Send pieces", the shipment's own
 * window and page): a refused press asks with `ask`, the window is drawn with `window`, and the press goes again with what the person passed.
 *
 *   catch (error) { if (door.ask(error, { id, number }, (passed) => void press(passed), passed)) return; … }
 *
 * `askAll`: one press for several goods (orders packed one by one). Each refusal stands in the window with its own goods, and each answer goes
 * back only to the goods that asked. Every refusal is a new window: a line that was green before is read again.
 *
 * Goods over the credit limit that somebody said no to: `ask` opens the window with who and why, and "Ask again" (./ask-again.tsx).
 */
export interface DoorEntry {
  readonly error: unknown
  readonly item: Omit<DoorItem, 'stops'>
  /** What the refused press had passed already. */
  readonly before?: Passed | undefined
}
export interface DoorQuestion {
  /** True: the refusal is what the door asks (or a no somebody said), and the window is open. `before`: what the refused press had passed already. */
  readonly ask: (error: unknown, item: Omit<DoorItem, 'stops'>, again: (passed: Passed, draft: DoorDraft) => void, before?: Passed) => boolean
  /** The answers, by the goods' name (door.ts nameOf); goods that must stay are in none. */
  readonly askAll: (entries: readonly DoorEntry[], again: (passed: ReadonlyMap<string, Passed>, draft: DoorDraft) => void) => boolean
  readonly close: () => void
  readonly window: ReactElement | null
}
export interface DoorOptions {
  readonly busy: boolean
  /** The door's own words for its button. */
  readonly act?: string
  /** Reads the page's record again: a printed label, and who fetched the goods, moved its version. */
  readonly reload?: () => unknown
  /** `later`: goods that are not packed yet can not say who fetched them; the caller sends the name with the press itself. */
  readonly who?: 'before' | 'later'
  /** The person closed the question: nothing more leaves. */
  readonly onDismiss?: () => void
}

interface Asked {
  readonly turn: number
  readonly items: readonly DoorItem[]
  readonly before: ReadonlyMap<string, Passed>
  readonly start: DoorDraft
  readonly again: (passed: ReadonlyMap<string, Passed>, draft: DoorDraft) => void
}
const codesOf = (items: readonly DoorItem[]): string => items.map((item) => `${nameOf(item)}:${item.stops.map((stop) => stop.code).join()}`).join()

export function useDoor({ busy, act, reload, who = 'before', onDismiss }: DoorOptions): DoorQuestion {
  const api = useOfficeApi()
  const locale = useLocale()
  const { toast } = useToast()
  const [asked, setAsked] = useState<Asked | null>(null)
  const askAgain = useAskAgain()
  /** What was typed in the question before this one. */
  const last = useRef<{ readonly draft: DoorDraft; readonly codes: string } | null>(null)
  const [working, setWorking] = useState(false)
  const t = createTranslator(locale, catalogueFor(locale, LEAVING_NS, 'office'))
  const go = async (draft: DoorDraft, going: readonly DoorItem[]) => {
    if (!asked) return
    const { items, before, again } = asked
    last.current = { draft, codes: codesOf(items) }
    const passed = new Map<string, Passed>()
    let moved = draft.solved.length > 0 || draft.printed.length > 0
    for (const item of going) {
      let whoReason: string | null = null
      if (item.stops.some((stop) => stop.code === WHO_TOOK)) {
        whoReason = t('took.reason')
        if (who === 'before') {
          const taker = takerOf(draft, item)
          const plate = plateOf(taker.plate)
          setWorking(true)
          const kept = await recordCollection(api, item.id, { collectedByName: taker.name.trim(), vehiclePlate: plate || null }, newIdempotencyKey()).catch(() => null)
          setWorking(false)
          // Goods never leave without the name that was typed: nothing left, and the window says so.
          if (!kept) return void toast(t('took.notKept'), 'danger')
          moved = true
          if (kept.missing.length === 0) whoReason = null
        }
      }
      passed.set(nameOf(item), passedOf(item, draft, before.get(nameOf(item)) ?? {}, whoReason))
    }
    if (moved) await reload?.()
    again(passed, draft)
  }
  const askAll: DoorQuestion['askAll'] = (entries, again) => {
    const items: DoorItem[] = []
    for (const { error, item } of entries) {
      const stops = doorStopsOf(error)
      if (!stops) return false
      items.push({ ...item, stops })
    }
    if (items.length === 0) return false
    const typed = last.current
    setAsked((now) => ({ turn: (now?.turn ?? 0) + 1, items, before: new Map(entries.flatMap(({ item, before }) => (before ? [[nameOf(item), before] as const] : []))), start: typed ? nextDraft(typed.draft, typed.codes === codesOf(items)) : EMPTY_DRAFT, again }))
    return true
  }
  const close = () => {
    setAsked(null)
    last.current = null
  }
  return {
    ask: (error, item, again, before = {}) => {
      const no = saidNoOf(error)
      if (!no) return askAll([{ error, item, before }], (passed, draft) => again(passed.get(nameOf(item)) ?? {}, draft))
      close()
      askAgain.ask([{ id: item.id, number: item.number, customer: item.customer, no }])
      return true
    },
    askAll,
    close,
    window: asked ? (
      <DoorWindow
        key={asked.turn}
        items={asked.items}
        start={asked.start}
        busy={busy || working}
        act={act}
        onClose={() => {
          if (busy || working) return
          close()
          onDismiss?.()
        }}
        onGo={(draft, going) => void go(draft, going)}
      />
    ) : (
      askAgain.window
    ),
  }
}
