import { useEffect, useRef, useState } from 'react'
import { ImagePlus, RotateCw, Trash2, Upload } from 'lucide-react'
import { api } from '../utils/api.js'
import { photoId } from '../utils/photoId.js'
import { formatDateTime } from '../utils/helpers.js'
import Modal from './Modal.jsx'
import ConfirmModal from './ConfirmModal.jsx'
import OrderActionsMenu from './OrderActionsMenu.jsx'
import LoadingSpinner from './LoadingSpinner.jsx'
import { useNotify } from '../context/notifications.js'
import './OrderPhotosModal.css'

function PhotoImage({ orderId, photo, full = false }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    let objectUrl
    setUrl(''); setError('')
    api(`/orders/${orderId}/photos/${photo.id}/${full ? 'image' : 'thumbnail'}`, { responseType: 'blob', signal: abort.signal })
      .then(blob => { if (!abort.signal.aborted) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl) } })
      .catch(error => { if (!abort.signal.aborted) setError(error.message) })
    return () => { abort.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [orderId, photo.id, full, retry])
  if (error) return <span className="sc-photo-load-error" role="alert">{error}<button type="button" className="ws-button" onClick={event => { event.stopPropagation(); setRetry(value => value + 1) }}>Reintentar</button></span>
  return url ? <img src={url} alt={photo.description || 'Foto del equipo'} /> : <span className="sc-secondary">Cargando foto…</span>
}

