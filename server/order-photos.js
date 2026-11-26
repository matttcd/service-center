import { createHash } from 'node:crypto'
import multer from 'multer'
import sharp from 'sharp'

const MAX_PHOTOS = 10
const MAX_INPUT = 10 * 1024 * 1024
const metadataSelect = { id: true, orderId: true, by: true, byName: true, at: true, description: true, width: true, height: true, size: true }
const failure = (status, message) => Object.assign(new Error(message), { status })
const uploader = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_INPUT, files: 1, fields: 2, fieldSize: 2048, parts: 3 } }).single('photo')

export async function processOrderPhoto(buffer) {
  if (!buffer?.length || buffer.length > MAX_INPUT) throw failure(400, 'Elegí una foto de hasta 10 MB.')
  try {
    const source = sharp(buffer, { limitInputPixels: 60_000_000, failOn: 'warning' })
    const metadata = await source.metadata()
    if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages || 1) > 1) throw new Error('format')
    // Sharp does not expose APNG frame counts through metadata.pages.
    if (metadata.format === 'png') {
      for (let offset = 8; offset + 12 <= buffer.length;) {
        const length = buffer.readUInt32BE(offset)
        if (length > buffer.length - offset - 12) throw new Error('png chunk')
        const type = buffer.toString('ascii', offset + 4, offset + 8)
        if (type === 'acTL') throw new Error('animation')
        if (type === 'IEND') break
        offset += length + 12
      }
    }
    const { data: image, info } = await source.rotate().flatten({ background: '#ffffff' })
      .resize(2560, 2560, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true })
    if (image.length > 2 * 1024 * 1024) throw failure(400, 'La foto comprimida supera 2 MB. Elegí una imagen más pequeña.')
    const thumbnail = await sharp(image).resize(320, 320, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer()
    return { image, thumbnail, width: info.width, height: info.height, size: image.length }
  } catch (error) {
    if (error.status) throw error
    throw failure(400, 'La foto no es válida. Usá JPG, PNG o WebP sin animación, de hasta 60 megapíxeles.')
  }
}

export function registerOrderPhotoRoutes(app, { prisma, auth, commit, audit }) {
  const route = '/api/orders/:id/photos'
  const findOrder = async (db, id) => {
    const order = await db.order.findUnique({ where: { id }, select: { id: true, assignedTo: true, deletedAt: true } })
    if (!order || order.deletedAt) throw failure(404, 'Orden no encontrada.')
    return order
  }
  const mayUpload = (user, order) => {
    if (!['admin', 'recepcion'].includes(user.role) && !(user.role === 'tecnico' && order.assignedTo === user.id)) {
      throw failure(403, 'Solo recepción, administración o el técnico asignado pueden agregar fotos.')
    }
  }
  const handle = handler => async (req, res) => {
    try { await handler(req, res) }
    catch (error) {
      if (!error.status) throw error
      res.status(error.status).json({ error: error.message })
    }
  }
  // Serializes the photo limit with reassignment, deletion and other intakes.
  const lockOrder = async (db, id) => { await db.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE` }

  app.get(route, auth, handle(async (req, res) => {
    await findOrder(prisma, req.params.id)
    const photos = await prisma.orderPhoto.findMany({ where: { orderId: req.params.id }, select: metadataSelect, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
    res.json({ photos, limit: MAX_PHOTOS })
  }))

  app.post(route, auth, async (req, res, next) => {
    try { mayUpload(req.user, await findOrder(prisma, req.params.id)) }
    catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); throw error }
    uploader(req, res, error => {
      if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'La foto supera 10 MB.' : 'Subí una foto por vez, con su descripción opcional.' })
      next()
    })
  }, handle(async (req, res) => {
    const id = req.body?.id
    const description = req.body?.description ?? ''
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw failure(400, 'Identificador de carga inválido.')
    if (typeof description !== 'string' || description.trim().length > 500) throw failure(400, 'La descripción debe tener hasta 500 caracteres.')
    if (!req.file) throw failure(400, 'Elegí una foto.')
    const text = description.trim()
    const hash = createHash('sha256').update(req.file.buffer).update(JSON.stringify(text)).digest('hex')
    const processed = await processOrderPhoto(req.file.buffer)
    const result = await commit(async db => {
      await lockOrder(db, req.params.id)
      mayUpload(req.user, await findOrder(db, req.params.id))
      const existing = await db.orderPhoto.findUnique({ where: { id }, select: { ...metadataSelect, hash: true } })
      if (existing) {
        if (existing.orderId !== req.params.id || existing.by !== req.user.id || existing.hash !== hash) throw failure(409, 'La solicitud de carga corresponde a otra foto.')
        const { hash: _hash, ...photo } = existing
        return { photo, created: false }
      }
      if (await db.orderPhoto.count({ where: { orderId: req.params.id } }) >= MAX_PHOTOS) throw failure(409, 'Esta orden ya tiene 10 fotos.')
      const photo = await db.orderPhoto.create({ data: { id, orderId: req.params.id, by: req.user.id, byName: req.user.name, description: text, hash, ...processed }, select: metadataSelect })
      await audit('create', 'order_photos', id, req.user.id, `Foto agregada a la orden ${req.params.id}`, db)
      return { photo, created: true }
    }, { useTransaction: true })
    res.status(result.created ? 201 : 200).json({ photo: result.photo })
  }))

  app.get(route + '/:photoId/:variant', auth, handle(async (req, res) => {
    if (!['image', 'thumbnail'].includes(req.params.variant)) throw failure(404, 'Foto no encontrada.')
    await findOrder(prisma, req.params.id)
    const photo = await prisma.orderPhoto.findUnique({ where: { id: req.params.photoId }, select: { orderId: true, [req.params.variant]: true } })
    if (!photo || photo.orderId !== req.params.id) throw failure(404, 'Foto no encontrada.')
    res.type('image/jpeg').send(Buffer.from(photo[req.params.variant]))
  }))

  app.delete(route + '/:photoId', auth, handle(async (req, res) => {
    await commit(async db => {
      await lockOrder(db, req.params.id)
      await findOrder(db, req.params.id)
      const photo = await db.orderPhoto.findUnique({ where: { id: req.params.photoId }, select: { orderId: true, by: true } })
      if (!photo || photo.orderId !== req.params.id) throw failure(404, 'Foto no encontrada.')
      if (req.user.role !== 'admin' && photo.by !== req.user.id) throw failure(403, 'Solo el administrador o quien subió la foto pueden eliminarla.')
      await db.orderPhoto.delete({ where: { id: req.params.photoId } })
      await audit('delete', 'order_photos', req.params.photoId, req.user.id, `Foto eliminada de la orden ${req.params.id}`, db)
    }, { useTransaction: true })
    res.json({ ok: true })
  }))
}
