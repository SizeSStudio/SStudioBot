import type { ReactNode } from 'react'

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="text-xs font-medium text-[var(--ink-tertiary)] tracking-wide uppercase mb-1.5">{children}</div>
}
