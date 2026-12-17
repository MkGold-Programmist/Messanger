// Прочитать сообщение вслух — встроенный синтез речи браузера (без сервера и библиотек).
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

export const speak = (text) => {
  if (!canSpeak() || !text) return false
  const synth = window.speechSynthesis
  if (synth.speaking) {
    synth.cancel() // второе нажатие — остановить
    return false
  }
  const u = new SpeechSynthesisUtterance(text.slice(0, 4000))
  u.lang = /[а-яё]/i.test(text) ? 'ru-RU' : 'en-US'
  const voice = synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith(u.lang.slice(0, 2)))
  if (voice) u.voice = voice
  u.rate = 1.05
  synth.speak(u)
  return true
}
