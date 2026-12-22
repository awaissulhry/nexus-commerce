'use client'

import { useEffect } from 'react'
import { subscribe, unsubscribe } from '../../lib/push/browser'
import { useFloor } from '../FloorApp'
import { readAlarm, tellAlarm, turnAlarmOn } from './api'
import { tellsOf } from './model'
import { phoneFacts } from './use-alarm'

/**
 * Keeps the alarm of a person's own phone true, without a word and without a press, each time they sign in or the network is back: a browser
 * may change its push address by itself, and a permission can be taken back in the phone's settings. On: the address of now goes to the office
 * (the same one changes nothing there). Not possible any more: the office reads why.
 */
export function AlarmKeeper() {
  const { api, me, online } = useFloor()
  const person = me && !me.pinMustChange && me.device.mode === 'PHONE' ? me.worker.id : null
  useEffect(() => {
    if (!person || !online) return
    let live = true
    void (async () => {
      const read = await readAlarm(api)
      if (!live || !read.ok || !read.value.own || !read.value.ready) return
      const phone = read.value
      const facts = phoneFacts()
      const tells = phone.called || phone.alarm ? tellsOf(phone, facts) : null
      if (tells) return void (await tellAlarm(api, tells))
      if ((phone.alarm?.state !== 'ON' && phone.alarm?.state !== 'LOST') || !phone.publicKey || facts.permission !== 'granted') return
      // The push service forgot the address this browser still holds, or the server has another key since: a new one, whatever the browser says of it.
      if (phone.alarm.state === 'LOST' || phone.renew) await unsubscribe('/floor')
      const subscription = await subscribe(phone.publicKey, '/floor', false)
      if (live) await turnAlarmOn(api, subscription, false)
    })().catch(() => undefined)
    return () => {
      live = false
    }
  }, [api, person, online])
  return null
}
