import type { ComponentName } from '../src/shared/updates'

interface Descriptor {
  size: number
  sha256: string
  files: { path: string, size: number, sha256: string }[]
}
export interface Manifest {
  format: number
  product: string
  platform: string
  launcher: number
  version: string
  electronVersion: string
  notes: string
  components: Record<ComponentName, Descriptor>
}
export const componentNames: readonly ComponentName[]
export function validVersion(value: unknown): value is string
export function newer(a: string, b: string): boolean
export function packComponent(dir: string): { bytes: Buffer, descriptor: Descriptor }
export function verifyManifest(bytes: Buffer, signature: Buffer, publicKey: Buffer): Manifest
export function verifyDirectory(dir: string, version: string, publicKey: Buffer, electronVersion: string): Manifest
export function checkComponent(dir: string, part: Descriptor, copyTo?: string): void
export function unpackComponent(bytes: Buffer, part: Descriptor, dir: string): void
export function writePointer(path: string, data: Record<string, string>): void
