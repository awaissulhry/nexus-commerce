'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { OctagonX } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLiveChanges } from '../../record-panels/live'
import { WithMessages } from '../../record-panels/i18n'
import type { ApiClient } from '../api/client'
import { formatDate } from '../i18n/format'
import { useLocale, useT } from '../i18n/provider'
import { Avatar } from '../record-thread/parts/Avatar'
import { useUndo } from '../undo/use-undo'
import { WindowShell } from '../window-shell/view/WindowShell'
import { designerContactApiOf } from './api'
import { ContactMenu } from './ContactMenu'
import { DESIGNER_CONTACT_NS, untilKey } from './model'
import type { Contact } from './schemas'
import './designer-contact.css'

/**
 * "Every open door on one page" (People › People by customer): each designer with a contact, their customer, for which order, until when, with the
 * same small menu; "Stop all…" shows the list first, then ends every one at once, with Undo.
 */
const WORDS: readonly string[] = [DESIGNER_CONTACT_NS]

export function OpenContacts({ api }: { readonly api: ApiClient }) {
  return (
    <WithMessages namespaces={WORDS}>
      <List api={api} />
    </WithMessages>
  )
}

function List({ api }: { readonly api: ApiClient }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const locale = useLocale()
  const port = useMemo(() => designerContactApiOf(api), [api])
  const { doneWithUndo } = useUndo()
  const [read, setRead] = useState<{ readonly contacts: readonly Contact[]; readonly capped: boolean } | null | 'failed'>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const load = useCallback(
    (signal?: AbortSignal) => {
      port
        .open(signal)
        .then(setRead)
        .catch(() => {
          if (!signal?.aborted) setRead((now) => (now === null ? 'failed' : now))
        })
    },
    [port],
  )
  useEffect(() => {
    const control = new AbortController()
    load(control.signal)
    return () => control.abort()
  }, [load])
  useLiveChanges({ onChange: (change) => (change.type === 'thread.designer_contact' ? load() : undefined), onReconnect: () => load() })

  const rows = read && read !== 'failed' ? read.contacts : []
  const until = (contact: Contact) => t(untilKey(contact), { day: contact.untilDay ? formatDate(`${contact.untilDay}T12:00:00Z`, { locale }) : '' })
  const stopAll = () => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    port
      .stopAll()
      .then(({ actId, stopped }) => {
        setAsking(false)
        load()
        if (actId) doneWithUndo({ message: t('said.stopped', { count: stopped }), undo: async (key) => void (await port.undo(actId, key)), onAnswer: () => load() })
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false))
  }

  return (
    <section className="fw-pbc-rights" aria-labelledby="fw-dc-open-h">
      <div className="fw-pbc-rights-head">
        <h2 id="fw-dc-open-h" className="fw-pbc-rights-title">
          {t('open.title')}
        </h2>
      </div>
      {read === null ? (
        <p className="fw-dc-note" role="status">
          {t('open.reading')}
        </p>
      ) : read === 'failed' ? (
        <p className="fw-dc-note is-bad" role="alert">
          {t('open.failed')}{' '}
          <Button
            size="sm"
            onClick={() => {
              setRead(null)
              load()
            }}
          >
            {t('open.retry')}
          </Button>
        </p>
      ) : rows.length === 0 ? (
        <p className="fw-dc-note">{t('open.none')}</p>
      ) : (
        <>
          <table className="fw-dc-table">
            <thead>
              <tr>
                {['designer', 'customer', 'for', 'until', 'contact'].map((column) => (
                  <th key={column} scope="col">
                    {t(`open.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((contact) => (
                <tr key={contact.contactId}>
                  <td>
                    <span className="fw-dc-card-h">
                      <Avatar name={contact.user.name} size="sm" /> <b>{contact.user.name}</b>
                    </span>
                  </td>
                  <td>{contact.party.name}</td>
                  <td>{contact.record ? contact.record.label : t('open.allOrders')}</td>
                  <td>{until(contact)}</td>
                  <td>
                    <ContactMenu
                      api={port}
                      designer={contact.user}
                      party={{ id: contact.party.id, name: contact.party.name }}
                      order={contact.record ? { type: contact.record.type, id: contact.record.id } : null}
                      step={contact.step}
                      contact={{ step: contact.step, here: contact.record ? contact : null, all: contact.record ? null : contact }}
                      mayChange
                      onChanged={() => load()}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="fw-dc-foot">
            <span>{read.capped ? t('open.capped') : t('open.says')}</span>
            <Button size="sm" onClick={() => setAsking(true)}>
              <OctagonX size={14} aria-hidden /> {t('open.stopAll')}
            </Button>
          </div>
        </>
      )}
      <WindowShell open={asking} onClose={() => (busy ? undefined : setAsking(false))} icon={OctagonX} tone="red" title={t('open.window')} act={{ words: t('open.stop', { count: rows.length }), onAct: stopAll, danger: true, busy }}>
        <p className="fw-dc-note">{t('open.windowSays')}</p>
        <ul className="fw-dc-people">
          {rows.map((contact) => (
            <li key={contact.contactId} className="fw-dc-person">
              <span className="fw-dc-who">
                <b>{contact.user.name}</b>
                <small>{`${contact.party.name} · ${contact.record ? contact.record.label : t('open.allOrders')} · ${until(contact)}`}</small>
              </span>
            </li>
          ))}
        </ul>
        {failed ? (
          <p className="fw-dc-note is-bad" role="alert">
            {t('menu.failed')}
          </p>
        ) : null}
      </WindowShell>
    </section>
  )
}
