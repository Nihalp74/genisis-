import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from './parts.tsx'

function useMedia(query: string): boolean {
  const [yes, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query), look = () => set(m.matches)
    m.addEventListener('change', look)
    return () => m.removeEventListener('change', look)
  }, [query])
  return yes
}
/** Two apps need room, so narrower windows show one and remember the other. */
export const useWide = () => useMedia('(min-width: 1040px)')
/** The dock lies along the bottom and holds five apps. The same width is in style.css. */
export const usePhone = () => useMedia('(max-width: 699px)')

export const PaneBar = ({ name, side, onMove, onClose }: { name: string; side: 'left' | 'right'; onMove(): void; onClose(): void }) => (
  <div class="pane-bar">
    <span>{name}</span>
    <button type="button" class="icon-button" aria-label={`Move ${name} to the ${side}`} title={`Move to the ${side}`} onClick={onMove}><Icon name={side} /></button>
    <button type="button" class="icon-button" aria-label={`Close ${name}`} title="Close" onClick={onClose}><Icon name="close" /></button>
  </div>
)

/** The bar between two apps. Drag it, or use the arrow keys. */
export function Divider({ split, onChange }: { split: number; onChange(split: number): void }) {
  const from = useRef<{ x: number; split: number; width: number } | null>(null)
  const set = (n: number) => { const to = Math.round(Math.min(70, Math.max(30, n))); if (to !== split) onChange(to) }
  return (
    <div class="divider" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Width of the two apps" aria-valuenow={split} aria-valuemin={30} aria-valuemax={70}
      onKeyDown={e => { const by = e.key === 'ArrowLeft' ? -5 : e.key === 'ArrowRight' ? 5 : 0; if (by) { e.preventDefault(); set(split + by) } }}
      onPointerDown={e => { e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX, split, width: e.currentTarget.parentElement!.clientWidth } }}
      onPointerMove={e => { const f = from.current; if (f) set(f.split + (e.clientX - f.x) / f.width * 100) }}
      onPointerUp={() => { from.current = null }} onPointerCancel={() => { from.current = null }} />
  )
}
