'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Disclosure } from '@nexus/ui/components'
import { Section } from '../../../../../lib/record-sections/Kit'
import { useProductWords } from '../product-words'

/**
 * owr-s4-8 (G4; lead 68's answer 4, plan.md § 2 "the product tabs keep their extra working parts in ONE closed 'More' section"): the
 * Compliance, Patterns and Versions & changes tabs draw the design's face first and today's working parts (documents, certificates,
 * pattern grades and files, Compare, Drift …) in ONE closed section at the bottom — nothing lost, the page short (as Overview's
 * "Variants and markets", S4 settle 12). It opens by itself when the address asks for it (`#<id>`: a link to those parts).
 */
export function MoreSection({ id, answer, info, children }: { id: string; answer: string; info: string; children: ReactNode }) {
  const { t } = useProductWords()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const follow = () => {
      if (window.location.hash !== `#${id}`) return
      setOpen(true)
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }))
    }
    follow()
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [id])
  return (
    <Section id={id} icon={<MoreHorizontal />} tone="slate" title={t('more.title')} answer={answer} info={<p>{info}</p>}>
      <Disclosure summary={t(open ? 'more.close' : 'more.open')} open={open} onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
        {children}
      </Disclosure>
    </Section>
  )
}
