'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useUndo } from '../../../lib/undo/use-undo'
import { usePortalApi, usePortalFrame } from '../../shell/frame'
import { fetchApproval, type ApprovalRead } from '../home/api'
import { AskFacts } from './AskFacts'
import { fetchWaitingAnswers, takeAnswersBack } from './api'
import { answersOf, pressesOf, saidOf, saidOfHolds, secondsOf, STEP_REST_MS, stepsOf, ticked, waitsForFacts, waitsForFiles, worded, writing, type Ask, type Drafts, type FactsState } from './model'
import { sendOnce } from './send'
import { sightOf, useAskFiles, type AskFiles } from './use-files'
import { AnswerWindow } from './view/AnswerWindow'
import { useAnswerWords } from './words'

/**
 * Answering what the factory asks, from any page (Home, the orders, one order): `open` shows the window for one ask or for many: the pictures
 * together, then each question alone with its facts and its prices (./model.ts stepsOf). The press sends what is shown as one, the message at the foot offers Undo, and the page reads again (`onChanged`). The answers wait on the server, so a page
 * that is closed loses nothing, and a page opened again within the seconds still offers the Undo of the person's own press.
 */
export interface Answers {
  readonly files: AskFiles
  /** All of them one after the other, or only the one whose picture was pressed. */
  readonly open: (asks: readonly Ask[], pressed?: string | null) => void
  /** The open window; draw it once on the page. */
  readonly window: ReactNode
}

interface Shown {
  readonly asks: readonly Ask[]
  /** What is asked after these. */
  readonly next: readonly (readonly Ask[])[]
  readonly big: string | null
  readonly drafts: Drafts
  readonly busy: boolean
  readonly problem: string | null
}

const startAt = (steps: readonly (readonly Ask[])[]): Shown | null => {
  const [asks, ...next] = steps
  return asks ? { asks, next, big: null, drafts: {}, busy: false, problem: null } : null
}

