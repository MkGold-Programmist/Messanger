# CompWork — технологии, библиотеки и функции

Один документ обо всём, на чём построен проект: фреймворки, библиотеки (с версиями и зачем они нужны),
встроенные возможности Python и браузера, а также главные модули и функции бэкенда и фронтенда.

Версии указаны те, что реально установлены (`pip` / `package-lock.json`) на декабрь 2026.

---

## 1. Общая схема

```
Браузер / PWA (React 19 + Vite)          Vercel: messanger-company
        │  /api/*  (rewrite в vercel.json)
        ▼
FastAPI (Python 3.12, serverless)        Vercel: messanger-api
        │  SQLAlchemy 2
        ▼
PostgreSQL (Neon)  —  локально SQLite
```

| Часть | Где лежит | Хостинг |
|---|---|---|
| Бэкенд (API) | `Backend/app` | Vercel, проект `messanger-api` (Python serverless, регион `cle1`) |
| Фронтенд (SPA + PWA) | `Frontend/src`, `Frontend/public` | Vercel, проект `messanger-company` (статические файлы) |
| База данных | — | Neon Postgres на проде, файл `messenger.db` (SQLite) локально и в тестах |
| CI | `.github/workflows/ci.yml` | GitHub Actions: `pytest` бэкенда + `lint` и `build` фронтенда |

---

## 2. Бэкенд

### 2.1 Фреймворки и библиотеки (`Backend/requirements.txt`)

| Библиотека | Версия | Для чего используется |
|---|---|---|
| **FastAPI** | 0.165.0 | Веб-фреймворк: роутеры, зависимости (`Depends`), валидация запросов, OpenAPI. Всё API — в `app/routers/*`. |
| **Starlette** | 1.7.0 | Основа FastAPI: middleware (`GZipMiddleware` — сжатие ответов), cookies, ответы. |
| **Uvicorn** | 0.54.0 | ASGI-сервер для локального запуска (`uvicorn app.main:app`). На Vercel не нужен. |
| **SQLAlchemy** | 2.1.9 | ORM и запросы к базе (стиль 2.0: `select()`, `Mapped[...]`), пул соединений, события `before_flush`/`after_commit` для realtime. |
| **psycopg** (binary) | 3.3.9 | Драйвер PostgreSQL. Ещё используется для `LISTEN/NOTIFY` — мгновенное пробуждение long-poll. |
| **Pydantic** | 2.13.5 | Схемы входных данных (`app/schemas.py`): типы, длины, проверки полей. |
| **PyJWT** | 2.15.0 | Короткие access-токены (JWT, HS256) и токены второго шага входа (2FA). |
| **bcrypt** | 5.1.0 | Хэширование паролей. Есть защита от измерения времени (фиктивная проверка для несуществующего логина). |
| **cryptography** | 50.0.1 | Fernet — шифрование текстов сообщений и файлов в базе; EC P-256 / AES-GCM / HKDF — Web Push (VAPID + RFC 8291). |
| **python-multipart** | ≥0.0.9 | Разбор `multipart/form-data` — загрузка файлов, аватаров, историй. |
| **anthropic** | 2.17.0 | SDK Claude для ИИ-помощника: сводка чата, задачи из переписки, перевод, черновик ответа (`routers/ai.py`). |
| **orjson** | 3.13.0 | Быстрый JSON для самых частых ответов: лента сообщений, список чатов, `/api/sync` (`app/fastjson.py`). Страница из 100 сообщений сериализуется за 0,03 мс вместо 3 мс. |

Для разработки (`requirements-dev.txt`):

| Библиотека | Версия | Для чего |
|---|---|---|
| **pytest** | 9.1.1 | Тесты API (`Backend/tests/test_api.py`, ~50 сценариев). Можно гонять на SQLite или на Postgres (`TEST_DATABASE_URL`). |
| **httpx** | 0.29.0 | Нужен `TestClient` FastAPI для запросов к приложению в тестах. |

### 2.2 Стандартная библиотека Python (без лишних зависимостей)

