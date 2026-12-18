export type ComponentName = 'main' | 'preload' | 'renderer'

export interface UpdateInfo {
  version: string
  notes: string
  components: { name: ComponentName; size: number }[]
  total: number
}

export type UpdateState =
  | { status: 'checking' }
  | { status: 'current' }
  | { status: 'error'; message: string }
  | { status: 'incompatible'; version: string }
  | { status: 'available' | 'ready' | 'installing'; info: UpdateInfo }
  | { status: 'downloading'; info: UpdateInfo; received: number }
