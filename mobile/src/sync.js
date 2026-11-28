import { api } from './api'
import { allBooks, getMeta, setMeta, pendingChanges, clearChange, saveBook, pendingUploads, clearUpload } from './db'

export async function syncNow() {
  const uploads = await pendingUploads()
  for (const item of uploads) {
    try {
      await api.upload(item.filename, item.blob)
      await clearUpload(item.filename)
      if (item.book) await saveBook({ ...item.book, pendingUpload: false })
    } catch (e) {
      console.warn('upload pending, retry later', item.filename, e)
    }
  }
  const changes = await pendingChanges()
  const since = await getMeta('lastSync', '')
  const result = await api.sync(changes, since)
  for (const book of result.books || []) {
    await saveBook(book, false)
  }
  for (const change of changes) {
    await clearChange(change.key)
  }
  await setMeta('lastSync', result.serverTime)
  return result
}

export async function bootstrap() {
  const local = await allBooks()
  if (local.length) return local
  try {
    const remote = await api.listBooks()
    for (const book of remote.books || []) await saveBook(book, false)
    await setMeta('lastSync', remote.serverTime)
    return remote.books || []
  } catch (e) {
    return []
  }
}
