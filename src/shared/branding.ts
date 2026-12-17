import { githubUrl } from '../../package.json'

export { productName } from '../../package.json'

// 仅允许在系统浏览器中打开配置的 GitHub 仓库主页。
const repo = URL.parse(githubUrl)
export const repositoryUrl = repo?.origin === 'https://github.com' && !repo.username && !repo.password
  && /^\/[\w-]+\/[\w.-]+\/?$/.test(repo.pathname) ? repo.origin + repo.pathname.replace(/\/$/, '') : null
