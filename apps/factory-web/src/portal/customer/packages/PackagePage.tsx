'use client'

import { Suspense, useCallback, useState } from 'react'
import { Hand, RefreshCw, RotateCcw } from 'lucide-react'
import { Card, EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import Link from 'next/link'
import { isApiError } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalBand, usePortalFrame, type PortalBandAction } from '../../shell/frame'
import { answerPackage, fetchPackage, type Pack } from './api'
import { hrefOf, NS, packName, picksOf, readsPackages, STAGE_TONE } from './model'
import { PackagesClosed } from './PackagesPage'
import { sendLabel, usePackageActs, useRead } from './use-packages'
import { PackageView } from './view/PackageView'
import { Failed, Reading } from './view/parts'
import { usePackageWords } from './words'
import './packages.css'

/** `/p/<party>/packages/<id>` — one package, from sent to arrived; its one act of now stands in the band ("Yes, send it so", "Take it back" …). */
export function PackageRoute({ packageId }: { readonly packageId: string }) {
  return (
    <WithMessages namespaces={[NS, 'portal', 'portal-account', 'ds-words']}>
      <Suspense fallback={null}>
        <Gate packageId={packageId} />
      </Suspense>
    </WithMessages>
  )
}

function Gate({ packageId }: { readonly packageId: string }) {
  const frame = usePortalFrame()
  return readsPackages(frame) ? <PackagePage packageId={packageId} /> : <PackagesClosed />
}

/** The package, or that it is not here (a wrong address, another company's): not a failure to try again. */
type Found = { readonly pack: Pack } | { readonly gone: true }

function PackagePage({ packageId }: { readonly packageId: string }) {
  const words = usePackageWords()
  const { t } = words
  const { api, prefix, me, refreshTasks } = usePortalFrame()
  const { read, reload, put } = useRead<Found>(
    useCallback(
      (signal: AbortSignal) =>
        fetchPackage(api, packageId, signal).then(
          (pack): Found => ({ pack }),
          (error: unknown): Found => {
            if (isApiError(error) && error.kind === 'not_found') return { gone: true }
            throw error
          },
        ),
      [api, packageId],
    ),
  )
  const pack = read.value && 'pack' in read.value ? read.value.pack : null
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({})
  const [answering, setAnswering] = useState(false)
  const acts = usePackageActs(words, (next) => (next ? put({ pack: next }) : reload()))

  const answer = async (asked: Pack) => {
    setAnswering(true)
    try {
      const next = await answerPackage(api, asked.id, asked.version, picksOf(asked, chosen))
      setChosen({})
      put({ pack: next })
      acts.said(next, t('done.yes'))
      refreshTasks()
    } catch (error) {
      acts.failed(error)
      reload()
    } finally {
      setAnswering(false)
    }
  }
  const [labelling, setLabelling] = useState(false)
  const onLabel = async (file: File) => {
    if (!pack) return
    setLabelling(true)
    try {
      const next = await sendLabel(api, pack.id, file)
      put({ pack: next })
      acts.said(next, t('done.label'))
    } catch (error) {
      acts.failed(error)
    } finally {
      setLabelling(false)
    }
  }

  const waits = answering || acts.busy !== null ? t('held.busy') : null
  const actions = (asked: Pack): PortalBandAction[] => {
    if (me.preview) return []
    const back: PortalBandAction = { id: 'back', label: t('band.takeBack'), icon: <RotateCcw size={16} aria-hidden />, onClick: () => acts.onTakeBack(asked), heldReason: waits }
    if (asked.may.answer) return [...(asked.may.takeBack ? [back] : []), { id: 'yes', label: t('band.yes'), variant: 'primary', onClick: () => void answer(asked), heldReason: waits }]
    if (asked.may.takeBack) return [...(asked.may.change ? [{ id: 'change', label: t('band.change'), href: hrefOf(prefix, { change: asked.id }) }] : []), back]
    if (asked.may.stop && !asked.stopAsked) return [{ id: 'stop', label: t('band.stop'), icon: <Hand size={16} aria-hidden />, onClick: () => acts.onStop(asked), heldReason: waits }]
    return asked.may.sendAgain ? [{ id: 'again', label: t('band.again'), icon: <RefreshCw size={16} aria-hidden />, variant: asked.stage === 'REFUSED' ? 'primary' : 'secondary', href: hrefOf(prefix, { again: asked.id }) }] : []
  }
  const name = pack ? packName(t, pack.seq) : t('title')
  usePortalBand({
    title: name,
    back: { href: hrefOf(prefix, { tab: pack?.stage === 'ARRIVED' || pack?.stage === 'TAKEN_BACK' ? 'arrived' : 'mine' }), label: t('band.back') },
    status: pack ? { label: t(`stage.${pack.stage}`), tone: STAGE_TONE[pack.stage] } : null,
    actions: pack ? actions(pack) : [],
  })

  if (read.state === 'failed') return <Failed t={t} onRetry={reload} />
  if (read.value === null) return <Reading />
  if (!pack)
    return (
      <Card padded>
        <EmptyState
          title={t('error.gone')}
          description={t('error.goneText')}
          action={
            <Button asChild size="sm">
              <Link href={hrefOf(prefix, { tab: 'mine' })}>{t('tab.mine')}</Link>
            </Button>
          }
        />
      </Card>
    )
  return (
    <PackageView
      words={words}
      prefix={prefix}
      pack={pack}
      chosen={chosen}
      busy={labelling ? 'label' : answering ? 'answer' : acts.busy}
      onChoose={(lineId, offerId) => setChosen((current) => ({ ...current, [lineId]: offerId }))}
      onCopy={acts.onCopy}
      onReceived={acts.onReceived}
      onLabel={(file) => void onLabel(file)}
    />
  )
}
