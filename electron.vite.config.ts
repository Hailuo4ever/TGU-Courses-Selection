import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const license = { fileName: 'THIRD-PARTY-LICENSES.md' }

export default defineConfig({
  main: {
    // 只用 Cheerio 的 HTML 解析功能，随主进程打包，免安装 npm 依赖。
    ssr: { resolve: { conditions: ['module', 'browser', 'node', 'development|production'] } },
    build: { externalizeDeps: false, license }
  },
  preload: {
    build: {
      rolldownOptions: {
        // A sandboxed preload must use the CommonJS loader.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    build: { license },
    plugins: [
      react(),
      tailwindcss(),
      {
        // Vite injects the React refresh script and styles inline during development.
        name: 'dev-refresh-csp',
        apply: 'serve',
        transformIndexHtml: html => html.replace(
          "default-src 'self'",
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'"
        )
      }
    ]
  }
})
