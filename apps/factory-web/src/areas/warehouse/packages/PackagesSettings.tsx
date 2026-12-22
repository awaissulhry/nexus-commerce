'use client'

import { useCallback, useEffect, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { DISPATCH_NAMESPACES } from '../shipments/pickup/dispatch'
import { fetchRules, fetchWithoutKind, giveKind, saveRules, type PackageRules, type ProductsWithoutKind } from './api'
import { NS } from './model'
import { KindsWindow, PackagesSettingsView } from './view/PackagesSettingsView'
import { useOfficeWords } from './words'
import './packages.css'

/**
 * How packages are sent, a card of Carriers & shipping: `GET|PUT /shipping/package-rules` of the company (shipping.settings.view | manage)
 * and the products without a kind, each given one with the product's own route. Every press is saved at once and says so with its Undo.
 */
export function PackagesSettings({ companyId }: { readonly companyId: string }) {
  return (
    <WithMessages namespaces={[NS, ...DISPATCH_NAMESPACES]}>
      <Container companyId={companyId} />
    </WithMessages>
  )
}

function Container({ companyId }: { readonly companyId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const words = useOfficeWords()
  const { t } = words
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  const [rules, setRules] = useState<PackageRules | null>(null)
  const [failed, setFailed] = useState(false)
  const [couriers, setCouriers] = useState('')
  const [busy, setBusy] = useState(false)
  const [kinds, setKinds] = useState<{ readonly read: ProductsWithoutKind | null; readonly failed: boolean; readonly giving: string | null } | null>(null)

  const take = useCallback((value: PackageRules) => {
    setRules(value)
    setFailed(false)
    setCouriers((value.company.couriers ?? []).join('\n'))
  }, [])
  const load = useCallback(() => {
    fetchRules(api, companyId).then(take, () => setFailed(true))
  }, [api, companyId, take])
  useEffect(() => load(), [load])

  const save = async (now: PackageRules, change: Parameters<typeof saveRules>[3], back: Parameters<typeof saveRules>[3], message: string) => {
    setBusy(true)
    try {
      const after = await saveRules(api, companyId, now, change)
      take(after)
      doneWithUndo({ message, undo: async () => take(await saveRules(api, companyId, after, back)), onAnswer: load })
    } catch {
      toast(t('error.any'), 'danger')
      load()
    } finally {
      setBusy(false)
    }
  }
  // An open window only: a message's Undo may be pressed after it was closed.
  const readKinds = () => {
    fetchWithoutKind(api, companyId).then((read) => setKinds((now) => (now ? { read, failed: false, giving: null } : null)), () => setKinds((now) => (now ? { ...now, failed: true } : null)))
  }
  const give = async (product: ProductsWithoutKind['products'][number], kindId: string) => {
    setKinds((now) => (now ? { ...now, giving: product.id } : null))
    try {
      const { version } = await giveKind(api, product, kindId)
      const kind = kinds?.read?.kinds.find((entry) => entry.id === kindId)?.name ?? ''
      doneWithUndo({
        message: t('kinds.saved', { name: product.name, kind }),
        undo: async () => void (await giveKind(api, { id: product.id, version }, null)),
        onAnswer: () => {
          load()
          readKinds()
        },
      })
    } catch {
      toast(t('error.any'), 'danger')
    } finally {
      readKinds()
      load()
    }
  }

  return (
    <>
      <PackagesSettingsView
        words={words}
        rules={rules}
        failed={failed}
        couriers={couriers}
        mayManage={session.permissions.includes('shipping.settings.manage')}
        busy={busy}
        actions={{
          onSwitch: (on) => (rules ? void save(rules, { portalOn: on }, { portalOn: !on }, t(on ? 'settings.turnedOn' : 'settings.turnedOff')) : undefined),
          onCouriers: setCouriers,
          onSaveCouriers: () => (rules ? void save(rules, { couriers: couriers.split('\n').map((name) => name.trim()).filter(Boolean) }, { couriers: rules.company.couriers ?? [] }, t('settings.savedCouriers')) : undefined),
          onKinds: () => {
            setKinds({ read: null, failed: false, giving: null })
            readKinds()
          },
          onRetry: load,
        }}
      />
      {kinds ? <KindsWindow words={words} prefix={prefix} read={kinds.read} failed={kinds.failed} busy={kinds.giving} onGive={(product, kindId) => void give(product, kindId)} onClose={() => setKinds(null)} /> : null}
    </>
  )
}
