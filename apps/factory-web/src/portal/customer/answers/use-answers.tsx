'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useUndo } from '../../../lib/undo/use-undo'
import { usePortalApi, usePortalFrame } from '../../shell/frame'
import { fetchApproval, type ApprovalRead } from '../home/api'
import { KindContent } from '../home/view/ApproveDialog'
import { fetchWaitingAnswers, sendAnswers, takeAnswersBack } from './api'
import { answersOf, saidOf, secondsLeft, ticked, worded, writing, type Ask, type Drafts } from './model'
import { useAskFiles, type AskFiles } from './use-files'
import { AnswerWindow } from './view/AnswerWindow'
import { useAnswerWords } from './words'

/**
 * Answering what the factory asks, from any page (Home, the orders, one order): `open` shows the window for one ask or for many, the press
 * sends them as one, the message at the foot offers Undo, and the page reads again (`onChanged`). The answers wait on the server, so a page
 * that is closed loses nothing, and a page opened again within the seconds still offers the Undo of the person's own press.
 */
export interface Answers {
  readonly files: AskFiles
  readonly open: (asks: readonly Ask[], big?: string | null) => void
  /** The open window; draw it once on the page. */
  readonly window: ReactNode
}

interface Shown {
  readonly asks: readonly Ask[]
  readonly big: string | null
  readonly drafts: Drafts
  readonly busy: boolean
  readonly problem: string | null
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
    (holdIds: readonly string[], message: string, until: string | null) => {
      if (saysItself) return
      doneWithUndo({
        message,
        seconds: secondsLeft(until, Date.now()),
        undone: t('said.undone'),
        undo: async (key) => {
          const { refused } = await takeAnswersBack(api, holdIds, key)
          if (refused === null) return 'undone'
          toast(refused, 'danger')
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
        const own = items.filter((item) => item.mine && item.undoUntil !== null)
        if (own.length > 0) offerUndo(own.map((item) => item.holdId), t('said.yes', { count: own.length }), own[0]!.undoUntil)
      },
      () => undefined,
    )
  }, [api, reads, saysItself, offerUndo, t])

  const close = useCallback(() => {
    setShown((now) => (now?.busy ? now : null))
    closed.current?.()
  }, [])

  const send = async () => {
    const now = shown
    if (!now || now.busy || options.held) return
    const answers = answersOf(now.asks, now.drafts)
    if (answers.length === 0) return
    setShown({ ...now, busy: true, problem: null })
    try {
      const read = await sendAnswers(api, answers, newIdempotencyKey())
      const went = read.rows.filter((row) => row.held && row.holdId !== null)
      const why = read.rows.find((row) => !row.held)?.refusal?.message ?? t('error.gone')
      const failed = answers.length - went.length
      if (went.length === 0) {
        setShown((current) => (current ? { ...current, busy: false, problem: why } : current))
        return void changed.current()
      }
      setShown(null)
      closed.current?.()
      const said = saidOf(now.asks, answers.filter((answer) => went.some((row) => row.requestId === answer.requestId)))
      offerUndo(went.map((row) => row.holdId!), t(said.key, said.params), read.undoUntil)
      if (failed > 0) toast(t('said.some', { count: failed, why }), 'danger')
      changed.current()
    } catch (error) {
      // No answer came: the same press again is safe only as a new one, so the window stays and says it.
      setShown((current) => (current ? { ...current, busy: false, problem: isApiError(error) && error.kind === 'forbidden' ? error.message : t('error.send') } : current))
      changed.current()
    }
  }

  const edit = (change: (drafts: Drafts) => Drafts) => setShown((now) => (now ? { ...now, drafts: change(now.drafts), problem: null } : now))
  const alone = shown?.asks.length === 1 ? shown.asks[0]! : null
  const inWindow = shown ? (
    <AnswerWindow
      asks={shown.asks}
      drafts={shown.drafts}
      big={shown.big}
      files={files}
      signedAs={me.user.displayName}
      busy={shown.busy}
      problem={shown.problem}
      held={options.held}
      facts={alone ? <Facts key={alone.id} requestId={alone.id} /> : null}
      onClose={close}
      onBig={(big) => setShown((now) => (now ? { ...now, big } : now))}
      onTick={(id) => edit((drafts) => ticked(drafts, id))}
      onWrite={(id) => edit((drafts) => writing(drafts, id))}
      onWords={(id, text) => edit((drafts) => worded(drafts, id, text))}
      onSend={() => void send()}
    />
  ) : null
  const open = useCallback((asks: readonly Ask[], big: string | null = null) => (asks.length > 0 ? setShown({ asks, big, drafts: {}, busy: false, problem: null }) : undefined), [])
  return useMemo(() => ({ files, open, window: inWindow }), [files, open, inWindow])
}

/** What one ask is about beside its pictures: the new date, the changed lines, our suggestion (amounts only for who sees prices: the server). */
function Facts({ requestId }: { readonly requestId: string }) {
  const api = usePortalApi()
  const { t } = useAnswerWords()
  const [read, setRead] = useState<ApprovalRead | 'reading' | 'failed'>('reading')
  useEffect(() => {
    const control = new AbortController()
    fetchApproval(api, requestId, control.signal).then(
      (page) => (control.signal.aborted ? undefined : setRead(page)),
      () => (control.signal.aborted ? undefined : setRead('failed')),
    )
    return () => control.abort()
  }, [api, requestId])
  if (read === 'reading') return <p role="status">{t('window.reading')}</p>
  if (read === 'failed') return <p role="alert">{t('window.readFailed')}</p>
  return <KindContent page={read} />
}
