import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/workbench.css'
import { App } from './App.tsx'
import { installMotionGuards } from './lib/motion.ts'

installMotionGuards()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