| Модуль | Где и зачем |
|---|---|
| `hmac`, `hashlib`, `secrets` | Подписанные ссылки на файлы и медиа, токены сброса пароля, ответ из push, «Это не я», хэши refresh-токенов и ключей ботов, подписи вебхуков. |
| `smtplib`, `ssl` | Письма: восстановление пароля, оповещение о новом входе (`mailer.py`). |
| `urllib`, `socket`, `ipaddress` | Исходящие запросы (GIF, предпросмотр ссылок, вебхуки) с защитой от обращений во внутреннюю сеть (`outbound.py`). |
| `html.parser` | Разбор страниц для предпросмотра ссылок (`linkpreview.py`). |
| `struct`, `base64`, `binascii` | TOTP-коды (RFC 6238) и Web Push. |
| `threading`, `asyncio` | Фоновый слушатель `LISTEN/NOTIFY`, ожидание событий в long-poll `/api/sync`. |
| `zoneinfo`, `datetime`, `calendar` | Часовые пояса сотрудников, рабочие часы, «тихие часы», календарь, учёт рабочего дня. |
| `json`, `re`, `uuid`, `math`, `logging` | Общие задачи; `math` — расстояние до офиса (геозона). |

### 2.3 Модули `Backend/app`

| Файл | Что делает | Главные функции |
|---|---|---|
| `main.py` | Создаёт приложение FastAPI, подключает роутеры, CORS, gzip, заголовки безопасности. | `security_headers`, `validation_handler`, `health` |
| `config.py` | Настройки из переменных окружения (Vercel/локально). | `normalize_postgres_url`, `_database_url`, `_cors_origins` |
| `database.py` | Движок БД, создание таблиц, «отпечаток» схемы, автодобавление новых колонок. | `make_engine`, `init_db`, `schema_fingerprint`, `_add_missing_columns`, `get_db` |
| `models.py`, `models_extra.py`, `models_work.py` | ORM-модели: пользователи, чаты, сообщения, файлы, реакции, опросы; стикеры, GIF, черновики, лента, wiki, истории; задачи, CRM, календарь, рабочий день. | `utcnow`, `new_uuid`, `new_invite_code` |
| `schemas.py` | Pydantic-схемы всех входящих запросов. | `_check_avatar` |
| `deps.py` | Зависимости FastAPI: текущий пользователь, админ, участие в чате, аудит. | `get_current_user`, `require_admin`, `get_membership`, `audit`, `client_ip` |
| `security.py` | Пароли, JWT, шифрование данных, подписанные ссылки, токены. | `hash_password`, `verify_password`, `create_access_token`, `encrypt_text`/`decrypt_text`, `encrypt_bytes`, `sign_file_link`, `media_link`, `new_refresh_token`, `password_problem`, `sign_reply_token`, `sign_not_me` |
| `services.py` | Сериализация в JSON и общая бизнес-логика чатов. | `serialize_messages`, `summarize_chats`, `chat_details`, `public_user`, `preview_text`, `poll_dict`, `checklist_dict`, `release_scheduled`, `purge_expired`, `is_online`, `quiet_now` |
| `realtime.py` | Мгновенное пробуждение long-poll: локальная шина + Postgres `NOTIFY`. | `publish`, `register`/`unregister`, `ensure_listener`, `_after_commit` |
| `notify.py` | Кому и что отправить push-уведомлением. | `deliver_message`, `deliver_decision`, `deliver_simple`, `message_jobs` |
| `webpush.py` | Web Push без внешних библиотек (VAPID + шифрование aes128gcm). | `send_one`, `send_many`, `encrypt`, `vapid_public_key`, `generate_vapid_keys` |
| `commitments.py` | «Договорённости»: распознаёт в русском тексте обещания («пришлю завтра») и просьбы («@Игорь, подготовь к пятнице») и разбирает срок в часовом поясе автора. Без внешних сервисов — текст не покидает сервер. | `detect`, `parse_due` |
| `dlp.py` | «Страж утечек»: карты (алгоритм Луна), пароли, ключи в тексте. | `scan`, `_luhn` |
| `totp.py` | Двухэтапная проверка: коды TOTP и резервные коды. | `new_secret`, `verify`, `otpauth_uri`, `new_backup_codes` |
| `mailer.py` | SMTP-письма. | `send`, `reset_email`, `new_login_email`, `test_email` |
| `outbound.py` | Безопасные исходящие HTTP-запросы. | `check_public_https`, `request`, `get_json` |
| `gifs.py` | Поиск GIF через Klipy или GIPHY. | `search`, `parse`, `build_url`, `klipy_media` |
| `linkpreview.py` | Предпросмотр первой ссылки в сообщении. | `first_url`, `fetch_page`, `attach`, `preview_dict` |
| `presence.py` | Проверка присутствия в офисе: Wi-Fi/IP, геозона, QR-киоск. | `evaluate`, `ip_office`, `distance_m`, `qr_now`, `late_minutes` |
| `work_common.py` | Помощники рабочих модулей. | `enc`, `dec`, `users_map`, `user_tz`, `is_admin` |
| `fastjson.py` | Быстрый JSON-ответ на orjson с откатом на стандартный путь FastAPI. | `fast_json` |

