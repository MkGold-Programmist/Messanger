// Цвет мессенджера. Красный — фирменный, остальные цвета пользователь выбирает сам в
// Настройках → Оформление. У каждого цвета два оттенка: для светлой темы (кнопки, своя
// плашка на белом) и для тёмной (ярче, чтобы светиться на чёрном). Все остальные оттенки
// (мягкий фон, градиент своих сообщений, свечение, зарево фона, навигация) index.css
// выводит из них через color-mix — новый цвет добавляется одной строкой.
export const ACCENTS = [
  { id: 'red', label: 'Красный', light: '#d71f2b', dark: '#ec2533' },
  { id: 'orange', label: 'Оранжевый', light: '#e2560b', dark: '#ff7a1a' },
  { id: 'green', label: 'Зелёный', light: '#14904a', dark: '#22c55e' },
  { id: 'emerald', label: 'Изумрудный', light: '#0b8a7a', dark: '#14c4ac' },
  { id: 'sky', label: 'Голубой', light: '#0b7fc0', dark: '#2bb2f5' },
  { id: 'blue', label: 'Синий', light: '#2457e0', dark: '#4f7dff' },
  { id: 'violet', label: 'Фиолетовый', light: '#7034e0', dark: '#9566ff' },
  { id: 'pink', label: 'Розовый', light: '#d0246f', dark: '#ff4f9a' },
]

export const accentOf = (id) => ACCENTS.find((a) => a.id === id) || ACCENTS[0]

// Красный — без атрибута: так фирменная тема рисуется ровно как раньше, своими токенами.
export const applyAccent = (id) => {
  const a = accentOf(id)
  const root = document.documentElement
  if (a.id === 'red') {
    root.removeAttribute('data-accent')
    root.style.removeProperty('--b-light')
    root.style.removeProperty('--b-dark')
  } else {
    root.setAttribute('data-accent', a.id)
    root.style.setProperty('--b-light', a.light)
    root.style.setProperty('--b-dark', a.dark)
  }
  try {
    localStorage.setItem('bastion.accent', a.id)
  } catch {
    /* приватный режим */
  }
}
