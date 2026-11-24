import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/user/api': { target: 'https://dayuai.shop', changeOrigin: true, cookieDomainRewrite: '' },
      '/user/captcha': { target: 'https://dayuai.shop', changeOrigin: true, cookieDomainRewrite: '' },
      '/user/dashboard/index': { target: 'https://dayuai.shop', changeOrigin: true, cookieDomainRewrite: '' },
    },
  },
})
