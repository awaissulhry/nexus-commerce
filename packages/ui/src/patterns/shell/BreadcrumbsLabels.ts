/**
 * `Breadcrumbs`' words (the B-W2b-04 rule): the trail's landmark name. English by default; a host passes its own.
 */
export interface BreadcrumbsLabels {
  /** The `<nav>` name: "Breadcrumb". */
  navigation: string
}

export const BREADCRUMBS_LABELS: BreadcrumbsLabels = {
  navigation: 'Breadcrumb',
}
