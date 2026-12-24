import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, safeStorage, session, type Cookie, type CookiesSetDetails, type Session } from 'electron'
import { INDEX_URL, JWXS_ORIGIN } from './http'

function sessionFile() {
  return join(app.getPath('userData'), 'jwxs-session.enc')
}

// 旧版的持久分区仅用于迁移和注销。新登录窗口和请求都使用内存分区。
function previousSession() {
  return session.fromPartition('persist:jwxs', { cache: false })
}

async function requireEncryption() {
  if (!await safeStorage.isAsyncEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('无法加密教务会话')
  }
}

// 只恢复教务 HTTPS 主机所需的 Cookie，不从文件接受请求地址或扩大到学校其他子域。
function forJwxs({ name, value, path, httpOnly, sameSite, expirationDate }: Cookie): CookiesSetDetails {
  if (typeof name !== 'string' || !name || typeof value !== 'string' ||
    (expirationDate !== undefined && !Number.isFinite(expirationDate))) {
    throw new Error('教务会话格式无效')
  }
  return { url: JWXS_ORIGIN, name, value, path, httpOnly, sameSite, secure: true, expirationDate }
}

export async function loadSession(): Promise<CookiesSetDetails[] | null> {
  const file = sessionFile()
  if (!existsSync(file)) {
    const legacy = await previousSession().cookies.get({ url: INDEX_URL })
    return legacy.length ? legacy.map(forJwxs) : null
  }
  await requireEncryption()
  const { result } = await safeStorage.decryptStringAsync(await readFile(file))
  const cookies: Cookie[] = JSON.parse(result)
  if (!Array.isArray(cookies)) throw new Error('教务会话格式无效')
  return cookies.map(forJwxs).filter(c => c.expirationDate === undefined || c.expirationDate > Date.now() / 1000)
}

export async function saveSession(cookies: Cookie[]): Promise<void> {
  if (!cookies.length) throw new Error('教务会话为空')
  await requireEncryption()
  const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(cookies))
  const file = sessionFile()
  const temp = file + '.tmp'
  const firstSave = !existsSync(file)
  try {
    await writeFile(temp, encrypted, { mode: 0o600, flush: true })
    await rename(temp, file)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
  // 原分区清理出错也不撤销已写入的有效会话，注销时会再次清理。
  if (firstSave) await previousSession().clearData().catch(() => console.warn('旧版教务会话未能清除'))
}

export async function clearSession(current?: Session): Promise<void> {
  const file = sessionFile()
  const results = await Promise.allSettled([
    rm(file, { force: true }), rm(file + '.tmp', { force: true }),
    previousSession().clearData(), current?.clearData()
  ])
  if (results.some(result => result.status === 'rejected')) throw new Error('SESSION_CLEAR_FAILED')
}
