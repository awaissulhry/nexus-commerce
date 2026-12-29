'use client'

import { useCallback, useEffect, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { acknowledgeNotice, fetchNotice, type ShownNotice } from '../api'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useFloorKeys } from '../keys'
import { noticePages } from '../model'
import { hasNoJob } from '../rights-now'
import { NoticeView, type NoticeAction, type NoticeState } from './view/NoticeView'

/**
 * The live SCR-025 (`/floor/notice`): GET /privacy/floor/notice in the floor's language (the worker's, Urdu included; or the one they ask
 * for — owr-a-gh-notice-language: it asked in the page's base, English, under Urdu, so an Urdu worker read and acknowledged the English),
 * paged; "I have read it" on the last page sends the version, the language shown and the text's fingerprint
 * (POST /privacy/floor/notice/acknowledge, with an Idempotency-Key). A newer version in force meanwhile (409) opens
 * that one. The new gate (due, blocksScans) goes back to the app, so Home's tiles open at once.
 */
export function FloorNotice() {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const { frame, onFrame } = store.frame('notice.title', { showHome: true })
  const [state, setState] = useState<NoticeState>({ kind: 'loading' })
  const [shown, setShown] = useState<ShownNotice | null>(null)
  const { me, setMe, sessionEnded, api, floorLocale } = store
  const noJob = hasNoJob(me)

  const open = useCallback(
    async (language?: string) => {
      // Nobody chose this person's job yet: the server shows them nothing, and that is what the page says.
      if (noJob) return setState({ kind: 'noJob' })
      setState({ kind: 'loading' })
      const answer = await fetchNotice(api, language ?? floorLocale)
      if (!answer.ok) {
        if (answer.problem === 'notEnrolled') return void sessionEnded()
        return setState({ kind: 'unavailable' })
      }
      const { notice } = answer.value
      setShown(notice)
      if (!notice) return setState({ kind: 'none' })
      if (answer.value.gate.acknowledged) return setState({ kind: 'done', label: notice.label })
      const pages = noticePages(notice.body)
      setState({ kind: 'reading', notice: { label: notice.label, locale: notice.locale, languages: notice.languages, languageReady: notice.languageReady, pages }, page: 0 })
    },
    [api, floorLocale, noJob, sessionEnded],
  )

  useEffect(() => {
    void open()
    // Once per visit, again when the floor's language changes (the worker picks اردو) or their job is chosen, and per language the worker asks for.
  }, [floorLocale, noJob])

  const onAction = async (action: NoticeAction) => {
    switch (action.type) {
      case 'next':
        if (state.kind !== 'reading') return
        return setState({ ...state, page: Math.min(state.page + 1, state.notice.pages.length - 1) })
      case 'previous':
        if (state.kind !== 'reading') return
        return setState({ ...state, page: Math.max(0, state.page - 1) })
      case 'language':
        return open(action.locale)
      case 'home':
        // B-W2b-67: right after a sign-in the welcome cards come next (the handover note, Continue bundle).
        return router.push(store.arriving ? '/floor/sign-in' : store.landing)
      case 'reload':
        return open()
      case 'acknowledge': {
        if (state.kind !== 'reading' || !shown || state.page < state.notice.pages.length - 1) return
        setState({ ...state, busy: true })
        const answer = await acknowledgeNotice(api, shown)
        if (!answer.ok) {
          feedback('error')
          if (answer.problem === 'newerNotice') return setState({ kind: 'newer' })
          if (answer.problem === 'notEnrolled') return void sessionEnded()
          return setState({ kind: 'unavailable' })
        }
        feedback('success')
        if (me) setMe({ ...me, notice: answer.value })
        return setState({ kind: 'done', label: shown.label })
      }
    }
  }

  useFloorKeys({
    enter:
      state.kind === 'reading'
        ? () => void onAction({ type: state.page >= state.notice.pages.length - 1 ? 'acknowledge' : 'next' })
        : state.kind === 'done' || state.kind === 'none'
          ? () => void onAction({ type: 'home' })
          : null,
    escape: state.kind === 'reading' && state.page > 0 ? () => void onAction({ type: 'previous' }) : null,
  })

  return <NoticeView model={{ frame, state, blocksScans: Boolean(me?.notice.blocksScans) }} onFrame={onFrame} onAction={(action) => void onAction(action)} />
}
