'use client'

import { useState } from 'react'
import { OrderedList } from '@/design-system/components/OrderedList'

export function OrderedListExample() {
  const [items, setItems] = useState(['Colour', 'Size', 'Length'])
  return <section id="ordered-list-example">
    <h3>OrderedList</h3>
    <p>Drag the grip or use the labelled up/down buttons. Moving an item preserves its content and announces its new position. Product variations consume this same control.</p>
    <p>For resource IDs, pass itemLabel to name controls and announcements with the product title. renderItem controls the visible content independently.</p>
    <OrderedList label="Example variation axis order" items={items} onChange={setItems} />
    <p>holdEnds: the first Move up and the last Move down stay focusable and say why they cannot move (the automation rule editor&apos;s steps).</p>
    <OrderedList label="Example steps, ends held" items={items} onChange={setItems} draggable={false} holdEnds />
  </section>
}
