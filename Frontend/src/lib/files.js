import { tr } from './i18n.js'
// Загрузка и скачивание файлов. Большие файлы идут частями по 3 МБ:
// у Vercel лимит 4,5 МБ на запрос, а так можно передавать до 50 МБ.
import { absoluteUrl, api } from './api'

export const MAX_UPLOAD_MB = 50
const SINGLE_LIMIT = 3.5 * 1024 * 1024

export const uploadFile = async (file, onProgress = () => {}) => {
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) throw new Error(tr("Файл больше {value0} МБ", { value0: MAX_UPLOAD_MB }))
  if (file.size <= SINGLE_LIMIT) {
    onProgress(0.1)
    const res = await api.upload(file)
    onProgress(1)
    return res
  }
  const init = await api.post('/api/files/uploads', { name: file.name, mime: file.type || 'application/octet-stream', size: file.size })
  for (let i = 0; i < init.parts; i++) {
    const chunk = file.slice(i * init.chunk_size, (i + 1) * init.chunk_size)
    // Сетевые сбои на мобильном интернете — до трёх попыток на часть.
    for (let attempt = 0; ; attempt++) {
      try {
        await api.put(`/api/files/uploads/${init.id}/${i}`, chunk)
        break
      } catch (e) {
        if (attempt >= 2 || e.status >= 400) throw e
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
      }
    }
    onProgress((i + 1) / init.parts)
  }
  return api.post(`/api/files/uploads/${init.id}/complete`)
}

// Собрать файл в браузере (для больших — по частям) и вернуть Blob.
export const fetchFileBlob = async (file, onProgress = () => {}) => {
  const url = absoluteUrl(file.url)
  const parts = file.parts || 1
  if (parts <= 1) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(tr("Не удалось скачать файл"))
    onProgress(1)
    return res.blob()
  }
  const chunks = []
  for (let i = 0; i < parts; i++) {
    const res = await fetch(`${url}&part=${i}`)
    if (!res.ok) throw new Error(tr("Не удалось скачать файл"))
    chunks.push(await res.arrayBuffer())
    onProgress((i + 1) / parts)
  }
  return new Blob(chunks, { type: file.mime || 'application/octet-stream' })
}

export const saveBlob = (blob, name) => {
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 10000)
}
