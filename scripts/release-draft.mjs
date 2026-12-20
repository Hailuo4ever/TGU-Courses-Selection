import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { assets, releaseDir, tag } from './release-files.mjs'
import { verifyManifest } from './update-format.mjs'

const root = resolve(import.meta.dirname, '..')
const readAsset = name => readFileSync(join(releaseDir, name))
const manifest = verifyManifest(readAsset('update.json'), readAsset('update.json.sig'),
  readFileSync(join(root, 'update-public.pem')))
if (manifest.version !== pkg.version || manifest.notes !== readFileSync(join(root, 'RELEASE_NOTES.md'), 'utf8').trim()) {
  throw new Error('清单版本或说明与当前项目不一致，请重新打包。')
}

// 只上传白名单中的文件，避免把开发机上的其他版本和调试产物带进 Release。
const hashes = new Map()
for (const name of assets) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(join(releaseDir, name))) hash.update(chunk)
  hashes.set(name, 'sha256:' + hash.digest('hex'))
}
const gh = (...args) => execFileSync('gh', ['release', ...args, '--repo', pkg.githubUrl],
  { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
console.log(gh('create', tag, '--draft', '--verify-tag', '--title', tag, '--notes-file', 'RELEASE_NOTES.md',
  ...assets.map(name => join(releaseDir, name))))
const draft = JSON.parse(gh('view', tag, '--json', 'name,isDraft,assets'))
if (!draft.isDraft || draft.name !== tag || draft.assets.length !== assets.length ||
    draft.assets.some(file => !hashes.has(file.name) || hashes.get(file.name) !== file.digest)) {
  throw new Error('GitHub 草稿标题、附件或 SHA-256 不匹配，请勿发布。')
}
console.log(tag + ' 草稿及附件校验通过。')
