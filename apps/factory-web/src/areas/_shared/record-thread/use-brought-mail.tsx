'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { SKIP_REASONS } from '@nexus/factory-domain/email-in/rules'
import { BROUGHT_MAIL_ASKS, BROUGHT_MAIL_WORDS } from '@nexus/factory-domain/threads/brought-mail'
import { twice } from '../../../lib/ahead/twice'
import { laterWindows } from '../../../lib/ahead/later-windows'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { chatPanelApiOf } from '../../../lib/chat-panel/api'
import { useLocale } from '../../../lib/i18n/provider'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { readsLists } from '../../../lib/i18n/program-lists'
import { afterNo, asksWhen, asksWho, BROUGHT_MAIL_NS, changed, emptyWork, heldBy, isDone, notKept, pricedOr, tooLarge, withWriters, type BroughtWork, type MailLook, type MailSaid, type Writer } from '../../../lib/record-thread/brought-mail/model'
import { BroughtMailWindow } from '../../../lib/record-thread/brought-mail/view/BroughtMailWindow'
import { useUndo } from '../../../lib/undo/use-undo'

readsLists(BROUGHT_MAIL_NS)

/**
 * "They wrote a mail…" on a record's chat (lib/record-thread/brought-mail): the window, the reading of a dropped mail and the one press that puts it in,
 * with the app's one Undo. What was pasted and not put in stays when the window is closed, until the page is left.
 */

const enc = encodeURIComponent
const leftOut = z.array(z.object({ name: z.string(), reason: z.enum(SKIP_REASONS) }))
const lookSchema = z.object({
  from: z.object({ address: z.string(), name: z.string().nullable() }),
  contactId: z.string().nullable(),
  at: z.string().nullable(),
  body: z.string(),
  cut: z.boolean(),
  files: z.array(z.object({ key: z.string(), name: z.string(), sizeBytes: z.number() })),
  leftOut,
  asks: z.array(z.enum(BROUGHT_MAIL_ASKS)),
  invoices: z.array(z.string()).catch([]),
})
const invoicesSchema = z.object({ files: z.array(z.object({ name: z.string(), content: z.string() })) })
/** The file as it lay in the mail. */
const fileOf = (one: { readonly name: string; readonly content: string }): File => new File([Uint8Array.from(atob(one.content), (sign) => sign.charCodeAt(0))], one.name)
/** Finance's window comes only for who asks for it: a record's page does not carry it. */
const { Part: InvoiceFromMail } = laterWindows(twice(() => import('./InvoiceFromMail').then((part) => part.InvoiceFromMail)), ({ files }) => files)
const putSchema = z.object({ messageId: z.string(), leftOut, subject: z.string().nullable(), text: z.string() })
const partySchema = z.object({ party: z.object({ contacts: z.array(z.object({ id: z.string(), name: z.string(), status: z.string() }).passthrough()).default([]) }).passthrough() })

type RecordKey = { readonly type: string; readonly id: string }
const mailsOf = (record: RecordKey): string => `/threads/${enc(record.type)}/${enc(record.id)}/mails`

const lookAtMail = (api: ApiClient, record: RecordKey, file: File): Promise<MailLook> => api.post(`${mailsOf(record)}/read`, { file, reread: true, schema: lookSchema })
const writersOf = async (api: ApiClient, partyId: string): Promise<Writer[]> =>
  (await api.get(`/parties/${enc(partyId)}`, { schema: partySchema })).party.contacts.flatMap((contact) => (contact.status === 'ACTIVE' ? [{ id: contact.id, name: contact.name }] : []))