### 2.4 Роутеры API (`Backend/app/routers`)

| Файл | Префикс | Что умеет |
|---|---|---|
| `auth.py` | `/api/auth` | Регистрация, вход, 2FA, refresh-cookie, выход, активные сеансы, «Это не я», оповещение о новом входе. |
| `recovery.py` | `/api/auth` | Восстановление пароля по email, ссылка сброса от админа, тест почты. |
| `users.py` | `/api/users` | Справочник сотрудников, профиль, `PATCH /me`. |
| `chats.py` | `/api/chats` | Список чатов, личные/групповые/секретные чаты, участники и роли, прочитано/непрочитано, **черновики** (`PUT /{id}/draft`), набор текста, закрепы. |
| `messages.py` | `/api` | Отправка, правка, удаление, реакции, ветки, история правок, поручения/визы, **`GET /sync`** — единый long-poll. |
| `files.py` | `/api/files` | Загрузка (в т.ч. частями до 50 МБ) и скачивание с проверкой прав. |
| `media.py` | `/api/media` | Аватары и картинки по подписанным ссылкам. |
| `extras.py` | `/api` | Стикеры и паки, коллекция GIF, поиск GIF, быстрые ответы. |
| `topics.py` | `/api/chats/{id}/topics` | Темы в группах. |
| `bots.py` | `/api` | Боты, входящие вебхуки `/hooks/{token}`, исходящие вебхуки с подписью. |
| `push.py` | `/api/push` | Подписка Web Push, ответ и «Прочитано» прямо из уведомления. |
| `calls.py` | `/api/calls` | Звонки 1-на-1 (WebRTC): сигналинг, ответ, отбой, ICE-серверы. |
| `ai.py` | `/api/ai` | ИИ-помощник на Claude. |
| `social.py` | `/api` | Живая лента, комментарии и лайки, база знаний (wiki) с историей, дни рождения, утренняя сводка. |
| `stories.py` | `/api/stories` | Истории компании (24 ч), просмотры, реакции. |
| `tasks.py` | `/api` | Задачи и проекты: статусы, чек-листы, комментарии, таймер, счётчики. |
| `crm.py` | `/api/crm` | Сделки по стадиям, клиенты, история, аналитика воронки. |
| `commitments.py` | `/api` | «Договорённости»: обещания и просьбы из переписки — список, «готово» с ответом в чат, перенос срока, «пнуть», в задачу, ручная отметка из меню сообщения. |
| `work.py` | `/api/work/today` | «Работа → Сегодня»: обещания, ожидания, горящие задачи, встречи и застрявшие сделки одним запросом. |
| `calendar.py` | `/api` | Встречи, приглашения, ответы, занятость, повестка. |
| `timeman.py` | `/api` | Рабочий день: старт/пауза/финиш с проверкой присутствия, отчёты, сводка, настройки офисов. |
| `vitals.py` | `/api` | Приём замеров скорости (`POST /metrics/vitals`) и сводка для админа (`GET /admin/vitals`): 75-й перцентиль по телефонам/ПК, самые медленные элементы. |
| `admin.py` | `/api` | Настройки пространства, приглашения, пользователи, отзыв сеансов, журнал аудита. |

