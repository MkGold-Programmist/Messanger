// Сквозное шифрование секретных чатов (WebCrypto).
//
// • У каждого устройства своя пара ключей ECDH P-256. Приватный ключ создаётся с
//   extractable: false — его нельзя выгрузить даже кодом самого приложения — и
//   хранится в IndexedDB этого браузера.
// • Общий ключ чата: ECDH(мой приватный, публичный собеседника) → HKDF-SHA-256
//   (соль — id чата) → AES-256-GCM. Сервер видит только шифротекст.
// • Отпечаток ключей показывается обоим участникам: совпадает — посредника нет.

const DB_NAME = 'bastion-e2e'
const STORE = 'keys'
const PREFIX = 'e2e:v1:'
const enc = new TextEncoder()
const dec = new TextDecoder()

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0))

export const e2eSupported = () => !!(window.crypto?.subtle && window.indexedDB)

const idb = () =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const idbOp = async (mode, fn) => {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
  })
}

let deviceKeyPromise = null

// Ключ этого устройства (создаётся при первом секретном чате).
export const getDeviceKey = () => {
  if (!deviceKeyPromise) {
    deviceKeyPromise = (async () => {
      const stored = await idbOp('readonly', (s) => s.get('device'))
      if (stored?.privateKey && stored?.publicRaw) return stored
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
      const publicRaw = b64u(await crypto.subtle.exportKey('raw', pair.publicKey))
      const record = { privateKey: pair.privateKey, publicRaw }
      await idbOp('readwrite', (s) => s.put(record, 'device'))
      return record
    })().catch((e) => {
      deviceKeyPromise = null
      throw e
    })
  }
  return deviceKeyPromise
}

export const devicePublicKey = async () => (await getDeviceKey()).publicRaw

// При выходе из аккаунта ключ устройства уничтожается — секретные чаты на нём больше не прочитать.
export const wipeDeviceKey = async () => {
  deviceKeyPromise = null
  chatKeys.clear()
  try {
    await idbOp('readwrite', (s) => s.delete('device'))
  } catch {
    /* нет базы — нечего стирать */
  }
}

const chatKeys = new Map()

const deriveChatKey = async (chatId, peerPublicRaw) => {
  const cacheKey = `${chatId}:${peerPublicRaw}`
  if (chatKeys.has(cacheKey)) return chatKeys.get(cacheKey)
  const promise = (async () => {
    const { privateKey } = await getDeviceKey()
    const peer = await crypto.subtle.importKey('raw', unb64u(peerPublicRaw), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256)
    const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(chatId), info: enc.encode('bastion-e2e-v1') },
      hkdf,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
  })()
  chatKeys.set(cacheKey, promise)
  return promise
}

/*
  Состояние секретного чата для этого устройства:
  ready     — ключи согласованы, можно писать;
  accept    — собеседник создал чат, нужно подключить ключ этого устройства;
  waiting   — ждём, пока собеседник откроет чат;
  elsewhere — чат привязан к другому устройству (как в Telegram).
*/
export const secretState = async (chat, meId) => {
  const s = chat?.secret
  if (!s) return { state: 'none' }
  const mine = await devicePublicKey()
  const iAmInitiator = s.initiator_id === meId
  const myKey = iAmInitiator ? s.init_key : s.peer_key
  const peerKey = iAmInitiator ? s.peer_key : s.init_key
  if (!iAmInitiator && !s.peer_key) return { state: 'accept', mine }
  if (myKey !== mine) return { state: 'elsewhere' }
  if (!peerKey) return { state: 'waiting' }
  return { state: 'ready', peerKey }
}

export const isCipher = (text) => typeof text === 'string' && text.startsWith(PREFIX)

export const encryptFor = async (chatId, peerKey, plaintext) => {
  const key = await deriveChatKey(chatId, peerKey)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(chatId) }, key, enc.encode(plaintext))
  return `${PREFIX}${b64u(iv)}:${b64u(ct)}`
}

export const decryptFor = async (chatId, peerKey, cipher) => {
  if (!isCipher(cipher)) return cipher
  const [ivPart, ctPart] = cipher.slice(PREFIX.length).split(':')
  const key = await deriveChatKey(chatId, peerKey)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(ivPart), additionalData: enc.encode(chatId) }, key, unb64u(ctPart))
  return dec.decode(pt)
}

// Отпечаток пары ключей: 4 строки по 4 эмодзи + цифровой код. Одинаков у обоих участников.
const EMOJI = ['🍎', '🚀', '🐳', '🌵', '🎈', '🔑', '🦊', '🍋', '🌙', '⚓', '🎯', '🧩', '🐝', '🍀', '🔥', '🌊', '🦉', '🍇', '🛡️', '🎲', '🌻', '🐙', '⭐', '🍉', '🦋', '🎸', '🏔️', '🍒', '🐢', '💎', '🌈', '🧭']
export const keyFingerprint = async (a, b) => {
  const [x, y] = [a, b].sort()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${x}|${y}`)))
  const emoji = Array.from(digest.slice(0, 16), (n) => EMOJI[n % EMOJI.length])
  const digits = Array.from(digest.slice(16, 26), (n) => String(n % 100).padStart(2, '0'))
  return { emoji, code: digits.join(' ') }
}
