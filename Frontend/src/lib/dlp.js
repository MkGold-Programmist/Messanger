// DLP — «страж утечек»: те же правила, что и на сервере (Backend/app/dlp.py).
// Срабатывает до отправки и предлагает отправить сообщение как конфиденциальное.
const CARD = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g
const ACCOUNT = /(?<!\d)\d{20}(?!\d)/
const IBAN = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/
const PASSWORD = /(?:парол[ья]|password|passwd|pwd|pass)\s*[:=—-]\s*\S{4,}/i
const SECRET = /\b(?:sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/
const PRIVATE_KEY = /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/
const PASSPORT = /паспорт\D{0,20}\d{2}\s?\d{2}\s?\d{6}/i

export const DLP_LABELS = {
  card: 'номер банковской карты',
  account: 'номер банковского счёта',
  iban: 'IBAN',
  password: 'пароль',
  secret: 'ключ доступа или токен',
  private_key: 'закрытый ключ',
  passport: 'паспортные данные',
}

const luhn = (digits) => {
  let sum = 0
  let alt = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = +digits[i]
    if (alt) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    alt = !alt
  }
  return sum % 10 === 0
}

export const scanSensitive = (text) => {
  if (!text) return []
  const found = []
  for (const m of text.matchAll(CARD)) {
    const digits = m[0].replace(/\D/g, '')
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) {
      found.push('card')
      break
    }
  }
  if (ACCOUNT.test(text)) found.push('account')
  if (IBAN.test(text)) found.push('iban')
  if (PASSWORD.test(text)) found.push('password')
  if (SECRET.test(text)) found.push('secret')
  if (PRIVATE_KEY.test(text)) found.push('private_key')
  if (PASSPORT.test(text)) found.push('passport')
  return found
}