/** The mail goes as its file, or as pasted words; who and when only where the mail does not say it. */
function putMail(api: ApiClient, record: RecordKey, work: BroughtWork, file: File | null): Promise<z.infer<typeof putSchema>> {
  const idempotencyKey = newIdempotencyKey()
  if (file) {
    const query = { ...(asksWho(work) ? { contactId: work.contactId } : {}), ...(asksWhen(work) ? { at: work.at } : {}), ...(work.sure ? { sure: true } : {}), ...(work.priced.length > 0 ? { priced: work.priced.join(',') } : {}) }
    return api.post(`${mailsOf(record)}/file`, { file, query, idempotencyKey, schema: putSchema })
  }
  return api.post(mailsOf(record), { body: { text: work.text, contactId: work.contactId, at: work.at, ...(work.sure ? { sure: true } : {}) }, idempotencyKey, schema: putSchema })
}

const codesOf = (error: unknown): string[] => (isApiError(error) ? error.issues.map(issuePath).flatMap((path) => (path.startsWith('refusal/') ? [path.slice('refusal/'.length)] : [])) : [])
/** The server's own words for its no; null: it was no answer to the mail (the line, a fault). */
const saidOf = (error: unknown): string | null => (isApiError(error) && (error.kind === 'conflict' || error.kind === 'forbidden') ? error.message : null)

export interface BroughtMail {
  /** Opens the window; with a file it reads that mail at once. */
  readonly open: (file?: File) => void
  readonly window: ReactNode
}

