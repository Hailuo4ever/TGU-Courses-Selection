import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { Check, Palette, RotateCcw } from 'lucide-react'
import { Dialog, primary, secondary } from './session/Dialog'
import { createTheme, defaultColor, courseToneLabels, type Theme } from './theme'

const presets = [
  ['松绿', defaultColor], ['湖蓝', '#147E98'], ['靛蓝', '#395FC4'],
  ['紫藤', '#7953BE'], ['玫瑰', '#BE466E'], ['琥珀', '#B56118']
]
const preference = 'tgu.theme'
const ThemeContext = createContext({ theme: createTheme(defaultColor), preview: (_color: string) => {} })
export const useTheme = () => useContext(ThemeContext)

function readTheme() {
  try {
    return createTheme(localStorage.getItem(preference) || defaultColor)
  } catch {
    return createTheme(defaultColor)
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(readTheme)
  useLayoutEffect(() => {
    for (const [name, color] of Object.entries(theme.css)) {
      document.documentElement.style.setProperty(name, color)
    }
  }, [theme])
  return <ThemeContext.Provider value={{ theme, preview: color => setTheme(createTheme(color)) }}>
    {children}
  </ThemeContext.Provider>
}

export function Appearance() {
  const { theme, preview } = useTheme()
  const [original, setOriginal] = useState('')
  const [hex, setHex] = useState('')
  const [failed, setFailed] = useState(false)
  const valid = /^#?[a-f\d]{6}$/i
  function change(color: string) {
    setHex(color)
    if (valid.test(color)) preview('#' + color.replace('#', ''))
  }
  function cancel() {
    preview(original)
    setOriginal('')
  }
  return <>
    <button className="icon-button" data-action="appearance" aria-label="外观设置" title="外观设置"
      onClick={() => { setOriginal(theme.seed); setHex(theme.seed); setFailed(false) }}>
      <Palette size={18} />
    </button>
    {original && <Dialog title="外观设置" onClose={cancel}>
      <form className="appearance" onSubmit={event => {
        event.preventDefault()
        if (!valid.test(hex)) return
        try {
          localStorage.setItem(preference, theme.seed)
          setOriginal('')
        } catch {
          setFailed(true)
        }
      }}>
        <fieldset>
          <legend>主题色</legend>
          <div className="swatches">
            {presets.map(([name, color]) => <button type="button" key={color} aria-label={name} title={name}
              aria-pressed={theme.seed.toUpperCase() === color.toUpperCase()}
              style={{ backgroundColor: color }} onClick={() => change(color)}>
              {theme.seed.toUpperCase() === color.toUpperCase() && <Check size={18} />}
            </button>)}
          </div>
        </fieldset>
        <div className="custom-color">
          <label htmlFor="theme-color">自定义颜色</label>
          <input type="color" id="theme-color" value={theme.seed} onChange={event => change(event.target.value)} />
          <input type="text" aria-label="主题色 HEX" data-action="theme-hex" value={hex} autoComplete="off"
            aria-invalid={!valid.test(hex)} maxLength={7} onChange={event => change(event.target.value.trim())} />
        </div>
        {!valid.test(hex) && <p role="alert">请输入六位十六进制色值，例如 #11764F。</p>}
        <div className="course-palette" aria-label="课程配色预览">
          {(['required', 'limited', 'elective', 'general'] as const).map(tone => (
            <span key={tone} style={{ backgroundColor: theme.courses[tone].fill, color: theme.courses[tone].ink }}>
              {courseToneLabels[tone]}
            </span>
          ))}
        </div>
        {failed && <p role="alert">无法保存外观偏好，关闭后将恢复先前的颜色。</p>}
        <footer>
          <button type="button" className="text-button" data-action="theme-reset" onClick={() => change(defaultColor)}>
            <RotateCcw size={14} />恢复默认
          </button>
          <button type="button" className={secondary} onClick={cancel}>取消</button>
          <button className={primary} data-action="theme-save" disabled={!valid.test(hex)}>保存</button>
        </footer>
      </form>
    </Dialog>}
  </>
}
