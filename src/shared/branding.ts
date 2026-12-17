import { githubUrl } from '../../package.json'

export { productName, author, version } from '../../package.json'

// 仓库和发布页地址均来自本地配置，不使用远端返回的链接。
const repo = URL.parse(githubUrl)
export const repositoryUrl = repo?.origin === 'https://github.com' && !repo.username && !repo.password
  && /^\/[\w-]+\/[\w.-]+\/?$/.test(repo.pathname) ? repo.origin + repo.pathname.replace(/\/$/, '') : null
export const releaseUrl = repositoryUrl && repositoryUrl + '/releases/latest'
