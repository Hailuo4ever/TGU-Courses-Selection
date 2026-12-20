import { CodeRegular } from '@fluentui/react-icons/headless/svg/code'
import { productName, repositoryUrl } from '../../../shared/branding'

export function RepositoryLink() {
  if (!repositoryUrl) return null
  return (
    <a className="repository-link" href={repositoryUrl} target="_blank" rel="noopener noreferrer"
      title={`在浏览器中打开 ${productName} 的 GitHub 仓库`}>
      <CodeRegular fontSize={15} />GitHub
    </a>
  )
}
