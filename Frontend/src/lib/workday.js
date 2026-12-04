// Рабочий день: состояние «начат / перерыв / завершён» и живой счётчик.
import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { useApp } from '../context/AppContext'

const STATE = {
  off: { label: 'День не начат', color: '#ab9fa1' },
  working: { label: 'Работаю', color: '#1f9d55' },
  paused: { label: 'Перерыв', color: '#e0901b' },
  done: { label: 'День завершён', color: '#8a7f81' },
}

// Состояние рабочего дня: одно на вкладку, синхронизация через событие.
export const useWorkDay = () => {
  const { toast } = useApp()
  const [day, setDay] = useState(null)
  const [now, setNow] = useState(0)

  const load = useCallback(() => api.get('/api/timeman/today').then((d) => setDay({ ...d, at: Date.now() })).catch(() => {}), [])

  useEffect(() => {
    load()
    const on = (e) => (e.detail ? setDay({ ...e.detail, at: Date.now() }) : load())
    window.addEventListener('bastion:timeman', on)
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      window.removeEventListener('bastion:timeman', on)
      clearInterval(id)
    }
  }, [load])

  const act = async (action, body) => {
    try {
      const d = await api.post(`/api/timeman/${action}`, body)
      window.dispatchEvent(new CustomEvent('bastion:timeman', { detail: d }))
      return d
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  // Живой счётчик: к серверному значению прибавляем время с момента загрузки.
  const live = day ? day.worked_seconds + (day.status === 'working' && now > day.at ? Math.floor((now - day.at) / 1000) : 0) : 0
  return { day, live, act, reload: load }
}

export const dayState = (s) => STATE[s] || STATE.off

