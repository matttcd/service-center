import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { prisma } from './db.js'

const invalid = (message) => Object.assign(new Error(message), { status: 400 })

async function directoryPath(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || [...value].some(char => char.charCodeAt(0) < 32) || !path.isAbsolute(value.trim()) || process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(value.trim())) {
    throw invalid('Elegí una carpeta con ruta absoluta en la PC servidora.')
  }
  try {
    const directory = await fs.realpath(value.trim())
    if (!(await fs.stat(directory)).isDirectory()) throw new Error()
    return directory
  } catch { throw invalid('La carpeta no existe o la cuenta del servicio no puede acceder a ella.') }
}

export async function getBackupDestination() {
  const saved = await prisma.config.findUnique({ where: { key: 'backup-destination' } })
  const directory = saved?.value?.directory
  if (typeof directory === 'string' && directory) return { directory, destination: path.join(directory, 'ServiceCenter') }
  const fallback = process.env.BACKUP_EXPORT_DIR || ''
  return { directory: fallback, destination: fallback }
}

export async function browseBackupFolders(value = '') {
  if (value === '') {
    const roots = process.platform === 'win32' ? Array.from({ length: 26 }, (_, index) => `${String.fromCharCode(65 + index)}:\\`) : ['/']
    const folders = (await Promise.all(roots.map(async directory => {
      try { return (await fs.stat(directory)).isDirectory() ? { name: directory, path: directory } : null } catch { return null }
    }))).filter(Boolean)
    return { path: '', parent: null, folders }
  }
  const directory = await directoryPath(value)
  let entries
  try { entries = await fs.readdir(directory, { withFileTypes: true }) }
  catch { throw invalid('No se puede leer esta carpeta con la cuenta del servicio.') }
  return {
    path: directory, parent: path.dirname(directory) === directory ? '' : path.dirname(directory),
    folders: entries.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name, 'es')).map(entry => ({ name: entry.name, path: path.join(directory, entry.name) })),
  }
}

export async function prepareBackupDestination(value) {
  const directory = await directoryPath(value)
  const destination = path.join(directory, 'ServiceCenter')
  const internal = path.resolve(process.env.DATA_DIR || fileURLToPath(new URL('./data', import.meta.url)), 'backups')
  const relative = path.relative(internal, directory)
  if (!relative || !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)) throw invalid('Elegí una carpeta distinta de la carpeta interna de respaldos.')
  let probe, created = false
  try {
    await fs.mkdir(destination, { recursive: true })
    probe = path.join(destination, `.write-check-${randomUUID()}`)
    const handle = await fs.open(probe, 'wx', 0o600)
    created = true
    await handle.close()
  } catch { throw invalid('No se puede escribir en la carpeta. Revisá los permisos de la cuenta del servicio y que Google Drive esté disponible.') }
  finally { if (created) await fs.unlink(probe).catch(() => {}) }
  return { directory, destination }
}
