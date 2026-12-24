'use client'

/**
 * Where a rule is made or changed. The addresses are the ones other pages and links use: `?builder=new` and `?ruleId=<id>`.
 * The maker of rules is a part of its own; the Bids page only opens it, and says what was saved.
 */
import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'

interface MakerProps { slug: string; ruleId?: string; initialMarket?: string; onClose?: () => void; onSaved?: (id: string, kind: 'created' | 'updated') => void }
const RuleBuilder = dynamic<MakerProps>(() => import('../../_shared/RuleBuilder').then((m) => m.RuleBuilder as unknown as ComponentType<MakerProps>), { ssr: false })

export function Maker({ ruleId, market, onClose, onSaved }: { ruleId: string | null; market: string; onClose: () => void; onSaved: (id: string, kind: 'made' | 'changed') => void }) {
  return <RuleBuilder slug="bid" ruleId={ruleId ?? undefined} initialMarket={market !== 'all' ? market : undefined} onClose={onClose} onSaved={(id, kind) => onSaved(id, kind === 'created' ? 'made' : 'changed')} />
}
