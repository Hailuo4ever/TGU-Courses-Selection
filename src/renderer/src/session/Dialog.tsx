import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

const button = 'glass-button inline-flex h-9 items-center justify-center gap-2 text-[13px] font-medium disabled:opacity-55'
export const secondary = button + ' px-3.5'
export const primary = button + ' primary px-4'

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
      className="m-auto w-[436px] p-6 text-left text-sm whitespace-normal text-(color:--ink)"
      onCancel={event => { event.preventDefault(); onClose?.() }}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold">{title}</h2>
        {onClose && (
          <button type="button" className="rounded-md p-1 text-(color:--muted) hover:bg-(--mint)"
            aria-label="关闭" onClick={onClose}><X size={18} /></button>
        )}
      </div>
      {children}
    </dialog>
  )
}
