import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// 仅首次建立发布信任时执行。日常构建绝不自动生成或替换密钥。
const secret = resolve(process.env.TGU_UPDATE_KEY || join(homedir(), '.tgu-courses-selection', 'update-private.pem'))
const pub = resolve(import.meta.dirname, '../update-public.pem')
if (existsSync(pub) || existsSync(secret)) throw new Error('密钥已存在。请使用首次发布时的私钥，切勿覆盖。')
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
mkdirSync(dirname(secret), { recursive: true, mode: 0o700 })
writeFileSync(secret, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
writeFileSync(pub, publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' })
console.log('请离线备份签名私钥，仅提交公钥。私钥位置', secret)