---

## 3. Фронтенд

### 3.1 Фреймворки и библиотеки (`Frontend/package.json`)

Зависимости приложения:

| Библиотека | Версия | Для чего используется |
|---|---|---|
| **React** | 19.2.7 | UI-библиотека: компоненты, хуки, `lazy`/`Suspense` для ленивых разделов. |
| **React DOM** | 19.2.7 | Отрисовка в браузере, порталы для меню и окон. |
| **React Router DOM** | 7.18.0 | Маршруты (`/c/:id`, `/tasks`, `/crm`, …), загрузка разделов по требованию, страница ошибки маршрута. |
| **Tailwind CSS** (+ `@tailwindcss/vite`) | 4.3.1 | Стили утилитарными классами; темы светлая/тёмная через CSS-переменные в `index.css`. |
| **lottie-web** (сборка `lottie_light`) | 5.12.2 | Анимированные эмодзи (Google Noto Animated Emoji). Без `eval`, поэтому совместим со строгой CSP. Грузится только при первом показе. |
| **qrcode** | 1.5.4 | QR-код для подключения 2FA в приложении-аутентификаторе. Грузится лениво. |
| **fuse.js** | 7.5.0 | Поиск с опечатками по чатам и командам (⌘K): «мрия» → «Мария». Грузится только при первом поиске (`lib/fuzzy.js`). |
| **web-vitals** | 6.2.3 | Замеры скорости у сотрудников: LCP, INP, CLS, FCP, TTFB (сборка `attribution` — показывает, какой элемент тормозит). Грузится в свободное время после старта (`lib/vitals.js`). |
| **@fontsource/golos-text**, **@fontsource/unbounded** | 5.3.1 | Шрифты со своего домена (только кириллица и латиница, 7–21 КБ на начертание). Раньше подключались блокирующей ссылкой на Google Fonts: первый экран ждал сторонний сервер, а в России он бывает медленным. |

Инструменты разработки:

| Библиотека | Версия | Для чего |
|---|---|---|
| **rollup-plugin-visualizer** | 7.3.0 | Карта бандла: `npm run analyze` → `dist/stats.html` (что сколько весит в gzip/brotli). |
| **Vite** | 8.0.16 | Сборщик и dev-сервер; в разработке проксирует `/api` на `localhost:8000` (`vite.config.js`). |
| **@vitejs/plugin-react** | 6.0.2 | JSX и быстрая перезагрузка компонентов. |
| **ESLint** (+ `@eslint/js`, `globals`) | 10.5.0 | Проверка кода (`npm run lint`). |
| **eslint-plugin-react-hooks** | 7.1.x | Правила хуков React (зависимости эффектов, неизменяемость). |
| **eslint-plugin-react-refresh** | 0.5.x | Файлы компонентов экспортируют только компоненты. |
| **PostCSS**, **Autoprefixer** | 8.5 / 10.5 | Обработка CSS и префиксы для старых браузеров. |
| **@types/react**, **@types/react-dom** | 19.x | Подсказки типов в редакторе. |

### 3.2 Возможности браузера (без библиотек)

