// Client-side photo shrink before upload. Phone photos are 2–6 MB; a 1600px
// JPEG is ~0.3–0.6 MB, plenty for "what does the equipment look like".
// Anything we can't decode (PDFs, HEIC outside Safari, ...) uploads as-is.

const MAX_EDGE = 1600
const QUALITY = 0.82

export interface PreparedFile {
  blob: Blob
  filename: string
  mime: string
}

export async function prepareUpload(file: File): Promise<PreparedFile> {
  const original: PreparedFile = { blob: file, filename: file.name || 'file', mime: file.type || 'application/octet-stream' }
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)) return original

  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
    if (scale === 1 && file.type === 'image/jpeg' && file.size < 1_000_000) {
      bmp.close()
      return original
    }
    const w = Math.round(bmp.width * scale)
    const h = Math.round(bmp.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return original
    ctx.fillStyle = '#fff' // PNG transparency → white, not black
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
    if (!blob || blob.size >= file.size) return original
    const base = (file.name || 'photo').replace(/\.[^.]+$/, '')
    return { blob, filename: `${base}.jpg`, mime: 'image/jpeg' }
  } catch {
    return original
  }
}
