'use client'

import { useState } from 'react'
import { Button } from '@nexus/ui/primitives'
import { useOfficeSession } from '../../lib/session/context'
import { useT } from '../../lib/i18n/provider'
import { WithMessages } from '../i18n'
import { maySayProtection, SAY_PROTECTION_NS, untickedAtFirst } from './model'
import { useSayProtection } from './use-say-protection'
import { ManyProtection, type AskedProduct } from './view/ManyProtection'
import { ProtectionQuestion } from './view/ProtectionQuestion'

/**
 * "Does it protect the rider?" for ONE product, on the page that stopped for it: two answers, one press, and an Undo at the foot of the
 * page. Then the page reads again and asks what the answer needs (a standard and a certificate, or nothing).
 */
export function ProtectionAct(props: { readonly styleId: string; /** The page asks the question itself. */ readonly asked?: boolean; readonly onSaid: () => void }) {
  return (
    <WithMessages namespaces={[SAY_PROTECTION_NS]}>
      <One {...props} />
    </WithMessages>
  )
}

function One({ styleId, asked = false, onSaid }: { readonly styleId: string; readonly asked?: boolean; readonly onSaid: () => void }) {
  const session = useOfficeSession()
  const { say, busy, problem } = useSayProtection(onSaid)
  return <ProtectionQuestion model={{ may: maySayProtection(session.permissions), busy, problem, asked }} onSay={(protects) => void say([styleId], protects)} />
}

/** On the product's own page: somebody said "no" without a reason. Who may answer looks once more, in the window of the list. */
export function ProtectionAgain(props: { readonly product: AskedProduct; readonly onSaid: () => void }) {
  return (
    <WithMessages namespaces={[SAY_PROTECTION_NS]}>
      <Again {...props} />
    </WithMessages>
  )
}

function Again({ product, onSaid }: { readonly product: AskedProduct; readonly onSaid: () => void }) {
  const session = useOfficeSession()
  const t = useT(SAY_PROTECTION_NS)
  const [open, setOpen] = useState(false)
  if (!maySayProtection(session.permissions)) return null
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {t('again')}
      </Button>
      {open ? <Many products={[product]} onSaid={onSaid} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

/** The same for MANY: the ticked rows of the list by name, and one answer for them. */
export function ProtectionWindow(props: { readonly products: readonly AskedProduct[]; readonly onSaid: () => void; readonly onClose: () => void }) {
  return (
    <WithMessages namespaces={[SAY_PROTECTION_NS]}>
      <Many {...props} />
    </WithMessages>
  )
}

function Many({ products, onSaid, onClose }: { readonly products: readonly AskedProduct[]; readonly onSaid: () => void; readonly onClose: () => void }) {
  const [out, setOut] = useState<ReadonlySet<string>>(() => untickedAtFirst(products))
  const { say, busy, problem } = useSayProtection(onSaid)
  const ticked = new Set(products.flatMap((product) => (out.has(product.id) ? [] : [product.id])))
  return (
    <ManyProtection
      model={{ products, ticked, busy, problem }}
      actions={{
        onClose,
        onTickAll: () => setOut(new Set()),
        onTick: (id, on) => setOut((now) => new Set(on ? [...now].filter((one) => one !== id) : [...now, id])),
        onSay: async (protects) => {
          if (await say([...ticked], protects)) onClose()
        },
      }}
    />
  )
}