| API | Где и зачем |
|---|---|
| **WebCrypto** (`crypto.subtle`) | Сквозное шифрование секретных чатов: ключи ECDH на устройстве, AES-GCM (`lib/e2e.js`). |
| **IndexedDB** | Хранение ключа устройства для секретных чатов. |
| **Service Worker**, **Push API**, **Notification** | PWA и push-уведомления, ответ из уведомления (`public/sw.js`, `lib/push.js`). |
| **WebRTC** (`RTCPeerConnection`, `getUserMedia`, `getDisplayMedia`) | Аудио/видеозвонки и показ экрана (`components/chat/CallWindow.jsx`). |
| **MediaRecorder** | Голосовые сообщения, «кружки», видео для историй. |
| **AudioContext** | Звуки сообщений и звонков, визуализация голоса. |
| **Geolocation** | Отправка геопозиции, проверка геозоны офиса. |
| **Web Speech API** (`speechSynthesis`) | «Прочитать вслух» в меню сообщения. |
| **IntersectionObserver**, **ResizeObserver** | Подгрузка ленты, остановка анимаций вне экрана, раскладка. |
| **View Transitions** (`startViewTransition`) | Плавные переходы между разделами (`lib/nav.js`). |
| **Clipboard**, **Vibration** | Копирование ссылок и текста, отклик на долгое нажатие на телефоне. |
| **localStorage / sessionStorage** | Тема, черновики, недавние эмодзи и стикеры, кэш настроек. |
| **fetch** с `keepalive` | Черновик успевает уйти на сервер, даже если вкладку закрыли. |

### 3.3 Внешние сервисы

| Сервис | Для чего |
|---|---|
| **Klipy** / **GIPHY** | Поиск GIF (Klipy — прямо из браузера, `lib/klipy.js`). |
| **OpenStreetMap** | Плитки карты для сообщений с геопозицией. |
| **Google Noto Animated Emoji** | Файлы анимаций эмодзи (CC BY 4.0), лежат локально в `public/emoji/anim`. |
| **Anthropic Claude** | ИИ-помощник (через бэкенд, ключ хранится только на сервере). |

### 3.4 Структура `Frontend/src`

| Путь | Что там |
|---|---|
| `main.jsx`, `App.jsx` | Точка входа, маршруты, ленивые разделы, провайдеры. |
| `context/AppContext.jsx` | Текущий пользователь, тема, вход/выход (`AppProvider`, `useApp`). |
| `context/ChatsContext.jsx` | Список чатов, единый long-poll `/api/sync`, счётчики (`ChatsProvider`, `useChats`). |
| `pages/` | Разделы: вход и регистрация, сброс пароля, чаты (`Home`), задачи, CRM, календарь, лента, база знаний, сотрудники, настройки, админка. |
| `components/chat/` | Всё про переписку: `ChatList`, `ChatView`, `Composer` (поле ввода), `MessageBubble`, `MessageMenus`, `EmojiPanel`, `Sticker`, `PollCard`, `ChecklistCard`, `VisaCard`, `CommitmentChip` (плашка договорённости), `CallHost` + `CallWindow` (окно звонка грузится только при звонке), `SecretChat`, `ThreadPanel`, `Topics`, `MediaPanel` и др. |
| `components/layout/` | Каркас: `AppShell` (навигация), `PaletteHost` + `CommandPalette` (⌘K, грузится при первом вызове), `Digest` (утренняя сводка), `CatchUp` («Пока вас не было»), `TwoFactor`, `SessionsList`, `PushSettings`, `RouteError`. |
| `components/social/` | Истории (`Stories`, `StoryStrip`, `StoryRing`), поздравления, доп. настройки, `AppSpeed` — «Скорость приложения» в Центре безопасности. |
| `components/work/` | Канбан, карточки и формы задач и сделок, события календаря. |
| `components/ui/` | Общие элементы: `kit.jsx` (кнопки, окна, поля), `Icon`, `HScroll`, `AnimatedEmoji`. |

### 3.5 Модули `Frontend/src/lib`

