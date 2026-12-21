// Keep the original watermark until every page has been applied. An edit to
// an already visited id during pagination is picked up by the next sync.
export async function* chatPages(first, since, fetchNext, signal) {
  let page = first
  let previous = 0
  while (!signal.aborted) {
    const cursor = page.next_after_id
    if (cursor == null) {
      yield { ...page, server_time: first.server_time }
      return
    }
    if (!Number.isSafeInteger(cursor) || cursor <= previous) throw new Error('Invalid chat cursor')
    yield { ...page, server_time: since }
    if (signal.aborted) return
    previous = cursor
    page = await fetchNext({ since, after_id: cursor })
  }
}
