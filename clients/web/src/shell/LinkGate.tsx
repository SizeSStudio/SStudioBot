import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { bridge } from '../../../shared/src/bridge.ts'
import type { LinkVerdict } from '../../../shared/src/render/links.ts'

type Ask = (v: LinkVerdict, text?: string) => void
const Ctx = createContext<Ask>(() => {})
export const useLinkGate = () => useContext(Ctx)

export function LinkGateProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<{ v: LinkVerdict; text?: string } | null>(null)
  const dlgRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dlgRef.current
    if (!d) return
    if (pending && !d.open) d.showModal()
    else if (!pending && d.open) d.close()
  }, [pending])

  const openUrl = async (url: string) => {
    if (bridge) await bridge.link.open(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }

  return (
    <Ctx.Provider value={(v, text) => setPending({ v, text })}>
      {children}
      <dialog
        ref={dlgRef}
        closedby="any"
        aria-label="打开外部链接确认"
        className="ut-dialog ut-dialog-scale m-auto w-[min(460px,calc(100vw-32px))]"
        onClose={() => setPending(null)}
        onClick={(e) => {
          if (e.target !== dlgRef.current) return
          const r = dlgRef.current.getBoundingClientRect()
          if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) setPending(null)
        }}
      >
        {pending ? (
          <div className="ut-card p-5 flex flex-col gap-3">
            <h3 className="text-[15px] font-semibold tracking-tight">打开外部链接？</h3>
            <p className="text-xs font-mono break-all px-3 py-2 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
              {pending.v.url}
            </p>
            {pending.v.mismatch ? (
              <p className="text-xs text-[var(--status-danger)]">链接文字和实际地址不是同一个网站：{pending.text}</p>
            ) : null}
            {!pending.v.ok ? (
              <p className="text-xs text-[var(--status-danger)]">不放行：只开 http、https、mailto（这条是 {pending.v.scheme || '无法解析'}）</p>
            ) : null}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" data-testid="link-cancel" onClick={() => setPending(null)} className="ut-btn-ghost px-3 py-1.5 text-xs font-medium">
                取消
              </button>
              {pending.v.ok ? (
                <button
                  type="button"
                  data-testid="link-open"
                  onClick={() => { const u = pending.v.url; setPending(null); void openUrl(u) }}
                  className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                >
                  用浏览器打开
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </dialog>
    </Ctx.Provider>
  )
}