| Файл | Назначение | Главные функции |
|---|---|---|
| `api.js` | Клиент API: токены, автообновление сессии, ошибки. | `api.get/post/putJson/…`, `tokenStore`, `refreshSession`, `absoluteUrl` |
| `extras.js` | Черновики (синхронизация с задержкой, отправка при закрытии вкладки), быстрые ответы, GIF. | `syncDraft`, `cancelDraft`, `flushDraft`, `loadQuickReplies`, `slashQuery`, `loadGifs` |
| `chatCache.js` | Кэш открытых чатов в памяти, предзагрузка. | `getCachedChat`, `rememberChat`, `prefetchChat`, `prefetchMany` |
| `outbox.js` | Очередь отправки без сети. | `enqueue`, `flushOutbox`, `startOutbox`, `useOutbox` |
| `files.js` | Загрузка файлов частями и скачивание. | `uploadFile`, `fetchFileBlob`, `saveBlob` |
| `e2e.js` | Сквозное шифрование секретных чатов. | `encryptFor`, `decryptFor`, `getDeviceKey`, `keyFingerprint` |
| `push.js` | Service worker и Web Push. | `registerServiceWorker`, `enablePush`, `disablePush`, `playMessageSound` |
| `calls.js` | Состояние текущего звонка. | `startCall`, `getActiveCall`, `subscribeActiveCall`, `playTone` |
| `emoji.js` | Каталог эмодзи (≈350 шт.) с русскими словами для поиска, недавние. | `EMOJI_GROUPS`, `searchEmoji`, `recentEmoji`, `rememberEmoji` |
| `emojiAnimated.js` | Какие эмодзи анимированы (125 шт.) и где их файл. | `ANIMATED`, `animatedFile` |
| `rich.js` | Большие эмодзи, «кружки», геопозиция, скорость голосовых, быстрые реакции. | `jumboCount`, `parseLocation`, `mapTiles`, `pickVideoMime`, `nextRate` |
| `dlp.js` | Та же проверка на утечки, что и на сервере, — до отправки. | `scanSensitive` |
| `format.js` | Даты, время, размеры файлов, склонения, аватары. | `timeHM`, `dayLabel`, `lastSeen`, `fileSize`, `plural`, `initials`, `schedulePresets` |
| `nav.js` | Быстрая навигация, предзагрузка разделов, плавные переходы. | `prefetchRoute`, `useNavClick`, `navigateSmooth` |
| `folders.js` | Папки чатов и «Не беспокоить» на время. | `inFolder`, `setMute`, `readAll` |
| `klipy.js` | Поиск GIF в Klipy. | `klipySearch`, `klipyShare`, `parseGif` |
| `stickers.js` | Встроенные стикеры и недавние. | `loadStickers`, `stickerByName`, `pushRecentSticker` |
| `stories.js` | Истории: данные, просмотр, редактор. | `useStories`, `openStories`, `markViewed`, `reactStory`, `compressImage` |
| `social.js` | Лента, праздники, утренняя сводка. | `useFeedUnread`, `markDigestSeen`, `celebrationTitle` |
| `work.js` | Задачи, CRM, календарь: статусы, стадии, даты, счётчики. | `TASK_STATUS`, `DEAL_STAGES`, `money`, `dueLabel`, `useWorkCounters` |
| `commitments.js` | Договорённости: подпись срока («пт 18:00») и действия. | `dueShort`, `commitmentAction` |
| `accent.js` | Свой цвет мессенджера: 8 акцентов, каждый в паре «светлый/тёмный». | `ACCENTS`, `applyAccent` |
| `search.js` | «Не та раскладка» (ghbdtn → привет), варианты запроса, объединение результатов, ленивая загрузка нечёткого поиска. | `fixLayout`, `queryVariants`, `loadFuzzy`, `plainSearch`, `mergeById` |
| `fuzzy.js` | Нечёткий поиск на fuse.js (отдельный кусок бандла). | `fuzzy` |
| `vitals.js` | Сбор и отправка замеров скорости пачками. | `startVitals`, `reportMetric` |
| `perfmark.js` | Свои замеры «от нажатия до кадра» без зависимостей. | `measureFrom` |
| `useStable.js` | Постоянная ссылка на обработчик для memo-компонентов — лента не перерисовывается целиком. | `useStable` |
| `speech.js` | «Прочитать вслух» — синтез речи браузера. | `canSpeak`, `speak` |
| `overlays.js`, `wallpapers.js` | Открытые стартовые окна; каталог фонов чата. | `useDigestOpen`; `WALLPAPERS`, `findWallpaper` |

### 3.6 `Frontend/public`

