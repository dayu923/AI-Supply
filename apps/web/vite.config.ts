import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => ({
    plugins: [react(), tailwindcss()],
    server: {
        port: 5173,
        proxy: {
            '/api/v1': { target: loadEnv(mode, '.', 'API_ORIGIN').API_ORIGIN?.trim() || 'http://127.0.0.1:3000' }
        }
    }
}))
