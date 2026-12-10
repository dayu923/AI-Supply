import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'framer-motion'
import { AppRouter } from './app/router'
import { initializeLocale } from './i18n'
import './styles/global.css'
import './styles/service.css'
import './styles/amounts.css'
import './styles/dialog.css'

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1 } } })

initializeLocale()

createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <QueryClientProvider client={queryClient}>
            <MotionConfig reducedMotion="user">
                <AppRouter />
            </MotionConfig>
        </QueryClientProvider>
    </React.StrictMode>
)
