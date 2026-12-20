import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { ArrowCounterclockwiseRegular } from '@fluentui/react-icons/headless/svg/arrow-counterclockwise'
import { CheckmarkRegular } from '@fluentui/react-icons/headless/svg/checkmark'
import { ColorRegular } from '@fluentui/react-icons/headless/svg/color'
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
      <ColorRegular fontSize={20} />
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
              {theme.seed.toUpperCase() === color.toUpperCase() && <CheckmarkRegular fontSize={18} />}
            </button>)}
          </div>
        </fieldset>
        <div className="custom-color">
          <label htmlFor="theme-color">自定义颜色</label>
          <input type="color" id="theme-color" value={theme.seed} onChange={event => change(event.target.value)} />
          <input className="dialog-field" type="text" aria-label="主题色 HEX" data-action="theme-hex" value={hex} autoComplete="off"
            aria-invalid={!valid.test(hex)} maxLength={7} onChange={event => change(event.target.value.trim())} />
        </div>
        {!valid.test(hex) && <p role="alert">请输入六位色值，例如 #11764F。</p>}
        <fieldset>
          <legend>课程配色</legend>
          <div className="course-palette">
            {(['required', 'limited', 'elective', 'general', 'unknown'] as const).map(tone => {
              const { fill, ink, accent } = theme.courses[tone]
              return <span key={tone} style={{ backgroundColor: fill, color: ink, borderColor: accent }}>
                {courseToneLabels[tone]}
              </span>
            })}
          </div>
        </fieldset>
        <p className="flex justify-between">界面与课表字体<span>HarmonyOS Sans SC</span></p>
        {failed && <p role="alert">无法保存外观偏好，关闭后将恢复先前的颜色。</p>}
        <footer className="dialog-actions">
          <button type="button" className="text-button" data-action="theme-reset" onClick={() => change(defaultColor)}>
            <ArrowCounterclockwiseRegular fontSize={14} />恢复默认
          </button>
          <button type="button" className={secondary} onClick={cancel}>取消</button>
          <button className={primary} data-action="theme-save" disabled={!valid.test(hex)}>保存</button>
        </footer>
      </form>
    </Dialog>}
  </>
}
