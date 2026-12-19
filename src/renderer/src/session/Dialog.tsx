import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { DismissRegular } from '@fluentui/react-icons/headless/svg/dismiss'
import '../dialog.css'

export const secondary = 'fluent-button'
export const primary = 'fluent-button is-primary'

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
    <dialog ref={ref} aria-label={title} className="fluent-dialog"
      onCancel={event => { event.preventDefault(); onClose?.() }}>
      <div className="dialog-heading">
        <h2>{title}</h2>
        {onClose && (
          <button type="button" className="dialog-close"
            aria-label="关闭" onClick={onClose}><DismissRegular fontSize={18} /></button>
        )}
      </div>
      {children}
    </dialog>
  )
}
