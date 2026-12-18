import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export const secondary = 'inline-flex h-8 items-center justify-center gap-2 rounded-md border border-(--control-edge) bg-white px-3.5 text-[13px] font-medium text-(color:--ink) hover:bg-(--soft) disabled:opacity-55'
export const primary = 'inline-flex h-8 items-center justify-center gap-2 rounded-md bg-(--brand) px-4 text-[13px] font-medium text-white hover:bg-(--brand-deep) disabled:opacity-55'

interface DialogProps {
  title: string
  children: ReactNode
  onClose?: () => void
}

export function Dialog({ title, children, onClose }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog ref={ref} aria-label={title}
      className="m-auto w-[436px] rounded-[10px] bg-white p-6 text-left text-sm whitespace-normal text-(color:--ink) shadow-xl backdrop:bg-black/25"
      onCancel={event => { event.preventDefault(); onClose?.() }}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-semibold">{title}</h2>
        {onClose && (
          <button type="button" className="rounded-md p-1 text-(color:--muted) hover:bg-(--mint)"
            aria-label="关闭" onClick={onClose}><X size={18} /></button>
        )}
      </div>
      {children}
    </dialog>
  )
}
