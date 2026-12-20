import { resolve } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { componentNames, validVersion } from './update-format.mjs'

if (!validVersion(pkg.version)) throw new Error('请使用三段数字版本号。')
export const tag = 'v' + pkg.version
export const installer = `${pkg.productName}-${tag}-win-x64-setup.exe`
export const releaseDir = resolve(import.meta.dirname, '../release', tag)
export const assets = [installer, ...componentNames.map(name => name + '.gz'), 'update.json', 'update.json.sig']
