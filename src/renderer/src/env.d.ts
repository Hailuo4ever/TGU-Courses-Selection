import type { PlannerApi } from '../../shared/types'

declare global {
  interface Window {
    readonly api: PlannerApi
  }
}
