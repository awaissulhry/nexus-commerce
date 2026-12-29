'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { downloadLink } from '../../../record-panels/api'
import { useLiveChanges } from '../../../record-panels/live'
import { storeUrl } from '../../../record-panels/store'
import { answerProblem, assignMail, findRecords, getMail, listMail, readProblem, rejectMail, releaseMail } from './api'
// B-TH-224: whether the open mail became a request ("Open in Incoming").
import { requestMadeOf } from '../mail/create-inquiry/api'
// B-TH-239: toSortCountOf — the "Mail to sort" tile's own count (one rule with Incoming's notice).
import { isMailChange, mailReads, MAY_NOT_SORT, toSortCountOf, type MailDetail, type MailFilter, type MailSummary, type MailToSortViewModel, type RecordCandidate, type ToSortCount } from './model'
import { MailToSortView } from './view/MailToSortView'
// B-W2b-397: the team inboxes, the capture address and Create an inquiry.
import { companyPrefix } from '../../../lib/session/session'
import { useCaptureAddress } from '../mail/capture/use-capture'
import { useTeamInbox } from '../mail/team-inbox/use-team-inbox'

type Notice = NonNullable<MailToSortViewModel['notice']>

/**
 * `/w/<company>/home/mail-to-sort` (SCR-019): loads the mail to sort through the API client (email.triage over the
 * mail's company; the API filters), opens one, and sends the person's answer with the mail's version as read. The list
 * and the open mail are read again when the live stream says a mail was sorted (`email.inbound_sorted`), and after every
 * answer; an answer that met a mail moved meanwhile reads it again and says so (COL-078). `?open=<id>` opens one mail
 * (Today's mail rows link here).
 */