| Файл/папка | Что это |
|---|---|
| `sw.js` | Service worker: push-уведомления, ответ из уведомления, офлайн-кэш оболочки. |
| `manifest.webmanifest`, `icons/`, `favicon.svg` | PWA: установка на телефон и компьютер. |
| `theme.js` | Мгновенная установка темы до загрузки React (без «мигания»). |
| `wallpapers/` | SVG-узоры фонов чата. |
| `emoji/anim/` | 125 анимаций эмодзи (Lottie JSON). |

---

## 4. Скорость: топ библиотек и как мы её меряем

### 4.1 Что взяли и зачем (каждая — под конкретную проблему)

| # | Библиотека | Проблема | Результат |
|---|---|---|---|
| 1 | **orjson** (бэкенд) | FastAPI тратил ~20% времени запроса на перевод ответа в JSON (`jsonable_encoder`). | Самые частые ответы сериализуются в ~100 раз быстрее (3 мс → 0,03 мс на 100 сообщений). |
| 2 | **web-vitals** (Google) | Не было данных, где и у кого тормозит. | Реальные замеры с телефонов сотрудников → «Скорость приложения» в Центре безопасности. |
| 3 | **fuse.js** | Поиск требовал точного написания. | Опечатки прощаются, «не та раскладка» исправляется. Код поиска грузится только когда нужен. |
| 4 | **rollup-plugin-visualizer** | Не видно, что раздувает бандл. | `npm run analyze` — карта бандла. С её помощью fuse.js вынесен из главного куска (−12 КБ на старте). |
| 5 | **lottie-web** (`lottie_light`) | Живые эмодзи. | Проигрыватель грузится только при первом показе, без `eval` (строгая CSP). |

### 4.2 Что проверили и сознательно не взяли

| Библиотека | Почему нет |
|---|---|
| `@tanstack/react-virtual` | Для списка чатов браузер делает то же сам: `content-visibility: auto` не рисует строки вне экрана — без библиотеки и без скачков прокрутки. Лента сообщений и так 60 кадров/с. |
| `framer-motion` / `motion` | +35 КБ. Все анимации — CSS (`transform`/`opacity`), они идут на видеокарте. |
| `idb-keyval` (кэш в IndexedDB) | Корпоративная переписка не должна лежать на диске устройства — кэш чатов только в памяти вкладки. |
| `ORJSONResponse` FastAPI | Помечен устаревшим в FastAPI 0.165 и не убирает `jsonable_encoder`; используем свой `fast_json`. |
| `zustand` / `redux` | Состояния хватает на React Context + `useSyncExternalStore`; лишний слой не ускорит. |
| `date-fns` / `dayjs` | `Intl` браузера покрывает форматы дат на русском. |
| `uvloop` | На Vercel (serverless) не даёт выигрыша. |

### 4.3 Оптимизации без библиотек (то, что дало больше всего)

| Что | Было → стало (телефон, CPU ×6 медленнее) |
|---|---|
| Меню сообщения открывается сразу по нажатию (двойное нажатие ловит само меню и ставит реакцию) вместо паузы 230 мс | открытие меню **~420 мс → ~170 мс** (на реальном телефоне ≈ 30 мс) |
| Обработчики пузырей стабильны (`useStable`) — `memo` снова работает | перерисовок пузырей при открытии меню и наборе текста: **все → 0** |
| Меню: одно лёгкое размытие фона, без вложенного `backdrop-filter` и без `filter: drop-shadow` | меньше работы видеокарты на каждом кадре анимации |
| Строки списка чатов в `memo` + `contain` (без `content-visibility`: на телефоне строки дорисовывались прямо во время свайпа) | обновление списка перерисовывает только изменившийся чат, прокрутка без подлагиваний |
| Секции дня в ленте — ключ по дате, а не по id первого сообщения | при догрузке истории React больше **не пересоздаёт весь день**: сообщения не «исчезают и появляются» |
| Внутри ленты нет `backdrop-filter` (плашки дат, «Непрочитанные», подписи у стикеров — плотная заливка) | лента не склеивается в один огромный слой; на телефонах нет пустых «дыр» при быстром свайпе |
| Отправленное сообщение сохраняет ключ отрисовки после ответа сервера (`_key`) | фото и видео не мигают после отправки |
| История догружается за 1,5 экрана до верха, индикатор не сдвигает ленту | нет рывка на высоту спиннера |
| Аватары в ленте берутся из актуального списка участников; смена аватара будит long-poll собеседников | новый аватар виден в старых сообщениях **сразу**, без перезагрузки |

