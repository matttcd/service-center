import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Folder, FolderOpen, ArrowUp, Database } from 'lucide-react'
import { api } from '../utils/api.js'
import { useNotify } from '../context/notifications.js'
import Modal from './Modal.jsx'
import LoadingSpinner from './LoadingSpinner.jsx'

export default function BackupSettings() {
  const [saved, setSaved] = useState(null)
  const [directory, setDirectory] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  const [picker, setPicker] = useState(false)
  const [listing, setListing] = useState(null)
  const [address, setAddress] = useState('')
  const [folderError, setFolderError] = useState('')
  const [loadingFolders, setLoadingFolders] = useState(false)
  const browseRequest = useRef(0)
  const notify = useNotify('success')

  useEffect(() => {
    let active = true
    setBusy(true); setLoadError('')
    api('/backups/destination').then(result => {
      if (active) { setSaved(result); setDirectory(result.directory) }
    }).catch(error => { if (active) setLoadError(error.message) })
      .finally(() => { if (active) setBusy(false) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- El contador invalida respuestas pendientes; no referencia un nodo DOM.
    return () => { active = false; browseRequest.current++ }
  }, [retry])

  const browse = async (path) => {
    const request = ++browseRequest.current
    setLoadingFolders(true); setFolderError(''); setListing(null)
    try {
      const result = await api(`/backups/folders?path=${encodeURIComponent(path)}`)
      if (request === browseRequest.current) { setListing(result); setAddress(result.path) }
    } catch (error) { if (request === browseRequest.current) setFolderError(error.message) }
    finally { if (request === browseRequest.current) setLoadingFolders(false) }
  }
  const closePicker = () => { browseRequest.current++; setPicker(false); setLoadingFolders(false) }
  const save = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const result = await api('/backups/destination', { method: 'PUT', body: { directory: directory.trim() } })
      setSaved(result); setDirectory(result.directory)
      notify('Carpeta guardada. Los próximos respaldos también se copiarán allí.')
    } catch (error) { notify({ type: 'error', text: error.message }) }
    finally { setBusy(false) }
  }
  const createNow = async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await api('/backups', { method: 'POST' })
      notify(result.status?.exportError ? { type: 'error', text: result.status.exportError } : 'Copia de seguridad creada en el sistema y en la carpeta elegida.')
    } catch (error) { notify({ type: 'error', text: error.message }) }
    finally { setBusy(false) }
  }
  const dirty = directory.trim() !== saved?.directory

  return <section className="max-w-2xl space-y-5">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Database size={20} />Copias de seguridad</h2>
      <p className="sc-secondary mt-2">Conservamos la copia interna y guardamos una copia adicional de cada nuevo respaldo en la carpeta que elijas.</p>
      <p className="sc-secondary mt-2">Elegí una carpeta de la PC servidora, por ejemplo una carpeta local sincronizada con Google Drive. Drive se encarga de subir los archivos.</p></div>
    {!saved ? busy ? <LoadingSpinner inline label="Cargando carpeta de respaldos…" /> : <div role="alert"><p>{loadError}</p><button type="button" className="ws-button mt-3" onClick={() => setRetry(value => value + 1)}>Reintentar</button></div> : <>
      <form className="ws-form" onSubmit={save}>
        <label>Carpeta en la PC servidora<input required value={directory} onChange={event => setDirectory(event.target.value)} disabled={busy} placeholder="Elegí una carpeta" /></label>
        <div><button type="button" className="ws-button" disabled={busy} onClick={() => { setAddress(directory); setPicker(true); browse(directory) }}><FolderOpen size={16} />Elegir carpeta</button></div>
        <p className="sc-secondary">Las carpetas elegidas guardan los respaldos dentro de una subcarpeta llamada ServiceCenter.</p>
        {saved.destination && <p className="sc-secondary break-all">Destino actual: {saved.destination}</p>}
        <div className="ws-buttons"><button className="ws-button primary" disabled={busy || !dirty || !directory.trim()}>Guardar carpeta</button><button type="button" className="ws-button" disabled={busy || dirty || !saved.destination} onClick={createNow}>Crear copia ahora</button></div>
      </form>
      <Link className="inline-block text-sm underline" to="/backups">Ver y restaurar copias</Link>
    </>}
    <Modal open={picker} onClose={closePicker} title="Elegir carpeta de la PC servidora" maxWidth="max-w-2xl">
      <div className="ws-form">
        <form className="ws-form" onSubmit={event => { event.preventDefault(); if (!loadingFolders) browse(address) }}>
          <label>Ruta de carpeta<input value={address} onChange={event => setAddress(event.target.value)} disabled={loadingFolders} placeholder="Ruta completa en la PC servidora" /></label>
          <div className="ws-buttons"><button className="ws-button" disabled={loadingFolders}>Abrir ruta</button><button type="button" className="ws-button" disabled={loadingFolders} onClick={() => browse('')}>Unidades</button>{listing?.parent !== null && listing && <button type="button" className="ws-button" disabled={loadingFolders} onClick={() => browse(listing.parent)}><ArrowUp size={16} />Subir un nivel</button>}</div>
        </form>
        {folderError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{folderError}</p>}
        {loadingFolders ? <LoadingSpinner inline label="Buscando carpetas…" /> : listing && <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700" aria-label="Carpetas disponibles">{listing.folders.map(folder => <button key={folder.path} type="button" className="flex w-full items-center gap-2 border-b border-slate-100 px-3 py-3 text-left text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800" onClick={() => browse(folder.path)}><Folder size={16} className="shrink-0" /><span className="break-all">{folder.name}</span></button>)}{!listing.folders.length && <p className="sc-secondary p-4">Esta carpeta no tiene subcarpetas.</p>}</div>}
        <div className="ws-buttons"><button type="button" className="ws-button" onClick={closePicker}>Cancelar</button><button type="button" className="ws-button primary" disabled={loadingFolders || !listing?.path} onClick={() => { setDirectory(listing.path); closePicker() }}>Usar esta carpeta</button></div>
      </div>
    </Modal>
  </section>
}