export function MailToSort() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const [filter, setFilter] = useState<MailFilter>('all')
  const [mails, setMails] = useState<{ items: MailSummary[] | null; cursor: string | null; problem: string | null }>({ items: null, cursor: null, problem: null })
  const [open, setOpen] = useState<MailToSortViewModel['open']>(null)
  const [candidates, setCandidates] = useState<RecordCandidate[] | null>(null)
  const [candidatesProblem, setCandidatesProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [showPictures, setShowPictures] = useState(false)
  // B-W2b-397: the company's team inboxes (email.triage) and its capture address (email.send).
  const companyId = session.company?.id ?? null
  const prefix = companyPrefix(session.company?.code ?? '')
  const canInquiry = held.has('sales.inquiries.manage')
  const inboxes = useTeamInbox(api, { companyId, me: session.user.id, prefix, enabled: held.has('email.triage'), canInquiry })
  const capture = useCaptureAddress(api, companyId, held.has('email.send') || held.has('email.inboxes.manage'))
  const filterRef = useRef(filter)
  filterRef.current = filter
  const openRef = useRef(open)
  openRef.current = open
  // gh-b-12: without email.triage the page says so at once and asks nothing (the list and a mail were read and answered 403).
  const reads = mailReads(held)

  // B-TH-239: the tile counts the first page of what waits — read with the list when it shows all, else on its own (one more read).
  const [toSort, setToSort] = useState<ToSortCount>({ count: null, more: false })
  const loadToSort = useCallback(async () => {
    try {
      setToSort(toSortCountOf(await listMail(api, 'all', null)))
    } catch {
      // A failed count keeps the last one known ("—" before any): the list itself says what failed.
    }
  }, [api])
  const loadList = useCallback(
    async (more = false, cursor: string | null = null) => {
      if (reads === 'held') return setMails({ items: null, cursor: null, problem: MAY_NOT_SORT })
      const wanted = filterRef.current
      if (!more && wanted !== 'all') void loadToSort()
      try {
        const page = await listMail(api, wanted, more ? cursor : null)
        if (!more && wanted === 'all') setToSort(toSortCountOf(page))
        if (wanted !== filterRef.current) return
        setMails((current) => ({ items: more && current.items ? [...current.items, ...page.mails] : page.mails, cursor: page.nextCursor, problem: null }))
      } catch (error) {
        setMails((current) => ({ ...current, problem: readProblem(error) }))
      }
    },
    [api, loadToSort, reads],
  )
  // B-TH-224: the request each opened mail became (null: none; absent: not read), for "Open in Incoming".
  const [made, setMade] = useState<Readonly<Record<string, { id: string; number: string } | null>>>({})
  const loadDetail = useCallback(
    async (id: string) => {
      if (reads === 'held') return setOpen((current) => (current?.id === id ? { id, detail: null, problem: MAY_NOT_SORT } : current))
      try {
        const detail = await getMail(api, id)
        if (openRef.current?.id === id) setOpen({ id, detail, problem: null })
        if (canInquiry && !detail.closed && detail.thread?.recordType !== 'Inquiry')
          requestMadeOf(api, id)
            .then((request) => setMade((now) => ({ ...now, [id]: request })))
            .catch(() => undefined)
      } catch (error) {
        if (openRef.current?.id === id) setOpen({ id, detail: null, problem: readProblem(error) })
      }
    },
    [api, canInquiry, reads],
  )

  useEffect(() => {
    setMails({ items: null, cursor: null, problem: null })
    void loadList()
  }, [filter, loadList])

  // `?open=<mail id>` (Today opens a mail to sort here): that mail's review opens at once.
  const askedOpen = useSearchParams()?.get('open') ?? null
  useEffect(() => {
    if (!askedOpen) return
    setOpen({ id: askedOpen, detail: null, problem: null })
    void loadDetail(askedOpen)
  }, [askedOpen, loadDetail])

  useLiveChanges({
    onChange: (change) => {
      if (!isMailChange(change)) return
      void loadList()
      const current = openRef.current
      if (current && change.fields.inboundEmailId === current.id) void loadDetail(current.id)
    },
    onReconnect: () => {
      void loadList()
      if (openRef.current) void loadDetail(openRef.current.id)
    },
  })

  /** Runs one answer; on success the mail leaves the list (or moves place) and the detail closes. */
  const answer = async (mail: MailDetail, run: () => Promise<MailDetail>, done: (result: MailDetail) => Notice): Promise<boolean> => {
    setBusy(true)
    setNotice(null)
    try {
      const result = await run()
      setNotice(done(result))
      setOpen(null)
      void loadList()
      return true
    } catch (error) {
      const problem = answerProblem(error)
      setNotice({ key: problem.key, tone: problem.tone })
      if (problem.reload) {
        void loadList()
        void loadDetail(mail.id)
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  // The records an assign may go to, for what was typed; the newest search wins (an older answer is dropped).
  const searchSeq = useRef(0)
  const searchRecords = (query: string) => {
    const mine = ++searchSeq.current
    setCandidatesProblem(null)
    findRecords(api, query)
      .then((found) => {
        if (mine === searchSeq.current) setCandidates(found)
      })
      .catch((error: unknown) => {
        if (mine === searchSeq.current) setCandidatesProblem(readProblem(error))
      })
  }

  const model: MailToSortViewModel = {
    filter,
    mails: { items: mails.items, more: mails.cursor !== null, problem: mails.problem },
    open: open?.detail ? { ...open, detail: { ...open.detail, inquiry: made[open.id] ?? null } } : open,
    canWrite: held.has('threads.post'),
    canReadFiles: held.has('files.read'),
    assign: { candidates, problem: candidatesProblem },
    busy,
    notice,
    showPictures,
    inboxes: inboxes.model,
    capture,
    prefix,
    canInquiry,
    toSort, // B-TH-239
  }

  return (
    <MailToSortView
      model={model}
      actions={{
        onFilter: (next) => {
          setOpen(null)
          setFilter(next)
        },
        onOpen: (id) => {
          setShowPictures(false)
          setOpen({ id, detail: null, problem: null })
          void loadDetail(id)
        },
        onClose: () => setOpen(null),
        onMore: () => void loadList(true, mails.cursor),
        onRetry: () => {
          setMails({ items: null, cursor: null, problem: null })
          void loadList()
        },
        onAssignOpen: () => {
          setCandidates(null)
          searchRecords('')
        },
        onAssignSearch: searchRecords,
        onAssign: (mail, record) => answer(mail, () => assignMail(api, mail, record), () => ({ key: 'mailToSort.notice.assigned', tone: 'success' })),
        onRelease: (mail, reason) =>
          answer(
            mail,
            () => releaseMail(api, mail, reason),
            (result) => ({ key: result.status === 'MATCHED' ? 'mailToSort.notice.releasedThread' : 'mailToSort.notice.releasedList', tone: 'success' }),
          ),
        onReject: (mail, reason, note) => answer(mail, () => rejectMail(api, mail, reason, note), () => ({ key: `mailToSort.notice.rejected.${reason}`, tone: 'success' })),
        onPassOn: async (mail, change) => {
          setBusy(true)
          const why = (await inboxes.actions.onPassOn?.(mail, change)) ?? null
          setBusy(false)
          if (why === null) setNotice({ key: 'mailToSort.notice.passed', tone: 'success' })
          else void loadDetail(mail.id)
          void loadList()
          return why
        },
        onDownload: (fileId) => {
          downloadLink(api, fileId)
            .then(({ download }) => {
              const anchor = document.createElement('a')
              anchor.href = storeUrl(download.url)
              anchor.rel = 'noopener'
              document.body.appendChild(anchor)
              anchor.click()
              anchor.remove()
            })
            .catch((error: unknown) => setNotice({ key: answerProblem(error).key, tone: 'danger' }))
        },
        onShowPictures: setShowPictures,
        onDismissNotice: () => setNotice(null),
        inboxes: inboxes.actions,
      }}
    />
  )
}
