import type { ColDef, ColGroupDef } from '@nexus/ui/grid'
import { sizeColumnGroup as group, sizeColumns as columns, type SizeColumnsOptions } from '@nexus/ui/grid/size-columns/index'
import { sized } from './size'

/** The design system's size columns with a head that says the size as the shop writes it ("39-42"); the column's id and what it answers keep the code. */
export const sizeColumns = <Row>(options: SizeColumnsOptions<Row>): ColDef<Row>[] => columns<Row>(options).map((column) => ({ ...column, headerName: sized(column.headerName) }))

/** The same under one head ("Per size (cm)"). */
export const sizeColumnGroup = <Row>(options: SizeColumnsOptions<Row> & { readonly groupId?: string; readonly headerName?: string }): ColGroupDef<Row> => ({ ...group<Row>(options), children: sizeColumns<Row>(options) })

interface SizedSide { readonly sizes?: Readonly<Record<string, unknown>> }
interface SizedLine { readonly before?: SizedSide | null; readonly after?: SizedSide | null }
const sizedSide = <Side extends SizedSide | null | undefined>(side: Side): Side => (side?.sizes ? { ...side, sizes: Object.fromEntries(Object.entries(side.sizes).map(([size, value]) => [sized(size), value])) } : side) as Side

/** Two versions beside each other: the design system draws the sizes it is given, so they are given as the shop writes them. Nothing is sent back from there. */
export const sizedLines = <Line extends SizedLine>(lines: readonly Line[]): Line[] => lines.map((line) => ({ ...line, before: sizedSide(line.before), after: sizedSide(line.after) }))
export const sizedList = (sizes: readonly string[] | undefined): string[] | undefined => sizes?.map((size) => sized(size))
