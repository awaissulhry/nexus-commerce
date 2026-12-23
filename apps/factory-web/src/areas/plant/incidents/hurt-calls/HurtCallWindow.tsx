'use client'

import { useEffect, useRef, useState } from 'react'
import { AudioLines, Image as ImageIcon } from 'lucide-react'
import { Banner, KeyValue } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../record-panels/i18n'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useOfficeApi } from '../../../../lib/session/context'
import { problemOf, readProblemOf } from '../model'
import { INCIDENT_NAMESPACES, PeopleLaw, useWhen, useWords } from '../view/parts'
import { hurtCallFileAddress, openHurtCall, type OpenedCalls } from './api'
import './hurt-calls.css'

export type OpenedState = { readonly state: 'reading' } | { readonly state: 'error'; readonly problem: string } | { readonly state: 'open'; readonly value: OpenedCalls }

/** What was said in the calls of one accident: who called, the words, the answer, the photos and voice notes. */
export function OpenedCallsView({ opened, problem, onFile }: { opened: OpenedState; problem: string | null; onFile?: ((callId: string, fileId: string) => void) | undefined }) {
  const t = useWords()
  const when = useWhen()
  if (opened.state === 'reading') {
    return (
      <p role="status">
        <Spinner /> {t('hurtCall.reading')}
      </p>
    )
  }
  if (opened.state === 'error') return <Banner tone="danger" title={t(opened.problem)} />
  return (
    <div className="fw-hurtcalls-open">
      {problem ? <Banner tone="danger" title={t(problem)} /> : null}
      {opened.value.calls.map((call) => (
        <section key={call.id} aria-label={t('hurtCall.called', { at: when.at(call.calledAt) })}>
          <h3>{t('hurtCall.called', { at: when.at(call.calledAt) })}</h3>
          {call.erased ? (
            <p>{t('hurtCall.erased')}</p>
          ) : (
            <KeyValue
              columns={1}
              labelCase="sentence"
              items={[
                { label: t('hurtCall.who'), value: call.caller ?? t('hurtCall.namesNobody') },
                { label: t('hurtCall.words'), value: call.words ?? '—' },
                { label: t('hurtCall.answer'), value: call.answer ?? '—' },
                ...(call.files.length === 0
                  ? []
                  : [
                      {
                        label: t('hurtCall.files'),
                        value: (
                          <span className="fw-hurtcalls-acts">
                            {call.files.map((file, index) => (
                              <Button key={file.id} size="sm" onClick={() => onFile?.(call.id, file.id)}>
                                {file.kind === 'AUDIO' ? <AudioLines size={14} aria-hidden /> : <ImageIcon size={14} aria-hidden />} {t(file.kind === 'AUDIO' ? 'hurtCall.voice' : 'hurtCall.photo', { n: index + 1 })}
                              </Button>
                            ))}
                          </span>
                        ),
                      },
                    ]),
              ]}
            />
          )}
        </section>
      ))}
      <p>
        {t(opened.value.recorded ? 'hurtCall.recorded' : 'hurtCall.nothingLeft')} <PeopleLaw />
      </p>
    </div>
  )
}

/** The window over the list or the report: it asks once when it opens (the opening is recorded), and forgets everything when it closes. */
interface HurtCallWindowProps { callId: string; onClose: () => void }

/** It stands beside a page, not in it, so it brings the words itself. */
export function HurtCallWindow(props: HurtCallWindowProps) {
  return (
    <WithMessages namespaces={INCIDENT_NAMESPACES}>
      <HurtCall {...props} />
    </WithMessages>
  )
}

function HurtCall({ callId, onClose }: HurtCallWindowProps) {
  const api = useOfficeApi()
  const t = useWords()
  const [opened, setOpened] = useState<OpenedState>({ state: 'reading' })
  const [problem, setProblem] = useState<string | null>(null)
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (asked.current === callId) return
    asked.current = callId
    openHurtCall(api, callId).then(
      (value) => setOpened({ state: 'open', value }),
      (error: unknown) => setOpened({ state: 'error', problem: readProblemOf(error) }),
    )
  }, [api, callId])

  const openFile = async (ofCall: string, fileId: string) => {
    // A new tab at once (the press's own), then the address of one minute.
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    setProblem(null)
    try {
      const url = await hurtCallFileAddress(api, ofCall, fileId)
      if (tab) tab.location.href = url
      else window.open(url, '_blank', 'noopener')
    } catch (error) {
      tab?.close()
      setProblem(problemOf(error).key)
    }
  }

  return (
    <Modal open onClose={onClose} title={t('hurtCall.openTitle')} size="sm" footer={<Button onClick={onClose}>{t('hurtCall.close')}</Button>}>
      <OpenedCallsView opened={opened} problem={problem} onFile={(ofCall, fileId) => void openFile(ofCall, fileId)} />
    </Modal>
  )
}
