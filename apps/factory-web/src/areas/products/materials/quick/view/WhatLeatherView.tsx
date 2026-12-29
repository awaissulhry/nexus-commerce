'use client'

import { Check } from 'lucide-react'
import { Banner, Card } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import { useT } from '../../../../../lib/i18n/provider'
import '../quick.css'
import { leatherPatch, type LeatherAnswers } from '../model'
import { LeatherPicks } from './LeatherPicks'

/** The four facts nobody wrote yet, each a pick, with one press. View only. */
export function WhatLeatherView(props: {
  readonly name: string
  readonly may: boolean
  readonly answers: LeatherAnswers
  readonly facts: LeatherFacts
  readonly busy: boolean
  readonly problem: string | null
  readonly onAnswers: (answers: LeatherAnswers) => void
  readonly onSave: () => void
}) {
  const t = useT('products')
  const { name, may, answers, facts, busy, problem } = props
  if (!may) return <Banner tone="warning" title={t('leather.what.title')}>{t('leather.what.mayNot')}</Banner>
  const held = leatherPatch(answers) ? (busy ? t('held.busy') : null) : t('leather.what.held')
  return (
    <Card padded>
      <section className="fw-mq fw-mq-alone" aria-label={t('leather.what.title')}>
        <b>{t('leather.what.title')}</b>
        <p className="fw-mq-hint">{t('leather.what.why', { name })}</p>
        {problem ? <Banner tone="danger" title={t(problem)} /> : null}
        <LeatherPicks answers={answers} facts={facts} onAnswers={props.onAnswers} />
        <div className="fw-mq-act">
          <Button variant="primary" heldReason={held} onClick={props.onSave}>
            <Check size={14} aria-hidden /> {t('leather.what.save')}
          </Button>
        </div>
      </section>
    </Card>
  )
}
