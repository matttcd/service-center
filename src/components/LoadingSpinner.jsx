import { LoaderCircle } from 'lucide-react'

export default function LoadingSpinner({ label = 'Cargando…', inline = false }) {
  return <div className={`sc-loading${inline ? ' sc-loading-inline' : ''}`} role="status" aria-live="polite">
    <LoaderCircle size={44} strokeWidth={2} aria-hidden="true" />
    <span className="sr-only">{label}</span>
  </div>
}
