import { useState } from 'react'
import { languages, setLocale, tr } from '../../lib/i18n.js'
import { useLocale } from '../../lib/useLocale.js'
import { inputClass } from './kit'

export default function LanguageSelect() {
  const locale = useLocale()
  const [failed, setFailed] = useState(false)
  const changeLanguage = async (event) => {
    setFailed(false)
    try { await setLocale(event.target.value) } catch { setFailed(true) }
  }
  return (
    <label className="mb-5 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
      {tr('Язык интерфейса')}
      <select className={inputClass + ' max-w-44'} value={locale} onChange={changeLanguage}>
        {Object.entries(languages).map(([code, name]) => (
          <option key={code} value={code} lang={code}>{name}</option>
        ))}
      </select>
      {failed && <span role="alert">{tr('Не удалось загрузить язык. Попробуйте ещё раз.')}</span>}
    </label>
  )
}
