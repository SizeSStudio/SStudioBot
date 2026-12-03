import type { ReactNode } from 'react'

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-medium text-[var(--ink-tertiary)] tracking-wide uppercase mb-1.5">{children}</div>
}