### 4.4 Холодный старт («бэкенд засыпает»)

Бесплатные Vercel и Neon останавливаются после нескольких минут без запросов. Первый запрос после простоя шёл **3,7 с** (тёплый — 0,17 с). Что сделано:

- **Fluid compute** (`Backend/vercel.json` → `"fluid": true`): один экземпляр функции обслуживает много запросов и живёт дольше, холодных стартов меньше.
- **Прогрев** (`.github/workflows/keep-warm.yml`): GitHub Actions раз в 5 минут в рабочее время (и раз в 15 — в остальное) дёргает `/api/health`, который заодно будит базу.
- **Сеанс восстанавливается параллельно с загрузкой JS**: `public/theme.js` начинает `POST /api/auth/refresh` ещё в `<head>`, `lib/api.js` подхватывает этот же запрос.
- **Шрифты со своего домена** — первый экран не ждёт Google Fonts.
- Если сервер всё же просыпается дольше 1,5 с, вместо пустого экрана — «Подключаемся к серверу…».

### 4.5 Среда для оптимизации

- **Центр безопасности → «Скорость приложения»** — 75-й перцентиль по телефонам и компьютерам: открытие меню (MENU), отклик на нажатия (INP), открытие чата (CHAT), загрузка экрана (LCP), «прыжки» вёрстки (CLS), ответ сервера (TTFB), плюс список элементов, где нажатия тормозят чаще всего. Без имён — только тип устройства и раздел; хранится 30 дней.
- **`npm run analyze`** — карта бандла.
- Главный кусок приложения — 154 КБ gzip; поиск (9,6 КБ), замеры (5,8 КБ), эмодзи и анимации грузятся отдельно, по требованию.

## 5. Дизайн «Ember Red»

Слой в конце `index.css` поверх фирменной «Красной печати»: светлая тема — тёплый «фарфор» с алой дымкой, тёмная — графит с тлеющим красным светом по краям. Свои сообщения — «уголёк» с бликом, входящие — графит с кантом, аватары-«самоцветы» с градиентом, светящийся активный раздел, свечение поля ввода в фокусе, лёгкое зерно на фоне чата. Всё — статичные градиенты и тени: рисуются один раз и не нагружают прокрутку.

## 6. Безопасность (кратко, где что)

| Мера | Где |
|---|---|
| Пароли bcrypt, политика паролей, защита от перебора и измерения времени | `security.py`, `routers/auth.py` |
| Access-JWT на короткое время + httpOnly refresh-cookie, список сеансов | `security.py`, `routers/auth.py` |
| 2FA (TOTP + резервные коды) | `totp.py`, `components/layout/TwoFactor.jsx` |
| Шифрование сообщений и файлов в базе (Fernet) | `security.py` |
| Сквозное шифрование секретных чатов на устройстве | `lib/e2e.js` |
| Подписанные ссылки на файлы и медиа | `security.py`, `routers/files.py`, `routers/media.py` |
| CSP и заголовки безопасности | `Frontend/vercel.json`, `main.py` (`security_headers`) |
| Проверка исходящих запросов (без доступа во внутреннюю сеть) | `outbound.py` |
| DLP — предупреждение об отправке карт, паролей, ключей | `dlp.py`, `lib/dlp.js` |
| Журнал аудита | `deps.py` (`audit`), `routers/admin.py` |

---

## 7. Как запустить локально

Бэкенд:

```bash
cd Backend && pip install -r requirements-dev.txt && uvicorn app.main:app --reload
```

Фронтенд (в другом терминале):

```bash
cd Frontend && npm install && npm run dev
```

Тесты и проверки:

```bash
cd Backend && python -m pytest -q
```

```bash
cd Frontend && npm run lint && npm run build
```

Карта бандла:

```bash
cd Frontend && npm run analyze
```