export function useBroughtMail({ api, record, party, partyHref, companyId = null, onDone, onPutIn }: { readonly api: ApiClient; readonly record: RecordKey; readonly party: { readonly id: string; readonly name: string } | null; readonly partyHref: string | null; /** Whose books the e-invoice of a mail is read into; null: not offered. */ readonly companyId?: string | null; readonly onDone: () => void; /** It went in: the page takes what the mail says; what comes back takes that away again (Undo). */ readonly onPutIn?: (mail: MailSaid) => () => void }): BroughtMail {
  const locale = useLocale()
  const it = locale === 'it' ? 'it' : 'en'
  const t = useMemo(() => createTranslator(locale, messagesFor(locale, [BROUGHT_MAIL_NS])[BROUGHT_MAIL_NS] ?? {}), [locale])
  const { doneWithUndo } = useUndo()
  const [shown, setShown] = useState<{ readonly now: string } | null>(null)
  const [work, setWork] = useState<BroughtWork | null>(null)
  const [writers, setWriters] = useState<Writer[] | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  /** The e-invoices of one mail (`mail`), while Finance's window has them; `taken`: the ones that lie in the books, by name. */
  const [invoices, setInvoices] = useState<{ readonly mail: File; readonly files: readonly File[]; readonly taken: readonly string[] } | null>(null)
  const [asking, setAsking] = useState(false)
  const file = useRef<File | null>(null)
  const partyId = party?.id ?? null
  // Another record's chat: nothing typed for the one before goes there.
  useEffect(() => {
    file.current = null
    setWork(null)
    setShown(null)
    setWriters(undefined)
    setInvoices(null)
  }, [record.type, record.id, partyId])

  useEffect(() => {
    if (!shown || !partyId || writers !== undefined) return
    let gone = false
    writersOf(api, partyId).then(
      (found) => {
        if (gone) return
        setWriters(found)
        setWork((now) => now && withWriters(now, found))
      },
      () => !gone && setWriters(null),
    )
    return () => void (gone = true)
  }, [api, shown, partyId, writers])

  const read = useCallback(
    async (mail: File) => {
      file.current = mail
      setInvoices(null)
      const put = (next: BroughtWork['file'], asks: BroughtWork['asks'] = []) => file.current === mail && setWork((now) => now && { ...now, file: next, asks, sure: false, priced: [], said: null })
      if (tooLarge(mail)) return void put({ state: 'refused', name: mail.name, why: BROUGHT_MAIL_WORDS.TOO_BIG[it] })
      put({ state: 'reading', name: mail.name })
      try {
        const look = await lookAtMail(api, record, mail)
        put({ state: 'read', name: mail.name, look }, look.asks)
      } catch (error) {
        put({ state: 'refused', name: mail.name, why: saidOf(error) })
      }
    },
    [api, record, it],
  )

  const open = useCallback(
    (mail?: File) => {
      const now = new Date().toISOString()
      setShown({ now })
      setWork((kept) => (kept ? { ...kept, said: null } : emptyWork(now, writers ?? [])))
      if (mail) void read(mail)
    },
    [read, writers],
  )

  /** Over: nothing of this mail waits in the window any more. */
  function leave(): void {
    file.current = null
    setWork(null)
    setShown(null)
    setInvoices(null)
  }

  async function readIn(): Promise<void> {
    const mail = file.current
    if (!mail || asking) return
    setAsking(true)
    try {
      const { files } = await api.post(`${mailsOf(record)}/invoices`, { file: mail, reread: true, schema: invoicesSchema })
      // Another mail stands here now, or none: this answer is nobody's.
      if (file.current === mail) setInvoices({ mail, files: files.map(fileOf), taken: [] })
    } catch (error) {
      if (file.current === mail) setWork((now) => now && { ...now, said: saidOf(error) ?? t('notOut') })
    } finally {
      setAsking(false)
    }
  }

  /** Some of them are in, or their Undo was answered (`out`): that says something of its own mail alone, also when another one stands here by then. */
  function taken(mail: File, names: readonly string[], out: boolean): void {
    if (file.current !== mail) return
    if (!out && work && isDone(work, names)) return leave()
    setInvoices((now) => (now?.mail === mail ? { ...now, taken: out ? now.taken.filter((name) => !names.includes(name)) : names } : now))
  }

  async function put(): Promise<void> {
    if (!work || busy || heldBy(work, new Date())) return
    setBusy(true)
    try {
      const { messageId, leftOut: out, ...said } = await putMail(api, record, work, file.current)
      // An e-invoice that is in went another way: it is no file that was lost.
      const without = notKept({ leftOut: out, invoices: invoices?.mail === file.current ? invoices.taken : [] })
      const takeBack = onPutIn?.(said)
      leave()
      onDone()
      doneWithUndo({
        message: without.length > 0 ? t('doneWithout', { count: without.length, files: without.map((part) => part.name).join(', ') }) : t('done'),
        undo: async () => {
          await chatPanelApiOf(api, 'office').deleteMessage(messageId, 'EVERYONE')
          takeBack?.()
        },
        undone: t('undone'),
        onAnswer: onDone,
      })
    } catch (error) {
      setWork((now) => now && afterNo(now, codesOf(error), saidOf(error) ?? t('failed')))
    } finally {
      setBusy(false)
    }
  }

  const window = useMemo(() => (shown && work && party ? { shown, work, party } : null), [shown, work, party])
  return {
    open,
    window: window && (
      <>
        <BroughtMailWindow
          work={window.work}
          party={window.party.name}
          writers={writers === undefined ? [] : writers}
          partyHref={partyHref}
          busy={busy}
          asking={asking}
          now={window.shown.now}
          onChange={(by) => setWork((now) => now && changed(now, by))}
          onSure={(sure) => setWork((now) => now && { ...now, sure })}
          onPriced={(key, on) => setWork((now) => now && pricedOr(now, key, on))}
          onInvoices={() => void readIn()}
          onFile={(mail) => void read(mail)}
          onAgain={() => file.current && void read(file.current)}
          onNoFile={() => {
            file.current = null
            setInvoices(null)
            setWork((now) => now && { ...now, file: null, asks: [], sure: false, priced: [], said: null })
          }}
          onPut={() => void put()}
          onClose={() => setShown(null)}
        />
        {invoices && companyId && (
          <Suspense fallback={null}>
            <InvoiceFromMail api={api} companyId={companyId} files={invoices.files} onTaken={(names, out = false) => taken(invoices.mail, names, out)} />
          </Suspense>
        )}
      </>
    ),
  }
}
