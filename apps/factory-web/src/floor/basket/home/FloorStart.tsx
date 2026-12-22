'use client'

import { useFloor } from '../../FloorApp'
import { usePhoneHead } from '../../frame/phone-head'
import { FloorHome } from '../../home/Home'
import { mayBeAtWarehouse } from '../../model'
import { WarehouseHome } from '../../warehouse/WarehouseHome'
import { BasketStart } from './BasketStart'
import { onBasketDevice } from './home-kit'

/**
 * owb-fl5 (lead settle 9) — what `/floor` shows: on a PHONE of a person who scans (production.scan), the basket home (owb-fl6: the
 * leader's home for a team leader); owr-s5-4 (R6 D8; design § 6 "One layout … Tablet: two columns"): on a tablet at a production
 * station too — the same home, its width makes the two columns; its station's tiles stand on Me. Everywhere else (a warehouse tablet, a
 * person who does not scan) today's tile home. A person who said on their phone that they are at the warehouse: the warehouse's list.
 */
export function FloorStart() {
  const { me } = useFloor()
  const { warehouse } = usePhoneHead(me?.worker.id ?? null)
  if (warehouse && mayBeAtWarehouse(me)) return <WarehouseHome />
  return onBasketDevice(me) && me?.permissions.includes('production.scan') ? <BasketStart /> : <FloorHome />
}
