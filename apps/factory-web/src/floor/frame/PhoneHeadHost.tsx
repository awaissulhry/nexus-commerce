'use client'

import { useEffect, useRef } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { fetchBasketHome } from '../basket/api'
import { DepartmentPickWindow } from '../basket/home/view/DepartmentPick'
import { keptProfileOf, wantProfile } from '../me/api'
import { headDepartmentOf, phoneHead, useDepartmentPickWith, usePhoneHead } from './phone-head'

/**
 * owb-fl-lm1 — the phone head's host, ONE per floor app (FloorApp mounts it inside its words and context, beside the page): on a phone
 * page (`on`), the first time a person's head is drawn without their department, it asks the server once (`GET
 * /production/baskets/home` names the session's department; the basket home's own read writes it too), and their team once (`GET
 * /floor/me/profile`, the read Me keeps). It holds the department window that the head's pill opens from any page. Nothing on a
 * tablet: a tablet keeps today's frame (lead settle 9).
 */
export function PhoneHeadHost({ api, person, on, online, locale, sessionEnded }: { readonly api: ApiClient; readonly person: string | null; readonly on: boolean; readonly online: boolean; readonly locale: string; readonly sessionEnded: () => Promise<void> }) {
  const head = usePhoneHead(person)
  const asked = useRef<{ department: string | null; team: string | null }>({ department: null, team: null })

  useEffect(() => {
    if (!on || !person || !online) return
    let live = true
    if (!head.known && asked.current.department !== person) {
      asked.current.department = person
      void fetchBasketHome(api).then((answer) => {
        if (!live) return
        if (answer.ok) return phoneHead.noteDepartment(person, answer.value.department)
        asked.current.department = null // asked again when the network or the page comes back
      })
    }
    if (asked.current.team !== person) {
      asked.current.team = person
      const kept = keptProfileOf(person)
      if (kept) phoneHead.noteTeam(person, kept.team)
      else
        void wantProfile(api, person).then((answer) => {
          if (!live) return
          if (answer.ok) return phoneHead.noteTeam(person, answer.value.team)
          asked.current.team = null
        })
    }
    return () => {
      live = false
    }
  }, [api, on, person, online, head.known])

  const pick = useDepartmentPickWith({ api, online, sessionEnded, locale, person }, headDepartmentOf(head, locale), () => undefined, {
    open: head.open,
    setOpen: (open) => (open ? phoneHead.openPick() : phoneHead.closePick()),
  })

  if (!on) return null
  return <DepartmentPickWindow model={pick.model} onAction={pick.act} />
}
