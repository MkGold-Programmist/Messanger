// Поиск с опечатками на fuse.js: «мрия» найдёт «Мария», «yjdjcnb» — «Новости».
import Fuse from 'fuse.js'
import { queryVariants } from './search'

const OPTIONS = { includeScore: true, ignoreLocation: true, threshold: 0.34, minMatchCharLength: 1 }

// Создаёт функцию поиска по списку: опечатки прощаются, раскладка исправляется.
// keys — поля объекта (или функции), по которым ищем.
export const fuzzy = (list, keys) => {
  const fuse = new Fuse(list, { ...OPTIONS, keys })
  return (q, limit = 20) => {
    const best = new Map()
    for (const v of queryVariants(q)) {
      for (const r of fuse.search(v, { limit })) {
        const prev = best.get(r.refIndex)
        if (!prev || r.score < prev.score) best.set(r.refIndex, r)
      }
    }
    return [...best.values()].sort((a, b) => a.score - b.score).slice(0, limit).map((r) => r.item)
  }
}

