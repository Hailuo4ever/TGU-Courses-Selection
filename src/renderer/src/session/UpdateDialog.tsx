import { useEffect, useState } from 'react'
import { CircleArrowUp, CircleCheck, ExternalLink, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import { releaseUrl, version } from '../../../shared/branding'
import type { UpdateResult } from '../../../shared/types'
import { Dialog, primary, secondary } from './Dialog'

const issues = {
  network: '无法连接到 GitHub。请检查网络连接，或直接打开发布页查看。',
  'rate-limit': 'GitHub 暂时限制了查询次数。请稍后重试，或直接打开发布页查看。',
  invalid: '无法识别 GitHub 返回的版本信息。请打开发布页确认最新版本。'
}

function summary(result: UpdateResult | null) {
  if (!result) return { icon: <LoaderCircle className="animate-spin text-(color:--brand)" />, title: '正在查询 GitHub 发布版本…' }
  if (result.status === 'error') return {
    icon: <TriangleAlert className="text-amber-700" />, title: '未能检查更新', hint: issues[result.reason]
  }
  if (result.status === 'available') return {
    icon: <CircleArrowUp className="text-(color:--brand)" />, title: '发现新版本 v' + result.latestVersion,
    hint: '请在发布页下载 Windows x64 压缩包，退出当前应用后，完整解压到新文件夹再运行。'
  }
  return {
    icon: <CircleCheck className="text-emerald-700" />,
    title: result.latestVersion === version ? '已是最新版本' : '暂无可用更新'
  }
}

export function UpdateDialog({ onClose }: { onClose: () => void }) {
  const [result, setResult] = useState<UpdateResult | null>(null)

  async function check() {
    setResult(null)
    try {
      setResult(await window.api.checkForUpdates())
    } catch {
      setResult({ status: 'error', reason: 'network' })
    }
  }
  useEffect(() => { void check() }, [])

  const { icon, title, hint } = summary(result)
  const available = result?.status === 'available'
  return (
    <Dialog title="检查更新" onClose={onClose}>
      <div role="status" className="flex items-center gap-3 rounded-lg border border-(--edge) bg-(--soft) p-4">
        {icon}
        <div>
          <p className="font-semibold">{title}</p>
          <p className="mt-1 text-xs text-(color:--muted)">当前版本 v{version}</p>
        </div>
      </div>
      {hint && <p className="mt-3 text-[13px] leading-6 text-(color:--body)">{hint}</p>}
      <div className="mt-5 flex justify-end gap-2.5">
        {result?.status === 'error' ? <button className={secondary} data-action="retry-update" onClick={check}>
          <RefreshCw size={15} />重试
        </button> : <button className={secondary} onClick={onClose}>{available ? '稍后再说' : '关闭'}</button>}
        {result && releaseUrl && <a className={primary} data-action="open-release" href={releaseUrl}
          target="_blank" rel="noopener noreferrer">
          <ExternalLink size={15} />{available ? '前往 GitHub 下载' : '查看发布页'}
        </a>}
      </div>
    </Dialog>
  )
}
