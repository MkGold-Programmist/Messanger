// Цвета интерфейса. Выбранные ранее акценты по-прежнему доступны.
export const ACCENTS = [
  { id: 'prism', label: 'Призма', light: '#345eef', dark: '#587dff' },
  { id: 'graphite', label: 'Графит', light: '#343942', dark: '#616a7a' },
  { id: 'red', label: 'Красный', light: '#d71f2b', dark: '#ec2533' },
  { id: 'orange', label: 'Оранжевый', light: '#e2560b', dark: '#ff7a1a' },
  { id: 'green', label: 'Зелёный', light: '#14904a', dark: '#22c55e' },
  { id: 'emerald', label: 'Изумрудный', light: '#0b8a7a', dark: '#14c4ac' },
  { id: 'sky', label: 'Голубой', light: '#0b7fc0', dark: '#2bb2f5' },
  { id: 'blue', label: 'Синий', light: '#2457e0', dark: '#4f7dff' },
  { id: 'violet', label: 'Фиолетовый', light: '#7034e0', dark: '#9566ff' },
  { id: 'pink', label: 'Розовый', light: '#d0246f', dark: '#ff4f9a' },
  { id: 'midnight', label: 'Полночь', light: '#304b82', dark: '#4263a8' },
  { id: 'jade', label: 'Нефрит', light: '#23684c', dark: '#287c59' },
  { id: 'copper', label: 'Медь', light: '#9b482d', dark: '#a95336' },
  { id: 'plum', label: 'Слива', light: '#80406b', dark: '#94517f' },
  { id: 'lagoon', label: 'Лагуна', light: '#176979', dark: '#237987' },
  { id: 'indigo', label: 'Индиго', light: '#5041a5', dark: '#6453b8' },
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