export default function OrderPhotosModal({ order, currentUser, onClose }) {
  const [photos, setPhotos] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pending, setPending] = useState([])
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState('')
  const [viewing, setViewing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const mounted = useRef(true)
  const busy = useRef(false)
  const previews = useRef(new Set())
  const notify = useNotify('info')
  const mayUpload = ['admin', 'recepcion'].includes(currentUser.role) || currentUser.role === 'tecnico' && order.assignedTo === currentUser.id
  const canDelete = photo => currentUser.role === 'admin' || photo.by === currentUser.id
  const base = `/orders/${order.id}/photos`
  const releasePreview = row => { URL.revokeObjectURL(row.preview); previews.current.delete(row.preview) }
  const refresh = async () => {
    try {
      const result = await api(base)
      if (mounted.current) {
        setPhotos(result.photos); setError('')
        const saved = new Set(result.photos.map(photo => photo.id))
        setPending(rows => rows.filter(row => { if (!saved.has(row.id)) return true; releasePreview(row); return false }))
      }
      return result.photos
    } catch (error) { if (mounted.current) setError(error.message); return null }
    finally { if (mounted.current) setLoading(false) }
  }
  useEffect(() => {
    mounted.current = true
    refresh()
    const urls = previews.current
    return () => { mounted.current = false; for (const url of urls) URL.revokeObjectURL(url); urls.clear() }
    // The parent keys this modal by order ID so drafts never cross orders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const close = () => { if (!busy.current) onClose() }
  const closePreview = () => { if (!busy.current) setPending(rows => { rows.forEach(releasePreview); return [] }) }
  const removePending = id => setPending(rows => rows.filter(row => { if (row.id !== id) return true; releasePreview(row); return false }))
  const choose = event => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    const available = Math.max(0, 10 - photos.length - pending.length)
    if (files.length > available) notify({ type: 'info', text: `Podés agregar ${available} foto(s) más a esta orden.` })
    const rows = []
    for (const file of files.slice(0, available)) {
      if (file.size > 10 * 1024 * 1024) { notify({ type: 'error', text: `${file.name}: supera 10 MB.` }); continue }
      const preview = URL.createObjectURL(file); previews.current.add(preview)
      rows.push({ id: photoId(), file, preview, description: '', error: '', attempted: false })
    }
    setPending(previous => [...previous, ...rows])
  }
  const upload = async () => {
    if (busy.current || !pending.length) return
    busy.current = true; setSaving(true)
    let saved = 0
    try {
      for (const [index, row] of pending.entries()) {
        if (!mounted.current) break
        setProgress(`Subiendo ${index + 1} de ${pending.length}…`)
        setPending(rows => rows.map(item => item.id === row.id ? { ...item, attempted: true, error: '' } : item))
        const body = new FormData()
        body.append('id', row.id); body.append('description', row.description); body.append('photo', row.file)
        try {
          const { photo } = await api(base, { method: 'POST', body })
          if (!mounted.current) break
          setPhotos(previous => [...previous.filter(item => item.id !== photo.id), photo])
          removePending(row.id); saved++
        } catch (error) {
          if (mounted.current) setPending(rows => rows.map(item => item.id === row.id ? { ...item, error: error.message } : item))
          if ([401, 403, 404, 409, 503].includes(error.status)) break
        }
      }
      if (mounted.current) {
        await refresh()
        if (saved) notify({ type: 'success', text: saved === 1 ? 'Foto guardada.' : `${saved} fotos guardadas.` })
      }
    } finally { busy.current = false; if (mounted.current) { setSaving(false); setProgress('') } }
  }
  const deletePhoto = async () => {
    if (busy.current) return
    busy.current = true; setSaving(true)
    try {
      await api(`${base}/${deleting.id}`, { method: 'DELETE' })
      setPhotos(items => items.filter(item => item.id !== deleting.id)); setDeleting(null)
      if (viewing?.id === deleting.id) setViewing(null)
      notify({ type: 'success', text: 'Foto eliminada.' })
    } catch (error) { notify({ type: 'error', text: error.message }); return { error: error.message } }
    finally { busy.current = false; setSaving(false) }
  }
  return <>
    <Modal open onClose={close} dismissible={!saving} title={`Fotos · ${order.orderNumber}`} maxWidth="max-w-4xl" zIndex="z-[60]" className="sc-photos-modal">
      <div className="sc-photos" aria-busy={saving}>
        <div className="sc-photos-heading"><p className="sc-secondary">Ingreso y seguimiento · {photos.length} de 10 fotos</p><button type="button" className="ws-button" disabled={loading || saving} onClick={refresh}><RotateCw size={16} />Actualizar</button></div>
        {error && <p className="sc-photo-error" role="alert">{error}</p>}
        {loading ? <LoadingSpinner inline label="Cargando fotos…" /> : photos.length === 0 ? <p className="sc-photos-empty">Sin fotos registradas. Documentá el estado del equipo al ingresar y durante la reparación.</p> : <ul className="sc-photo-grid" aria-label="Fotos guardadas">{photos.map(photo => <li key={photo.id} data-photo-id={photo.id}>
          <div className="sc-photo-preview"><PhotoImage orderId={order.id} photo={photo} /><button type="button" className="sc-photo-open" aria-label={`Ampliar foto: ${photo.description || 'Equipo'}`} onClick={() => setViewing(photo)} /></div>
          <div className="sc-photo-caption"><p>{photo.description || 'Sin descripción'}</p><small><span>{photo.byName || 'Usuario'}</span><time dateTime={photo.at}>{formatDateTime(photo.at)}</time></small></div>
          {canDelete(photo) && <div className="sc-photo-actions"><OrderActionsMenu label="Opciones de la foto" iconOnly disabled={saving} className="ws-action-menu sc-photo-action-menu"><button type="button" role="menuitem" className="danger" onClick={() => setDeleting(photo)}><Trash2 size={15} />Eliminar foto</button></OrderActionsMenu></div>}
        </li>)}</ul>}
        {mayUpload && !loading && !error && <section className="sc-photo-compose" aria-label="Agregar fotos">
          <div className="ws-buttons"><label className={`ws-button sc-photo-picker ${saving || photos.length + pending.length >= 10 ? 'disabled' : ''}`}><ImagePlus size={17} />Seleccionar fotos<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={saving || photos.length + pending.length >= 10} onChange={choose} /></label></div>
          <p className="sc-secondary">JPG, PNG o WebP · hasta 10 MB por archivo. Se comprimen automáticamente.</p>
        </section>}
      </div>
    </Modal>
    <Modal open={pending.length > 0} onClose={closePreview} dismissible={!saving} title={pending.length > 1 ? 'Subir fotos' : 'Subir foto'} maxWidth="max-w-2xl" zIndex="z-[70]" className="sc-photo-upload-modal">
      <div className="sc-photo-upload" aria-busy={saving}>
        <ul className="sc-photo-pending" aria-label="Fotos por subir">{pending.map(row => <li key={row.id}>
          {pending.length > 1 && <div className="sc-photo-draft-heading"><strong>{row.file.name}</strong><button type="button" className="ws-button" disabled={saving} onClick={() => removePending(row.id)}>Quitar</button></div>}
          <img src={row.preview} alt={`Vista previa de ${row.file.name}`} />
          <label>Mensaje opcional<textarea maxLength={500} rows={3} value={row.description} disabled={saving || row.attempted} placeholder="Por ejemplo: pantalla rota en la esquina superior." onChange={event => setPending(rows => rows.map(item => item.id === row.id ? { ...item, description: event.target.value } : item))} /></label>
          {row.error && <p className="sc-photo-error" role="alert">{row.error}</p>}
        </li>)}</ul>
        <div className="sc-photo-upload-actions"><span role="status" className="sc-secondary">{progress}</span><div className="ws-buttons"><button type="button" className="ws-button" disabled={saving} onClick={closePreview}>Cancelar</button><button type="button" className="ws-button primary" disabled={saving} onClick={upload}><Upload size={17} />{saving ? progress || 'Guardando…' : `Subir ${pending.length === 1 ? 'foto' : `${pending.length} fotos`}`}</button></div></div>
      </div>
    </Modal>
    {viewing && <Modal open onClose={() => setViewing(null)} title={viewing.description || 'Foto del equipo'} maxWidth="max-w-5xl" zIndex="z-[70]" className="sc-photo-viewer"><PhotoImage orderId={order.id} photo={viewing} full /><div className="sc-photo-viewer-meta"><p className="sc-secondary">{viewing.byName} · {formatDateTime(viewing.at)}</p>{canDelete(viewing) && <div className="sc-photo-actions"><OrderActionsMenu label="Opciones de la foto" iconOnly disabled={saving} className="ws-action-menu sc-photo-action-menu"><button type="button" role="menuitem" className="danger" onClick={() => setDeleting(viewing)}><Trash2 size={15} />Eliminar foto</button></OrderActionsMenu></div>}</div></Modal>}
    <ConfirmModal open={!!deleting} onClose={() => { if (!saving) setDeleting(null) }} onConfirm={deletePhoto} title="Eliminar foto" message="La foto se eliminará de esta orden. Esta acción quedará registrada." confirmLabel="Eliminar foto" danger />
  </>
}
