import { expect, it } from 'vitest'
import sharp from '../../server/node_modules/sharp/dist/index.mjs'
import { processOrderPhoto } from '../../server/order-photos.js'

it('corrige orientación, quita EXIF y genera JPEG y miniatura acotados', async () => {
  const input = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: '#dd3300' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer()
  const result = await processOrderPhoto(input)
  const metadata = await sharp(result.image).metadata()
  expect(metadata).toMatchObject({ format: 'jpeg', width: 1280, height: 2560 })
  expect(metadata.exif).toBeUndefined()
  expect(metadata.orientation).toBeUndefined()
  expect(result.size).toBe(result.image.length)
  expect((await sharp(result.thumbnail).metadata()).height).toBe(320)
})

it.each(['png', 'webp', 'jpeg'])('acepta %s y no agranda fotos pequeñas', async format => {
  const input = await sharp({ create: { width: 80, height: 40, channels: 4, background: '#00000000' } }).toFormat(format).toBuffer()
  const result = await processOrderPhoto(input)
  expect(result).toMatchObject({ width: 80, height: 40 })
  expect((await sharp(result.image).metadata()).format).toBe('jpeg')
})

it.each([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'), Buffer.from('ejecutable disfrazado de foto'), Buffer.alloc(0), Buffer.alloc(10 * 1024 * 1024 + 1)])('rechaza archivos inválidos o fuera de límite (%#)', async input => {
  await expect(processOrderPhoto(input)).rejects.toMatchObject({ status: 400 })
})

it('rechaza GIF aunque sea de una sola imagen', async () => {
  const input = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ffffff' } }).gif().toBuffer()
  await expect(processOrderPhoto(input)).rejects.toMatchObject({ status: 400 })
})

it('rechaza PNG animado aunque el decodificador omita el número de cuadros', async () => {
  const input = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAACAAAAAgAAAAAAAAAAAAEACgAA6FTcAAAAABFJREFUCJlj+M/A8B+EGWAMAEfKB/l5tH3SAAAAGmZjVEwAAAABAAAAAgAAAAIAAAAAAAAAAAABAAoAAHMnNtQAAAAUZmRBVAAAAAIImWNgYPj/H4KhDAA/0gf5OuHM3wAAAABJRU5ErkJggg==', 'base64')
  await expect(processOrderPhoto(input)).rejects.toMatchObject({ status: 400 })
})