export function useAnswers(options: {
  readonly held: string | null
  readonly onChanged: () => void
  readonly onClose?: () => void
  /** The page says itself what was answered, with its own Undo (the chat, at the end of its messages): no message at the foot, here or after a reload. */
  readonly saysItself?: boolean
}): Answers {
  const api = usePortalApi()
  const { me } = usePortalFrame()
  const words = useAnswerWords()
  const { t } = words
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const files = useAskFiles(api)
  const [shown, setShown] = useState<Shown | null>(null)
  const changed = useRef(options.onChanged)
  changed.current = options.onChanged
  const closed = useRef(options.onClose)
  closed.current = options.onClose

  const { saysItself = false } = options
  const offerUndo = useCallback(
    (holdIds: readonly string[], message: string, seconds: number | null) => {
      if (saysItself) return
      doneWithUndo({
        message,
        seconds: Math.min(10, Math.max(1, seconds ?? 1)),
        undone: t('said.undone'),
        undo: async (key) => {
          const { back, refused } = await takeAnswersBack(api, holdIds, key)
          if (refused === null) return 'undone'
          toast(back > 0 ? t('said.someBack', { count: back, why: refused }) : refused, 'danger')
          return 'said'
        },
        onAnswer: () => changed.current(),
      })
    },
    [api, doneWithUndo, toast, t, saysItself],
  )

  // A page opened again within the seconds: the person's own press can still be taken back.
  const reads = me.permissions.includes('portal.approvals.view') && !me.preview
  const offered = useRef(false)
  useEffect(() => {
    if (!reads || saysItself || offered.current) return
    offered.current = true
    fetchWaitingAnswers(api).then(
      ({ items }) => {
        for (const press of pressesOf(items)) {
          const said = saidOfHolds(press)
          offerUndo(press.map((item) => item.holdId), t(said.key, said.params), secondsOf(press))
        }
      },
      () => undefined,
    )
  }, [api, reads, saysItself, offerUndo, t])

  // The next of a row came: its button rests a moment, and the window takes the focus from it (its key below).
  const [rests, setRests] = useState(false)
  useEffect(() => {
    if (!rests) return
    const over = setTimeout(() => setRests(false), STEP_REST_MS)
    return () => clearTimeout(over)
  }, [rests])

  /** What was pressed to open the window. Each question of a row has a window of its own, so only this knows where the keyboard was. */
  const opener = useRef<HTMLElement | null>(null)
  const returnFocusTo = useCallback(() => opener.current, [])

  const close = useCallback(() => {
    setShown((now) => (now?.busy ? now : null))
    closed.current?.()
  }, [])

  const alone = shown?.asks.length === 1 ? shown.asks[0]! : null
  const facts = useFacts(alone?.id ?? null)
  // No yes to what is not on the screen: a question waits until its facts are read.
  const unread = shown ? waitsForFacts(shown.asks, facts.state) : null
  const sight = sightOf(files)
  const unseen = shown ? (unread ?? waitsForFiles(shown.asks, shown.drafts, sight)) : null
  const held = options.held ?? (rests ? t('window.next') : unseen ? t(unseen) : null)

  /** The same answers have the same key: pressed again after a lost answer, they are the same press. */
  const slot = useRef<{ readonly body: string; readonly key: string } | null>(null)
  /** A press is on its way: a second one in the same moment is the same press. */
  const going = useRef(false)
  const send = async () => {
    const now = shown
    if (!now || now.busy || held || going.current) return
    const answers = answersOf(now.asks, now.drafts, sight)
    if (answers.length === 0) return
    const body = JSON.stringify(answers)
    if (slot.current?.body !== body) slot.current = { body, key: newIdempotencyKey() }
    const { key } = slot.current
    going.current = true
    setShown({ ...now, busy: true, problem: null })
    const sent = await sendOnce(api, answers, key).finally(() => (going.current = false))
    // Not known, or not gone: the same press goes again with the same key, so it goes once at most.
    if (sent.state !== 'not' && sent.state !== 'unknown') slot.current = null
    if (sent.state === 'went') {
      const next = startAt(now.next)
      setShown(next)
      setRests(next !== null)
      if (!next) closed.current?.()
      const said = saidOf(now.asks, answers.filter((answer) => sent.holds.some((hold) => hold.requestId === answer.requestId)))
      offerUndo(sent.holds.map((hold) => hold.holdId), t(said.key, said.params), sent.seconds)
      if (sent.failed > 0) toast(t('said.some', { count: sent.failed, why: sent.why ?? t('error.gone') }), 'danger')
    } else {
      const problem = sent.state === 'no' ? (sent.why ?? t('error.gone')) : t(sent.state === 'not' ? 'error.send' : 'error.unknown')
      setShown((current) => (current ? { ...current, busy: false, problem } : current))
    }
    changed.current()
  }

  const edit = (change: (drafts: Drafts) => Drafts) => setShown((now) => (now ? { ...now, drafts: change(now.drafts), problem: null } : now))
  const inWindow = shown ? (
    <AnswerWindow
      key={shown.asks[0]!.id}
      asks={shown.asks}
      drafts={shown.drafts}
      big={shown.big}
      files={files}
      signedAs={me.user.displayName}
      busy={shown.busy}
      problem={shown.problem}
      held={held}
      facts={alone ? <Facts facts={facts} /> : null}
      left={shown.next.reduce((sum, asks) => sum + asks.length, 0)}
      onClose={close}
      returnFocusTo={returnFocusTo}
      onBig={(big) => setShown((now) => (now ? { ...now, big } : now))}
      onTick={(id) => edit((drafts) => ticked(drafts, id))}
      onWrite={(id) => edit((drafts) => writing(drafts, id))}
      onWords={(id, text) => edit((drafts) => worded(drafts, id, text))}
      onSend={() => void send()}
    />
  ) : null
  const open = useCallback((asks: readonly Ask[], pressed: string | null = null) => {
    if (asks.length === 0) return
    opener.current = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
    setShown(startAt(stepsOf(asks, pressed)))
  }, [])
  return useMemo(() => ({ files, open, window: inWindow }), [files, open, inWindow])
}

/** What the one ask in the window is about beside its pictures: the new date, the changed lines, our suggestion (amounts only for who sees prices: the server). */
function useFacts(requestId: string | null): { readonly state: FactsState; readonly page: ApprovalRead | null; readonly again: () => void } {
  const api = usePortalApi()
  const [read, setRead] = useState<{ readonly of: string; readonly page: ApprovalRead | null } | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    setRead(null)
    if (requestId === null) return
    const control = new AbortController()
    fetchApproval(api, requestId, control.signal).then(
      (page) => (control.signal.aborted ? undefined : setRead({ of: requestId, page })),
      () => (control.signal.aborted ? undefined : setRead({ of: requestId, page: null })),
    )
    return () => control.abort()
  }, [api, requestId, turn])
  // The facts of the ask before are never those of this one.
  const own = read !== null && read.of === requestId ? read : null
  return { state: own === null ? 'reading' : own.page === null ? 'failed' : 'read', page: own?.page ?? null, again: () => setTurn((now) => now + 1) }
}

function Facts({ facts }: { readonly facts: ReturnType<typeof useFacts> }) {
  const { t } = useAnswerWords()
  if (facts.page) return <AskFacts page={facts.page} />
  if (facts.state === 'reading') return <p role="status">{t('window.reading')}</p>
  return (
    <p role="alert">
      {t('window.readFailed')}{' '}
      <Button size="sm" onClick={facts.again}>
        {t('window.again')}
      </Button>
    </p>
  )
}
