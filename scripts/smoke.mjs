/**
 * Прогон собранного приложения в настоящем браузере — обвязка.
 *
 * Отвечает на один вопрос: открывается ли приложение и не падает ли оно
 * на обычном пути. Не проверяет вёрстку и не заменяет тесты расчёта.
 *
 * Без Playwright: уже установленный браузер на Chromium и протокол отладки
 * поверх WebSocket, встроенного в Node 22+. Ни одной зависимости, кроме Vite
 * самого проекта.
 *
 * Данные не трогает: браузер запускается с пустым временным профилем.
 *
 * Запуск: `npm run smoke`. Собирает сам, поэтому проверяет ровно тот код,
 * который лежит в `src/` сейчас. Падает с кодом 1, если браузер сообщил
 * об ошибке или проверка не сошлась.
 *
 * Обвязка — скилла `browser-smoke-cdp`; сценарии — этого проекта. Идут
 * частями — несколько браузеров разом (`smoke-parts.mjs`), у каждой части своя
 * пустая база. Состав частей — `PARTS` внизу файла; новый сценарий — функция
 * `…Scenario`, вписанная туда, иначе прогон упадёт. Одна часть:
 * `npm run smoke -- bundles`.
 */

import { spawn } from 'node:child_process'
import { build, preview } from 'vite'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// Имя по умолчанию — из того же места, что у приложения (Р-03): Node 24
// читает TypeScript без сборки, а в title.ts нет ничего, кроме строк.
import { DEFAULT_TITLE } from '../src/ui/title.ts'
// Подставной GitHub и выдуманный срез «Полки» ядра — те же, что в тестах
// чтения (Р-01): ни настоящего репозитория, ни токена, ни среза.
import { fakeGitHub } from '../src/reading/fakeGitHub.ts'
// Список для бота разбирается той же функцией, что у самого бота (Р-28).
import { LIST_FILE, parseBotList } from '../src/bot/list.ts'
import { DEFAULT_LAST_DAY, LAST_DAYS, lastDayHint } from '../src/bot/schedule.ts'
import { copyFileName, OWN_NOT_SET } from '../src/reading/copy.ts'
import { MEMORY_END, MEMORY_START } from '../src/ask/answers.ts'
import { ANSWERS_PATH, askHref, askYear, spanLabel } from '../src/ask/span.ts'
import { config } from '../src/app/config.ts'
import { CHANGES } from '../src/changes.ts'
import { askFileName } from '../src/shared/core/ask.ts'
import { addDays, addMonths, formatDate, monthOf, today, weekStart } from '../src/shared/core/dates.ts'
import { errorsFile, gatherErrors, parseErrors } from '../src/shared/core/errors.ts'
import { blobSha } from '../src/shared/core/github.ts'
import { buildSummary, summaryFile, summaryPeriods } from '../src/shared/core/summary.ts'
import { shelfSummary } from '../src/shared/testing/shelf.ts'
import { CHOICES, findPeriod, oldBookmark, periodFrom, periodHref, periodTitle, screenPeriod } from '../src/view/periods.ts'
import { ASLEEP_TITLE, EMPTY_TITLE, NO_SLICE_ANYWHERE, NO_SLICE_TITLE, NOTHING_LIVE } from '../src/view/division.ts'
import { ERRORS_TITLE } from '../src/view/errors.ts'
import { dayWords, NEAREST_PLANS } from '../src/view/line.ts'
import { HOLE, pastHref } from '../src/view/past.ts'
import { dayWithYear, formatValue } from '../src/view/values.ts'
import { reportPart, runSteps, splitRun } from './smoke-parts.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Адрес собранного приложения. Заполняется, когда поднимется сервер. */
let APP = ''

/** Где искать браузер. Годится любой на Chromium. Свой путь — CHROME_PATH. */
const BROWSERS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// ─── Запуск ────────────────────────────────────────────────────────────────

function findBrowser() {
  const found = BROWSERS.find((path) => path && existsSync(path))
  if (!found) throw new Error('Браузер на Chromium не найден. Укажите путь в переменной CHROME_PATH.')
  return found
}

/**
 * Поднимает просмотр через API Vite, а не `npm run preview`:
 * на Windows Node не запускает `.cmd` без оболочки. Адрес — у самого
 * сервера, вместе с `base` из vite.config.ts.
 */
async function startServer() {
  // Порт — любой свободный: части идут разом, и рядом может идти другой прогон.
  const server = await preview({ root: ROOT, preview: { port: 0 } })
  const url = server.resolvedUrls?.local?.[0]
  if (!url) {
    await server.close()
    throw new Error('Сервер просмотра не назвал адрес')
  }
  APP = url
  return server
}

/** Протокол отладки по HTTP: список вкладок, новая. Порт браузер выбирает сам и пишет в профиль. */
function devtools(path, options) {
  const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
  return fetch(`http://127.0.0.1:${port}/json/${path}`, options).then((r) => r.json())
}

/** Адрес вкладки в протоколе отладки. */
async function pageSocket() {
  for (let i = 0; i < 120; i++) {
    try {
      const tabs = await devtools('list')
      const page = tabs.find((tab) => tab.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {
      // Браузер ещё не открыл порт.
    }
    await sleep(250)
  }
  throw new Error('Браузер не отдал порт отладки')
}

// ─── Разговор с браузером ──────────────────────────────────────────────────

/** Ошибки, о которых сообщил сам браузер. Любая валит прогон. */
const problems = []

/** Проверки сценария. */
const checks = []

function check(what, passed, seen = '') {
  checks.push({ what, passed, seen })
}

/** Вкладка, с которой говорят шаги: `{ socket, waiting }`. Вторую на время ставит `neighbourTab`. */
let current
let seq = 0

/** Связь с вкладкой. Отвечает, когда открылась. */
function connect(url) {
  const socket = new WebSocket(url)
  const waiting = new Map()
  const tab = { socket, waiting }

  socket.onmessage = (event) => {
    const message = JSON.parse(event.data)

    if (message.id !== undefined) {
      waiting.get(message.id)?.(message)
      waiting.delete(message.id)
      return
    }

    if (message.method === 'Fetch.requestPaused') {
      void answerGitHub(message.params, tab)
      return
    }

    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails
      problems.push(details.exception?.description ?? details.text)
    }

    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      problems.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '))
    }
  }

  return new Promise((done, fail) => {
    socket.onopen = () => done(tab)
    socket.onerror = fail
  })
}

/** Команда протокола. Ответ с ошибкой приходит без `result` — вернётся undefined. */
function send(method, params = {}, tab = current) {
  const id = ++seq
  return new Promise((done) => {
    tab.waiting.set(id, (message) => done(message.result))
    tab.socket.send(JSON.stringify({ id, method, params }))
  })
}

/**
 * Выполняет выражение на странице. Исключение здесь — тоже ошибка прогона:
 * не нашлась кнопка — значит экран не тот, каким его считали.
 */
async function run(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (!result) {
    problems.push(`протокол не ответил на выражение: ${expression.slice(0, 60)}`)
    return null
  }
  if (result.exceptionDetails) {
    problems.push(result.exceptionDetails.exception?.description ?? 'ошибка в сценарии')
    return null
  }
  return result.result.value
}

/**
 * Помощники внутри каждого шага.
 *
 * `set` пишет в поле как человек: React слушает не присваивание `value`,
 * а событие с нативного сеттера. `blur` — через focusout: обычный blur
 * не всплывает, и onBlur его не увидит.
 *
 * Кончаются точкой с запятой: шаг, начатый с `[` или `(`, иначе склеился бы
 * с последней строкой в одно выражение.
 */
const HELPERS = `
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  // Выпадающий список: React слушает у него change, а не input.
  const setOption = (el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const blur = (el) => {
    el.blur();
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  };
  const byText = (tag, label) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim() === label);
  // «Сохранить» на «Настройках» не одна: у токена — своя.
  const saveTitle = () =>
    document.querySelector('input[name=title]').closest('form').querySelector('button[type=submit]').click();
  const startsWith = (tag, prefix) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim().startsWith(prefix));
  // Свёрнутый блок по заголовку: у «Экрана периода» и «Семьи» приложения — блоками Fold.
  const fold = (title) =>
    [...document.querySelectorAll('section.block')].find((el) => el.querySelector('.fold__btn')?.textContent === title);
`

/** Шаг сценария: тело выполняется на странице с помощниками выше. */
const act = (body) => run(`(() => {${HELPERS}\n${body}\n})()`)

/** Текст всего экрана. По нему и делаются проверки. Корень — поправить под проект. */
const screen = () => run('document.querySelector("#root")?.innerText ?? ""')

/**
 * Есть ли на экране такой текст — без учёта регистра и неразрывных пробелов.
 * `innerText` отдаёт `text-transform`: заголовки капителью приходят прописными,
 * и проверка «этого больше нет» иначе проходит ложно.
 */
function has(text, needle) {
  const flat = (value) => value.replace(/\u00A0/g, ' ').toLowerCase()
  return flat(text).includes(flat(needle))
}

/** Строка экрана с образцом — для внятного отчёта о непрошедшем. */
function line(text, part) {
  const flat = (value) => value.replace(/\u00A0/g, ' ')
  return flat(text).split('\n').find((each) => each.toLowerCase().includes(part.toLowerCase())) ?? ''
}

/** Переход по хеш-роутингу с ожиданием перерисовки. */
async function go(hash) {
  await run(`location.hash = ${JSON.stringify(hash)}`)
  await sleep(700)
}

/**
 * Ждёт, пока выражение на странице станет истинным. Страница посреди
 * перезагрузки не отвечает или отвечает исключением — это не конец, опрос
 * идёт дальше; исключение, державшееся до самого срока, — ошибка прогона.
 */
async function waitFor(expression, ms = 10_000) {
  let thrown
  for (let spent = 0; spent < ms; spent += 250) {
    const reply = await send('Runtime.evaluate', { expression: `Boolean(${expression})`, awaitPromise: true, returnByValue: true })
    if (reply?.result?.value === true) return true
    thrown = reply?.exceptionDetails
    await sleep(250)
  }
  if (thrown) problems.push(thrown.exception?.description ?? thrown.text)
  return false
}

/** «Линия»: проход чтения кончился, узлы прошлого собраны. */
const LINE_READY = `document.querySelector('.refresh button')?.disabled === false && document.querySelector('.line__past')`

/** «Линия» дочитывает прежние недели семьи (Р-56). */
const LINE_HISTORY = `document.querySelector('.line__pasts [role=status]')`

/** Открытая «Линия» прочитала срезы и всё, что собиралась дочитать. */
async function lineSettled() {
  await waitFor(LINE_READY)
  await sleep(500)
  await waitFor(`!${LINE_HISTORY}`)
  await sleep(300)
}

/** «Экран периода» одного из четырёх нынешних отрезков — по его адресу. */
async function openPeriod(id) {
  await go(oldBookmark(id, DAY))
  await waitFor(`document.querySelector('.period-view section.block')`)
}

/** Узел «Линии» по имени для чтения с экрана. */
const nodeLink = (title) => `document.querySelector(${JSON.stringify(`a.line__link[aria-label="${title}"]`)})`

/** Сеть вкл/выкл — для проверки работы из кеша service worker. */
async function offline(on) {
  await send('Network.enable')
  await send('Network.emulateNetworkConditions', {
    offline: on,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
}

// ─── Подставной GitHub ─────────────────────────────────────────────────────

/** Выдуманный токен: настоящий в прогон не попадает никогда (Р-01). */
const TOKEN = 'fake-family-token'

/** Выдуманные репозитории данных: срез есть, среза нет, опечатка — нет вовсе; второй срез — для связок. */
const SHELF = 'someone/shelf-data'
const BED = 'someone/bed-data'
const TYPO = 'someone/typo-data'
const POND = 'someone/pond-data'
const WALLET = 'someone/wallet-data'
const OWN = 'someone/own-data'

const DAY = today()

/**
 * Выдуманные списки названий «Полки» (Я-43, Р-31): порядок хозяина — не
 * алфавитный; второй список пустой — подпись и основание.
 */
const LISTS = [
  { key: 'shelf.reading', label: 'Читаю', names: ['Яблоко', 'Борода'], link: '/reading', basis: 'две книги со статусом «читаю»' },
  { key: 'shelf.next', label: 'Что почитать', names: [], link: '/next', basis: 'в «прочитать» пусто' },
]

/** Выдуманные планы «Полки» (Р-55), ближние первыми: ссылка на запись, без ссылки, длинное название, два дальних. */
const PLANS = [
  [1, 'Вернуть книги', '/books/1'],
  [10, 'Книжная ярмарка', ''],
  [20, 'Встреча книжного клуба у дальнего стола', '/club'],
  [60, 'Открытие читального зала', '/hall'],
  [90, 'Обмен книгами', '/swap'],
].map(([days, name, link]) => ({ key: name, name, when: addDays(DAY, days), link }))

/** Срез «Полки» на сегодня: по сеансу в каждом из четырёх отрезков, списки названий и планы. */
const SLICE = (() => {
  const at = `${DAY}T08:00:00.000Z`
  const sessions = [
    { id: 's1', updatedAt: at, date: DAY, bookId: 'b', minutes: 25 },
    { id: 's2', updatedAt: at, date: addDays(DAY, -7), bookId: 'b', minutes: 70 },
    { id: 's3', updatedAt: at, date: `${addMonths(monthOf(DAY), -1)}-03`, bookId: 'b', minutes: 130 },
  ]
  const books = [{ id: 'b', updatedAt: at, title: 'Книга', addedOn: null }]
  return buildSummary({ ...shelfSummary({ sessions, books }, DAY), lists: LISTS, ahead: PLANS }, { sessions, books }, DAY)
})()

const FILE = summaryFile(SLICE)

/**
 * Выдуманный «Пруд» — второй срез для связок (Р-17…Р-20): «Выходы к пруду»
 * у всех отрезков, «Улов» — только у месяцев. Без улова — строка пропала
 * из среза целиком, как у переименованной группы. Минуты у пруда — в форме
 * ключей «Делу Время», для полос (Р-35): итоги из двух частей ключа между
 * строками групп; утро вдвое длиннее вечера, ночь — ноль.
 */
function pondFile(withFish) {
  const periods = summaryPeriods(DAY).map((period, index) => {
    const visits = { key: 'pond.visits', label: 'Выходы к пруду', value: { n: period.grain === 'week' ? 2 : 6, unit: 'count' }, basis: 'по записям прогулок' }
    const fish = { key: 'pond.fish', label: 'Улов', value: { n: 3, unit: 'count' }, basis: 'по записям улова' }
    const time = POND_TIME.map(([key, label, n]) => ({ key, label, value: { n, unit: 'minutes' }, basis: 'по записям прогулок' }))
    const money = POND_MONEY.map(([key, label, amount, currency]) => ({ key, label, value: { money: amount, currency }, basis: 'по чекам' }))
    const metrics = period.grain === 'month' && withFish ? [visits, fish, ...time, ...money] : [visits, ...time, ...money]
    return { ...period, through: index % 2 === 1 ? DAY : null, metrics }
  })
  const file = summaryFile(buildSummary({ periods, attention: [] }, {}, DAY))
  return { [file.path]: file.content, 'meta.json': '{"app":"pond","schemaVersion":1}\n' }
}

/** Выдуманные минуты «Пруда» (Р-01, Р-35): ключ, подпись, минуты. */
const POND_TIME = [
  ['pond.total', 'Всего у пруда', 180],
  ['pond.group.morning', 'Утром у пруда', 120],
  ['pond.ungrouped', 'Без группы у пруда', 60],
  ['pond.group.evening', 'Вечером у пруда', 60],
  ['pond.group.night', 'Ночью у пруда', 0],
]

/**
 * Выдуманные траты «Пруда» (Р-01, Р-38): ключ, подпись, сумма в копейках,
 * валюта. Траты по видам одной валюты — серия, пропуск вдвое дороже наживки;
 * лодка в рублях и вёсла в евро под одним началом — не серия.
 */
const POND_MONEY = [
  ['pond.spend.bait', 'Наживка', 30_000, 'RUB'],
  ['pond.spend.ticket', 'Пропуск к пруду', 60_000, 'RUB'],
  ['pond.rent.boat', 'Лодка напрокат', 50_000, 'RUB'],
  ['pond.rent.oars', 'Вёсла напрокат', 500, 'EUR'],
]

/**
 * Для деления приложений (Р-45), выдуманные: «Роща» не открыта `GROVE_DAYS`
 * дней — ни одного из четырёх отрезков в её срезе нет; у «Ручья» на неделях
 * записи есть, рядом два нуля и одно «не известно», а на месяцах — один ноль.
 */
const GROVE = 'someone/grove-data'
const BROOK = 'someone/brook-data'
const GROVE_DAYS = 100
const GROVE_DAY = addDays(DAY, -GROVE_DAYS)

function dividedFiles(app, day, metricsOf) {
  const periods = summaryPeriods(day).map((period) => ({ ...period, through: period.to >= day ? day : null, metrics: metricsOf(period) }))
  const file = summaryFile(buildSummary({ periods, attention: [] }, {}, day))
  return { files: { [file.path]: file.content, 'meta.json': `{"app":"${app}","schemaVersion":1}\n` } }
}

const row = (key, label, value) => ({ key, label, value, basis: 'по выдуманным записям' })
const count = (n) => ({ n, unit: 'count' })
const BROOK_ROWS = {
  week: [
    row('brook.frogs', 'Лягушки', count(0)),
    row('brook.boats', 'Кораблики', count(4)),
    row('brook.fish', 'Мальки', count(0)),
    row('brook.depth', 'Глубина', { unknown: 'no-data', text: 'не мерили' }),
  ],
  month: [row('brook.boats', 'Кораблики', count(0))],
}

/** Репозиторий «Пруда» — файлы меняются по ходу прогона. */
const pond = { files: pondFile(true) }

/**
 * Записи для «Спросить ИИ» (Р-41) — выдуманные, в год «Моего года»: сеансы
 * «Полки» ссылаются на книгу её `id`, операция «Кошелька» — с деньгами.
 */
const ASK_YEAR = askYear(DAY)
const BOOK_ID = 'book-apple-01'
const recordsFile = (...records) => JSON.stringify(records.map((each) => ({ updatedAt: `${DAY}T08:00:00.000Z`, ...each })))
const SHELF_RECORDS = {
  'books/undated.json': recordsFile({ id: BOOK_ID, title: 'Яблоко', addedOn: null }),
  [`sessions/${ASK_YEAR}-03.json`]: recordsFile({ id: 'r1', date: `${ASK_YEAR}-03-05`, bookId: BOOK_ID, minutes: 25 }),
  [`sessions/${ASK_YEAR}-05.json`]: recordsFile(
    { id: 'r2', date: `${ASK_YEAR}-05-07`, bookId: BOOK_ID, minutes: 40 },
    { id: 'r3', date: `${ASK_YEAR}-05-08`, bookId: BOOK_ID, minutes: 15 },
  ),
}
const WALLET_FILES = {
  'meta.json': '{"app":"zloty","schemaVersion":1}\n',
  [`operations/${ASK_YEAR}-04.json`]: recordsFile({ id: 'o1', date: `${ASK_YEAR}-04-02`, amount: 12300, note: 'выдуманная трата' }),
}

/** «Полка» — записи появляются в ней только к шагу «Спросить ИИ»: «Копия всей семьи» считает файлы. */
const shelf = { files: { [FILE.path]: FILE.content, 'meta.json': '{"app":"polka","schemaVersion":1}\n' } }

/** Репозитории прогона: список живой — опечатка на время становится настоящим именем. */
const repos = {
  [SHELF]: shelf,
  [BED]: { files: { 'meta.json': '{"app":"bed","schemaVersion":1}\n' } },
  [POND]: pond,
  [WALLET]: { files: WALLET_FILES },
  // Репозиторий данных самого «Учёта» (Р-62): внутри — чужой итог целиком.
  [OWN]: {
    files: {
      'meta.json': `{"app":"${config.dbName}","schemaVersion":3}\n`,
      [`answers/${ASK_YEAR}-05.json`]: recordsFile({ id: 'own1', day: `${ASK_YEAR}-05-05`, text: 'чужой итог' }),
    },
  },
  [GROVE]: dividedFiles('grove', GROVE_DAY, () => [row('grove.walks', 'Прогулки по роще', count(3))]),
  [BROOK]: dividedFiles('brook', DAY, (period) => BROOK_ROWS[period.grain]),
}
const github = fakeGitHub(repos)

/** Нет связи с GitHub — запросы обрываются, как без сети. */
let githubDown = false

/** Связь рвётся только на истории: срезы читаются, прежние недели — нет. */
let historyDown = false

/** Ответы истории (Р-52) ждут этого обещания — чтобы застать «Дочитываю…». */
let historyHeld = Promise.resolve()

/** Два запроса истории: список версий файла и файл на коммите. */
const isHistory = (path) => /\/(commits\?|contents\/)/.test(path)

const CORS = [
  { name: 'Access-Control-Allow-Origin', value: '*' },
  { name: 'Access-Control-Allow-Headers', value: 'Authorization, Accept, X-GitHub-Api-Version, Content-Type' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, OPTIONS' },
]

/** Ответ на перехваченный запрос к api.github.com — подставным GitHub, той вкладке, что спросила. */
async function answerGitHub({ requestId, request }, tab) {
  if (githubDown || (historyDown && isHistory(request.url))) {
    await send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }, tab)
    return
  }
  if (request.method === 'OPTIONS') {
    await send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: CORS }, tab)
    return
  }
  if (isHistory(request.url)) await historyHeld
  const response = await github.fetch(request.url, { headers: request.headers })
  const body = Buffer.from(await response.text()).toString('base64')
  await send('Fetch.fulfillRequest', {
    requestId,
    responseCode: response.status,
    responseHeaders: [...CORS, ...[...response.headers].map(([name, value]) => ({ name, value }))],
    body,
  }, tab)
}

/** Перехват запросов к GitHub — у каждой вкладки свой. */
const catchGitHub = () => send('Fetch.enable', { patterns: [{ urlPattern: 'https://api.github.com/*' }] })

/**
 * Соседнее окно — вторая вкладка того же браузера, та же база. Отдаёт `there`:
 * шаги внутри него идут в той вкладке, остальные — в этой, — и `close`.
 */
async function neighbourTab(hash, ready) {
  const { id, webSocketDebuggerUrl } = await devtools('new?about:blank', { method: 'PUT' })
  const second = await connect(webSocketDebuggerUrl)
  const there = async (steps) => {
    const here = current
    current = second
    try {
      return await steps()
    } finally {
      current = here
    }
  }
  await there(async () => {
    await preparePage()
    await catchGitHub()
    await send('Page.navigate', { url: `${APP}${hash}` })
    if (!(await waitFor(ready, 30_000))) throw new Error('соседнее окно не открылось')
  })
  const close = async () => {
    second.socket.close()
    // Ответ — словами, а не JSON.
    await devtools(`close/${id}`).catch(() => {})
  }
  return { there, close }
}

/** Добавить приложение в «Семье» формой. */
async function addApp(name, repo, site) {
  await act(`byText('button', 'Добавить приложение').click();`)
  await sleep(300)
  await act(`
    set(document.querySelector('input[name=name]'), ${JSON.stringify(name)});
    set(document.querySelector('input[name=dataRepo]'), ${JSON.stringify(repo)});
    set(document.querySelector('input[name=site]'), ${JSON.stringify(site)});
  `)
  await sleep(100)
  await act(`byText('button', 'Сохранить').click();`)
  await sleep(500)
}

/** Что «Экран периода» должен показать строкой «Чтение» на отрезке — теми же функциями показа. */
function expectedReading(choice) {
  const view = findPeriod(SLICE, screenPeriod(choice, DAY))
  if (!view.found) return view.text
  const metrics = view.period.metrics
  if ('unknown' in metrics) return formatValue(metrics).text
  return formatValue(metrics[0].value).text
}

/**
 * «Настройки» → «Телеграм-бот» (Р-28): список скачивается файлом, в нём
 * приложения, название и адрес «Линии» — ни токена, ни срезов, ни связок.
 * Разбирается той же функцией, что у бота. По какой день собирать неделю
 * (Р-44): выбрана суббота — подсказка про воскресенье, в файле суббота.
 * Напоминание скачать заново стоит, пока нужный список отличается
 * от скачанного здесь (Р-49).
 */
const STALE_LIST = 'Скачай список заново'

async function pickDay(day) {
  await act(`setOption(document.querySelector('select[name=lastDay]'), ${JSON.stringify(day)});`)
  await sleep(300)
}

async function botListScenario() {
  await go('/settings')
  await act(`byText('button', 'Телеграм-бот').click();`)
  await sleep(300)
  const before = await screen()
  check('«Телеграм-бот»: по умолчанию — неделя целиком', has(before, lastDayHint(DEFAULT_LAST_DAY, DAY)), line(before, 'Придёт в'))
  check(
    '«Телеграм-бот»: дни — четверг, пятница, суббота, воскресенье',
    (await run(`[...document.querySelectorAll('select[name=lastDay] option')].map((el) => el.textContent).join(',')`)) ===
      LAST_DAYS.map((item) => item.label).join(','),
  )
  check('«Телеграм-бот»: не скачивал и день не менял — напоминания нет', !has(before, STALE_LIST) && has(before, 'список — файлом'))
  await pickDay('saturday')
  const picked = await screen()
  check(
    '«Телеграм-бот»: суббота — подсказка с воскресеньем и датами, сказано скачать заново',
    has(picked, 'Придёт в воскресенье утром') && has(picked, lastDayHint('saturday', DAY)) && has(picked, STALE_LIST),
    line(picked, 'Придёт в'),
  )
  // Ушёл с экрана и вернулся — выбор и напоминание на месте: помнит устройство (Р-49).
  await go('/')
  await go('/settings')
  check('«Телеграм-бот»: выбор помнит устройство', (await run(`document.querySelector('select[name=lastDay]')?.value`)) === 'saturday')
  check('«Телеграм-бот»: ушёл и вернулся — напоминание на месте', has(await screen(), STALE_LIST))
  await send('Page.reload')
  await sleep(2000)
  check('«Телеграм-бот»: и после перезапуска', has(await screen(), STALE_LIST))
  await act(`byText('button', 'Телеграм-бот').click();`)
  await sleep(300)
  const shut = await screen()
  check('«Телеграм-бот»: свёрнут — «список устарел»', /Телеграм-бот\s*·\s*список устарел/i.test(shut) && !has(shut, STALE_LIST), line(shut, 'Телеграм-бот'))
  await act(`byText('button', 'Телеграм-бот').click();`)
  await sleep(300)
  await pickDay(DEFAULT_LAST_DAY)
  check('«Телеграм-бот»: не скачивал и вернул прежний день — напоминания нет', !has(await screen(), STALE_LIST))
  await pickDay('saturday')
  check('«Телеграм-бот»: снова суббота — напоминание вернулось', has(await screen(), STALE_LIST))
  await act(`byText('button', 'Скачать список для бота').click();`)
  await sleep(1000)
  const given = await screen()
  check('«Телеграм-бот»: список сохранён', has(given, 'положи его в репозиторий бота'))
  check('«Телеграм-бот»: скачал — напоминание исчезло', !has(given, STALE_LIST) && has(given, 'список — файлом'))
  await go('/')
  await go('/settings')
  check('«Телеграм-бот»: и не появилось, когда вернулся', has(await screen(), 'Скачать список для бота') && !has(await screen(), STALE_LIST))
  await pickDay('friday')
  check('«Телеграм-бот»: день не тот, что в скачанном, — напоминание', has(await screen(), STALE_LIST))
  await pickDay('saturday')
  check('«Телеграм-бот»: вернул день скачанного — исчезло', !has(await screen(), STALE_LIST))
  // Своё название — тоже в списке: сменил — устарел, «Как было» — нет. Раздел «Название» раскрыт шагом раньше.
  await act(`set(document.querySelector('input[name=title]'), 'Моя неделя'); saveTitle();`)
  await sleep(500)
  check('«Телеграм-бот»: другое название — напоминание', has(await screen(), STALE_LIST))
  await act(`byText('button', 'Как было').click();`)
  await sleep(200)
  await act(`saveTitle();`)
  await sleep(500)
  check('«Телеграм-бот»: прежнее название — исчезло', !has(await screen(), STALE_LIST))
  const file = join(profile, LIST_FILE)
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const parsed = text ? parseBotList(text) : { ok: false, problem: 'файла нет' }
  check('«Телеграм-бот»: bot.json скачан и читается ботом', parsed.ok, parsed.ok ? '' : parsed.problem)
  if (parsed.ok) {
    check(
      '«Телеграм-бот»: в списке — приложения в порядке человека, название, адрес «Линии»',
      // «Пруд» к этому шагу убран сценарием связок: убранного в списке нет.
      parsed.list.apps.map((app) => app.name).join(',') === 'Полка,Грядка,Опечатка в имени' &&
        parsed.list.title === DEFAULT_TITLE &&
        parsed.list.summaryUrl === APP,
      `${parsed.list.apps.map((app) => app.name).join(',')} · ${parsed.list.summaryUrl}`,
    )
    check('«Телеграм-бот»: в списке — выбранная суббота', parsed.list.lastDay === 'saturday', parsed.list.lastDay)
  }
  check('«Телеграм-бот»: ни токена, ни срезов, ни связок в файле', text !== '' && !text.includes(TOKEN) && !text.includes('"periods"') && !text.includes('"rows"'))
  await act(`byText('button', 'Телеграм-бот').click();`)
  await sleep(200)
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
}

/**
 * «Настройки» → «Копия всей семьи» (Р-36): все файлы репозиториев данных
 * одним файлом; нечитаемое приложение — с причиной, копию не валит; не
 * прочитался ни один — файла нет. Свой репозиторий (Р-37) в прогоне не
 * вписан — в файле последним, с причиной.
 */
async function familyCopyScenario() {
  const name = copyFileName(DAY)
  const file = join(profile, name)
  const press = `byText('button', 'Скачать копию').click();`
  await go('/settings')
  await act(`byText('button', 'Копия всей семьи').click();`)
  await sleep(300)
  await act(press)
  await sleep(1500)
  const shown = await screen()
  check('«Копия всей семьи»: файл сохранён', has(shown, 'Файл сохранён') && existsSync(file), name)
  check(
    '«Копия всей семьи»: у каждого — сколько файлов или почему не прочитано',
    has(shown, 'Полка — в копии: 2 файла') && has(shown, 'Грядка — в копии: 1 файл') && has(shown, 'Опечатка в имени — не прочитано: токен не видит репозиторий'),
    line(shown, 'не прочитано'),
  )
  check(
    '«Копия всей семьи»: свой репозиторий не вписан — с причиной (Р-37)',
    has(shown, `${DEFAULT_TITLE} — не прочитано: ${OWN_NOT_SET}`),
    line(shown, DEFAULT_TITLE),
  )
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const copy = text ? JSON.parse(text) : null
  check(
    '«Копия всей семьи»: в файле — имя, репозиторий, коммит и файлы путями и текстом; у опечатки — причина',
    copy?.format === 1 &&
      copy.takenOn === DAY &&
      copy.apps.map((app) => app.name).join(',') === `Полка,Грядка,Опечатка в имени,${DEFAULT_TITLE}` &&
      copy.apps[0].dataRepo === SHELF &&
      typeof copy.apps[0].commit === 'string' &&
      copy.apps[0].files.some((entry) => entry.path === FILE.path && entry.text === FILE.content) &&
      copy.apps[2].failed?.includes(TYPO) &&
      copy.apps[3].dataRepo === '' &&
      copy.apps[3].failed === OWN_NOT_SET,
    copy ? copy.apps.map((app) => `${app.name}:${app.files?.length ?? app.failed}`).join(' | ') : 'файла нет',
  )
  check('«Копия всей семьи»: токена в файле нет', text !== '' && !text.includes(TOKEN))

  // Ни один не прочитался — файла нет, у каждого причина.
  rmSync(file, { force: true })
  githubDown = true
  await act(press)
  await sleep(1500)
  githubDown = false
  const down = await screen()
  check(
    '«Копия всей семьи»: без связи — файла нет, у каждого «нет связи»',
    !existsSync(file) && has(down, 'файл не сохранён') && has(down, 'Полка — не прочитано: нет связи'),
    line(down, 'не сохранён'),
  )
  await act(`byText('button', 'Копия всей семьи').click();`)
  await sleep(200)
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
}

/**
 * «Спросить ИИ» (Р-41): с «Линии» на «Мой ГГГГ», записи «Полки» в тексте
 * с названием книги вместо `id`; деньги сняты и не качаются, пока не включены;
 * выбор помнится; без связи — причина, а не вечное «Читаю».
 */
async function askAiScenario() {
  const year = spanLabel('year', DAY)
  const give = `[...document.querySelectorAll('.ask .btn')].find((el) => ['Поделиться файлом', 'Сохранить файл'].includes(el.textContent))`
  const ready = `${give} && !${give}.disabled`
  const inside = () => act(`return fold('Что войдёт')?.innerText ?? '';`)
  const text = () => run(`document.querySelector('.ask pre.prompt')?.textContent ?? ''`)
  const chip = async (name) => {
    await act(`byText('button.chip', ${JSON.stringify(name)}).click();`)
    await sleep(300)
    await waitFor(`!document.querySelector('.ask').innerText.includes('Читаю:')`)
  }
  const blobs = (repo) => github.paths.filter((path) => path.startsWith(`${repo}/git/blobs/`))

  shelf.files = { ...shelf.files, ...SHELF_RECORDS }
  await go('/family')
  await addApp('Кошелёк', WALLET, 'https://example.org/wallet/')
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
  check('«Линия»: «Спросить ИИ» при первом показе свёрнут', (await act(`return byText('button', 'Спросить ИИ').getAttribute('aria-expanded');`)) === 'false')
  await act(`byText('button', 'Спросить ИИ').click();`)
  await sleep(300)
  check('«Линия»: «Спросить ИИ» — «Мой ГГГГ» и «За 90 дней»',has(await act(`return fold('Спросить ИИ')?.innerText ?? '';`), `За ${spanLabel('quarter', DAY)}`))
  await act(`byText('a', ${JSON.stringify(year)}).click();`)
  await sleep(500)
  check('«Мой ГГГГ» — на экран «Спросить ИИ»', (await run('location.hash')) === `#${askHref('year')}`, String(await run('location.hash')))

  // Экран по ссылке: срезы ещё не читались, чьи записи — видно только из `meta.json`.
  github.paths.length = 0
  await send('Page.reload')
  await sleep(1500)
  check('«Спросить ИИ»: собралось само, кнопка активна', await waitFor(ready), line(await screen(), 'Читаю'))
  const lines = await inside()
  check('«Что войдёт»: у «Полки» — записи по месяцам', has(lines, 'Полка — 3 записи: мар 1 · апр 0 · май 2'), line(lines, 'Полка'))
  check('«Что войдёт»: пустое приложение и причина у непрочитанного', has(lines, 'Грядка — за этот период записей нет') && has(lines, 'Опечатка в имени — не прочитано: токен не видит репозиторий'), line(lines, 'не прочитано'))
  check('«Спросить ИИ»: приложение с деньгами снято и сказано почему', has(await screen(), '«Кошелёк» снято: внутри деньги') && !has(lines, 'Кошелёк'))
  check('«Спросить ИИ»: у снятого скачан только meta.json', blobs(WALLET).length === 1, `файлов: ${blobs(WALLET).length}`)
  check('«Спросить ИИ»: выбран «Итог года»', (await act(`return byText('button.chip', 'Итог года')?.getAttribute('aria-checked');`)) === 'true')

  // Первая группа кнопок — период: у ядра появилось «Всё время» (Я-60), сюда оно не приходит.
  const spans = await run(`[...document.querySelector('.ask [role=radiogroup]').querySelectorAll('.chip')].map((el) => el.textContent).join('|')`)
  check('«Спросить ИИ»: периоды — год, 90 и 30 дней', spans === `Мой ${askYear(DAY)}|90 дней|30 дней`, String(spans))

  await act(`byText('button', 'Показать текст').click();`)
  await sleep(300)
  const year1 = await text()
  check('текст: название книги вместо id', year1.includes('Яблоко') && !year1.includes(BOOK_ID), year1.length ? `знаков: ${year1.length}` : 'текста нет')
  check('текст: ни токена, ни имён репозиториев, ни среза', year1 !== '' && ![TOKEN, SHELF, TYPO, '"periods"'].some((secret) => year1.includes(secret)))

  if ((await run(`${give}.textContent`)) === 'Сохранить файл') {
    await run(`${give}.click()`)
    await sleep(1000)
    const file = join(profile, askFileName(config.dbName, DAY))
    check('«Сохранить файл»: файл — тот же текст, что на экране', existsSync(file) && readFileSync(file, 'utf8') === year1, askFileName(config.dbName, DAY))
  }

  await chip(spanLabel('quarter', DAY))
  await chip(year)
  check('смена периода: скачанный файл второй раз не качается', new Set(blobs(SHELF)).size === blobs(SHELF).length, `запросов: ${blobs(SHELF).length}`)
  check('смена периода туда и обратно — тот же текст', (await text()) === year1)

  await chip('Кошелёк')
  const rich = await text()
  check('включил деньги — они в тексте, с подсказкой о единицах', rich.includes('выдуманная трата') && rich.includes('Единицы: суммы — целые'))
  await chip('Полка')
  const poor = await text()
  check('снял «Полку» — её записей в тексте нет', poor.includes('выдуманная трата') && !poor.includes('Яблоко') && poor.includes('Полка — снято'))

  // Выбор помнит устройство; без связи — причина у каждого.
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
  githubDown = true
  await go(askHref('year'))
  await waitFor(`document.querySelector('.ask')?.innerText.includes('нет связи')`)
  await sleep(500)
  const down = await screen()
  check('без связи: причина, а не вечное «Читаю»; кнопка неактивна', has(down, 'Кошелёк — не прочитано: нет связи') && !has(down, 'Читаю') && (await run(`${give}.disabled`)) === true, line(down, 'не прочитано'))
  check('выбор приложений помнится: «Полка» снята', !has(await inside(), 'Полка'))
  githubDown = false
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
}

/**
 * После долгого перерыва (Я-59): непрочитанных обновлений много — одна строка
 * со счётом, и «Линия» видна под ней сразу. «Показать» раскрывает список,
 * «Понятно» убирает блок насовсем.
 */
async function manyUpdatesScenario() {
  const COUNT = `Обновлений: ${CHANGES.length}`
  const LATEST = CHANGES.at(-1).lines[0]
  const reload = async () => {
    await send('Page.reload')
    await sleep(1500)
    await waitFor(LINE_READY)
  }
  await run(`new Promise((resolve, reject) => {
    const open = indexedDB.open(${JSON.stringify(config.dbName)})
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const base = open.result
      const tx = base.transaction('settings', 'readwrite')
      tx.objectStore('settings').put({ key: 'seenChanges', value: 0 })
      tx.oncomplete = () => { base.close(); resolve(true) }
      tx.onerror = () => reject(tx.error)
    }
  })`)
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await reload()

  const many = await screen()
  check('после перерыва — «Обновлений: N» строкой, без списка', has(many, COUNT) && !has(many, LATEST), line(many, 'Обновлений'))
  check('после перерыва — «Линия» на том же экране',has(many, 'Зовут') && has(many, 'Эта неделя') && has(many, 'Чтение'))
  const place = await act(`
    const news = document.querySelector('section[aria-label="Что нового"]').getBoundingClientRect();
    const calls = fold('Зовут').getBoundingClientRect();
    return { news: Math.round(news.bottom), calls: Math.round(calls.top), window: innerHeight };
  `)
  check(
    '320 px: «Зовут» — под строкой обновлений и в первом же окне, без прокрутки',
    place !== null && place.news <= place.calls && place.calls < place.window,
    JSON.stringify(place),
  )
  const sideways = `document.documentElement.scrollWidth - document.documentElement.clientWidth`
  const over = await run(sideways)
  check('320 px: строка обновлений — прокрутки вбок нет', over === 0, `лишних px: ${over}`)

  await act(`byText('button', 'Показать').click();`)
  await sleep(300)
  const shown = await screen()
  check('«Показать» раскрывает список', has(shown, LATEST) && has(shown, CHANGES[0].lines[0]) && !has(shown, COUNT))
  const overShown = await run(sideways)
  check('320 px: раскрытый список — прокрутки вбок нет', overShown === 0, `лишних px: ${overShown}`)

  await act(`byText('button', 'Понятно').click();`)
  await sleep(500)
  const gone = (text) => !has(text, 'Обновлений:') && !has(text, LATEST) && has(text, 'Зовут')
  check('«Понятно» убирает блок', gone(await screen()))
  await reload()
  check('«Понятно» — и после перезагрузки', gone(await screen()))
  await send('Emulation.clearDeviceMetricsOverride')
}

// ─── Сценарий ──────────────────────────────────────────────────────────────

/** Вкладка до первой загрузки: протокол и скачивание. С этого начинается каждая часть. */
async function preparePage() {
  await send('Runtime.enable')
  await send('Page.enable')

  // Скачанное — во временный профиль, который удаляется после прогона.
  // Без этого headless Chrome кладёт файлы в «Загрузки» человека.
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: profile })
}

/**
 * Обычный путь человека. Ровно то, что делают каждый день; экраны, куда
 * никто не ходит, сюда добавлять незачем.
 */
async function scenario() {
  await preparePage()

  await send('Page.navigate', { url: APP })
  await sleep(2000)

  // ── «Линия»: шапка с названием, вкладки, заглушка вместо пустой ленты.
  const start = await screen()
  check('«Линия» открылась с названием по умолчанию', has(start, DEFAULT_TITLE), start.replace(/\s+/g, ' ').slice(0, 80))
  const tabs = await run(`[...document.querySelectorAll('nav.tabs a')].map((el) => el.textContent + el.getAttribute('href')).join('|')`)
  check('вкладки «Линия» и «Семья», «Сводки» нет', tabs === 'Линия#/|Семья#/family' && !has(start, 'Сводка'), String(tabs))
  check('приложений нет — заглушка, ни «Сейчас», ни «Прошлое»', has(start, 'Приложений пока нет') && !has(start, 'Сейчас ·') && !has(start, 'Прошлое'))
  check('свежей установке «Что нового» не показано', !has(start, 'Что нового'))
  check('без токена — «не настроено» со ссылкой в «Синхронизацию»', has(start, 'нет токена') && has(start, '«Синхронизация»') && !has(start, 'токена чтения'), line(start, 'токен'))
  check('заголовок вкладки — название', (await run('document.title')) === DEFAULT_TITLE)

  // ── «Семья» — вкладкой, по адресу.
  await act(`document.querySelector('nav.tabs a[href="#/family"]').click();`)
  await sleep(700)
  const family = await screen()
  check('«Семья» открылась вкладкой, приложений нет', has(family, 'Приложений пока нет'), line(family, 'приложени'))

  // ── Незнакомый адрес — на «Линию». Закладка на отрезок «Сводки» — на его экран, заменой (Р-55).
  await go('/nowhere')
  check('незнакомый адрес ведёт на «Линию»', (await run('location.hash')) === '#/')
  for (const { id, label } of CHOICES) {
    const steps = await run('history.length')
    await go(`/?period=${id}`)
    const at = await run('location.hash')
    check(`старая закладка «${label}» — на экран этого отрезка, заменой`, at === `#${oldBookmark(id, DAY)}` && (await run('history.length')) === steps + 1, String(at))
  }
  await go('/?period=nextYear')
  check('закладка с незнакомым отрезком — просто «Линия»', (await run(`Boolean(document.querySelector('.line-view'))`)) === true)
  await go('/')

  // ── «Справка» знаком «?» в шапке; разделы свёрнуты; «Назад» — откуда пришёл.
  await act(`document.querySelector('a.gear[href="#/help"]').click();`)
  await sleep(700)
  const help = await screen()
  check('«Справка» открылась знаком «?»', (await run('location.hash')) === '#/help' && has(help, 'Справка'))
  check('«Справка»: разделы свёрнуты', has(help, 'Если что-то не так') && has(help, 'Данные и синхронизация') && !has(help, 'своих записей о жизни не ведёт'))
  await act(`byText('button', 'Данные и синхронизация').click();`)
  await sleep(300)
  check('«Справка»: раздел открывается тапом', has(await screen(), 'своих записей о жизни не ведёт'))
  await act(`byText('button', 'Данные и синхронизация').click();`)
  await sleep(300)
  check('«Справка»: и закрывается', !has(await screen(), 'своих записей о жизни не ведёт'))
  await send('Page.reload')
  await sleep(2000)
  check('«Справка» после перезагрузки', (await run('location.hash')) === '#/help' && has(await screen(), 'Если что-то не так'))
  await run('history.back()')
  await sleep(700)
  check('«Назад» из «Справки» — на «Линию»', (await run('location.hash')) === '#/')
  await act(`document.querySelector('nav.tabs a[href="#/family"]').click();`)
  await sleep(700)
  check('«?» есть и в шапке «Семьи»', (await run(`Boolean(document.querySelector('a.gear[href="#/help"]'))`)) === true)
  await go('/')

  // ── «Настройки» шестерёнкой; своё название (Р-03).
  await act(`document.querySelector('a.gear[href="#/settings"]').click();`)
  await sleep(700)
  await act(`byText('button', 'Название').click();`)
  await sleep(300)
  await act(`
    set(document.querySelector('input[name=title]'), 'Моя неделя');
    saveTitle();
  `)
  await sleep(500)
  check('своё название — в заголовке вкладки', (await run('document.title')) === 'Моя неделя')
  await go('/')
  const renamed = await screen()
  check('своё название — в шапке «Линии»', has(renamed, 'Моя неделя'), renamed.split('\n')[0])

  // Своё название переживает перезапуск: лежит в settings устройства.
  await send('Page.reload')
  await sleep(2000)
  check('своё название после перезапуска', has(await screen(), 'Моя неделя'))

  await go('/settings')
  await act(`
    byText('button', 'Как было').click();
  `)
  await sleep(200)
  await act(`saveTitle();`)
  await sleep(500)
  check('«Как было» возвращает имя по умолчанию', (await run('document.title')) === DEFAULT_TITLE)

  // ── Копия данных файлом.
  await act(`byText('button', 'Копия данных').click();`)
  await sleep(300)
  const copy = await screen()
  check('пустой базе копировать нечего — без тревоги', has(copy, 'копировать нечего'), line(copy, 'копировать'))
  await act(`byText('button', 'Сохранить в файл').click();`)
  await sleep(1000)
  check('копия сохранена', has(await screen(), 'Файл сохранён'))
  const saved = readdirSync(profile).filter((name) => /^totaluchet-\d{4}-\d{2}-\d{2}\.json$/.test(name))
  check('файл копии скачан', saved.length === 1, saved.join(', '))

  // ── «О приложении»: дата сборки, база открылась.
  await act(`byText('button', 'О приложении').click();`)
  await sleep(500)
  const about = await screen()
  check('«О приложении» — сборка и версия схемы', has(about, 'Сборка') && has(about, 'Версия схемы'))
  check('база открылась — строки хранилищ', has(about, 'Приложения семьи') && has(about, 'Увиденные срезы'))
  await act(`byText('button', 'Сообщить об ошибке').click();`)
  await sleep(500)
  const report = await screen()
  check('отчёт об ошибке открылся', has(report, 'Открыть на GitHub') || has(report, 'Скопировать'))
  check('в отчёте — «Синхронизация: выключена»: не настроена (Р-33)', has(report, 'Синхронизация: выключена'))
}

/** «Семья», токен и первое чтение — с пустой базы. */
async function familyScenario() {
  // ── Этап 1: срезы с подставного GitHub. Запросы к api.github.com
  // до сети не доходят — отвечает подставной.
  await catchGitHub()

  // «Семья»: три приложения — со срезом, без среза, с опечаткой в имени (Р-10).
  await go('/family')
  await addApp('Полка', `https://github.com/${SHELF}`, 'https://example.org/shelf')
  await addApp('Грядка', BED, 'https://example.org/bed/')
  await addApp('Опечатка', TYPO, 'https://example.org/typo/')
  await addApp('Пруд', POND, 'https://example.org/pond/')
  const listed = await screen()
  check('«Семья»: три приложения добавлены', has(listed, 'Полка') && has(listed, 'Грядка') && has(listed, 'Опечатка'))
  check('«Семья»: ссылка на репозиторий сведена к «владелец/имя»', has(listed, SHELF) && !has(listed, `github.com/${SHELF}`))
  check('«Семья»: у сайта слеш в конце', has(listed, 'https://example.org/shelf/'))
  check('«Семья» без токена — «не настроено» со ссылкой в «Синхронизацию»', has(listed, 'нет токена') && has(listed, '«Синхронизация»'), line(listed, 'токен'))

  // Поправить: форма — в блоке приложения; имя меняется, запись та же.
  await act(`[...fold('Опечатка').querySelectorAll('button')].find((el) => el.textContent === 'Поправить').click();`)
  await sleep(300)
  check('«Семья»: форма правки — в блоке приложения', (await act(`return Boolean(fold('Опечатка')?.querySelector('input[name=name]'));`)) === true)
  await act(`set(document.querySelector('input[name=name]'), 'Опечатка в имени');`)
  await sleep(100)
  await act(`byText('button', 'Сохранить').click();`)
  await sleep(500)
  check('«Семья»: приложение поправлено', has(await screen(), 'Опечатка в имени'))

  // «Настройки»: токен «семья» — в «Синхронизации» ядра; проверка доступа к приложениям (Р-33).
  await go('/settings')
  const tokenOpen = await screen()
  check('«Токена чтения» в «Настройках» нет', !has(tokenOpen, 'Токен чтения'), line(tokenOpen, 'токен'))
  check('без токена — «Доступ к приложениям · нет токена»', /Доступ к приложениям\s*·\s*нет токена/i.test(tokenOpen), line(tokenOpen, 'Доступ'))
  await act(`byText('button', 'Синхронизация').click();`)
  await sleep(300)
  await act(`[...document.querySelectorAll('label.check')].find((el) => el.innerText.includes('Синхронизировать через')).querySelector('input').click();`)
  await sleep(500)
  await act(`set(document.querySelector('input[placeholder="github_pat_…"]'), ${JSON.stringify(TOKEN)});`)
  await sleep(300)
  await act(`blur(document.querySelector('input[placeholder="github_pat_…"]'));`)
  await sleep(500)
  const tokenSaved = await screen()
  check('токен «семья» вписан в «Синхронизации», на экране его нет', has(tokenSaved, 'Сохранён') && !has(tokenSaved, TOKEN), line(tokenSaved, 'токен'))
  check('у «Доступа к приложениям» больше нет «нет токена»', !/Доступ к приложениям\s*·\s*нет токена/i.test(tokenSaved), line(tokenSaved, 'Доступ'))
  await act(`byText('button', 'Синхронизация').click();`)
  await sleep(200)
  await act(`byText('button', 'Доступ к приложениям').click();`)
  await sleep(300)
  await act(`byText('button', 'Проверить доступ к приложениям').click();`)
  await waitFor(`document.querySelector('.access')`)
  const access = await screen()
  check('проверка доступа: полное имя репозитория', has(access, `видит ${SHELF}`), line(access, SHELF))
  check('проверка доступа: ни слова о токене только на чтение (Р-33)', !has(access, 'Read-only'), line(access, 'Read-only'))
  check('проверка доступа: опечатка — «токен не видит репозиторий»', has(access, `токен не видит репозиторий ${TYPO}`), line(access, TYPO))
  await act(`byText('button', 'Доступ к приложениям').click();`)
  await sleep(200)

  // «Линия» читает срезы.
  await go('/')
  await waitFor(`${LINE_READY} && document.body.innerText.includes('Чтение')`)
  const summary = await screen()
  check('«Линия»: идущая неделя — «идёт, по» и первая строка приложения', has(summary, 'Эта неделя') && has(summary, 'идёт, по') && has(summary, `Чтение ${expectedReading('thisWeek')}`), line(summary, 'Чтение'))
  check('«Линия»: «Зовут» — пункт со ссылкой', has(summary, 'Зовут') && has(summary, 'Книги без даты') && has(summary, 'открыть'), line(summary, 'Книги'))
  check('«Линия»: приложение без summary.json — «срез не отдаёт»', has(summary, 'Грядка — срез не отдаёт'), line(summary, 'срез не'))
  check('«Линия»: опечатка — «токен не видит репозиторий»', has(summary, `Опечатка в имени — токен не видит репозиторий ${TYPO}`), line(summary, 'токен не видит'))
  check('«Линия»: токен в экран не попал', !has(summary, TOKEN))
  check('«Линия»: нет ложного «токен шире, чем чтение» (Р-12)', !has(summary, 'шире'))
  const href = await run(`document.querySelector('.call a')?.getAttribute('href')`)
  check('«открыть» — сайт приложения и путь хеш-роутинга', href === 'https://example.org/shelf/#/books', String(href))

  // «Экран периода»: свежесть и основания — здесь; у каждого из четырёх отрезков число своё, найденное по концам.
  for (const choice of CHOICES) {
    await openPeriod(choice.id)
    if (choice.id === 'thisWeek') {
      const blocks = await screen()
      check('«Экран периода»: свежесть — «посчитано · по записям по»', has(blocks, 'посчитано') && has(blocks, 'по записям по'), line(blocks, 'посчитано'))
      check('«Экран периода»: строка с основанием', has(blocks, 'Чтение') && has(blocks, 'по 1 сеансам'), line(blocks, 'сеанс'))
      check('«Экран периода»: идущая неделя — «идёт, по»', has(blocks, 'идёт, по'), line(blocks, 'идёт'))
      check('«Экран периода»: состояние чтения у непрочитанных', has(blocks, 'срез не отдаёт') && has(blocks, `токен не видит репозиторий ${TYPO}`), line(blocks, 'токен не видит'))
    }
    const shown = await run(`[...document.querySelectorAll('section.block')].find((el) => el.querySelector('.fold__btn')?.textContent === 'Полка')?.innerText ?? ''`)
    const want = expectedReading(choice.id)
    check(`отрезок «${choice.label}» — ${want}`, has(shown, want), shown.replace(/\s+/g, ' ').slice(0, 120))
    const flat = shown.replace(/\s+/g, ' ')
    check(
      `отрезок «${choice.label}»: списки названий после строк, в порядке хозяина; пустой — подпись и основание (Р-31)`,
      flat.indexOf('Чтение') < flat.indexOf('Читаю Яблоко Борода две книги со статусом «читаю»') &&
        has(flat, 'Что почитать в «прочитать» пусто'),
      flat.slice(flat.indexOf('Читаю'), flat.indexOf('Читаю') + 120),
    )
  }

  // Блок приложения и «Зовут» сворачиваются; у свёрнутого — итог рядом с заголовком.
  await act(`byText('button', 'Полка').click();`)
  await sleep(300)
  const folded = await screen()
  check('блок приложения свёрнут — у заголовка «посчитано»', !has(folded, 'Чтение') && has(folded, '· посчитано'), line(folded, 'Полка'))
  await act(`byText('button', 'Полка').click();`)
  await go('/')
  await waitFor(LINE_READY)
  await act(`byText('button', 'Зовут').click();`)
  await sleep(300)
  const quiet = await screen()
  const namedCaller = /Зовут\s*·\s*Полка/i.test(quiet.replace(/ /g, ' '))
  check('«Зовут» свёрнуто — у заголовка кто зовёт', !has(quiet, 'Книги без даты') && namedCaller, line(quiet, 'Зовут'))
  check('«Зовут» свёрнуто — кого не прочитали, видно всё равно', has(quiet, 'Опечатка в имени — токен не видит'), line(quiet, 'Опечатка'))
  await act(`byText('button', 'Зовут').click();`)
  await sleep(300)

  // «Семья»: состояние среза у каждого — теми же словами, что на «Линии» (Р-13).
  await go('/family')
  await waitFor(`document.body.innerText.includes('токен не видит') && document.body.innerText.includes('посчитано')`)
  const states = await screen()
  check('«Семья»: у прочитанного — «посчитано · по записям по»', has(states, 'по записям по'), line(states, 'по записям'))
  check('«Семья»: без summary.json — «срез не отдаёт»', has(states, 'срез не отдаёт'), line(states, 'срез не'))
  check('«Семья»: опечатка — «токен не видит репозиторий»', has(states, `токен не видит репозиторий ${TYPO}`), line(states, 'токен не видит'))
  check('«Семья»: токен в экран не попал', !has(states, TOKEN))
  check('«Семья»: пустое имя на устройстве вписано при чтении — «совпадает» (Р-34)', has(states, 'имя на устройстве: совпадает'), line(states, 'имя на устройстве'))

  // Занятое другим именем чтение не трогает; переписывает только кнопка (Р-34, Я-37).
  await run(`new Promise((resolve, reject) => {
    const open = indexedDB.open('family')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const base = open.result
      const tx = base.transaction('repos', 'readwrite')
      tx.objectStore('repos').put({ key: 'polka', value: 'someone/other-shelf' })
      tx.oncomplete = () => { base.close(); resolve(true) }
      tx.onerror = () => reject(tx.error)
    }
  })`)
  await go('/')
  await go('/family')
  await waitFor(`document.body.innerText.includes('имя на устройстве другое')`)
  await sleep(700)
  const other = await screen()
  check('«Семья»: занятое другим — чтение не тронуло, видно расхождение', has(other, 'имя на устройстве другое: someone/other-shelf'), line(other, 'другое'))
  await act(`byText('button', 'Записать имя из списка').click();`)
  await waitFor(`!document.body.innerText.includes('имя на устройстве другое')`)
  const rewritten = await screen()
  check('«Записать имя из списка» — имя из списка, «совпадает»', !has(rewritten, 'имя на устройстве другое') && has(rewritten, 'имя на устройстве: совпадает'), line(rewritten, 'имя на устройстве'))

  // Свёрнутые блоки приложений: у заголовка — итог.
  await act(`byText('button', 'Полка').click(); byText('button', 'Грядка').click(); byText('button', 'Опечатка в имени').click();`)
  await sleep(300)
  const briefs = (await screen()).replace(/ /g, ' ')
  check('«Семья»: свёрнуто — у прочитанного «посчитано»', /Полка\s*·\s*посчитано/i.test(briefs) && !has(briefs, SHELF), line(briefs, 'Полка'))
  check('«Семья»: свёрнуто — «срез не отдаёт»', /Грядка\s*·\s*срез не отдаёт/i.test(briefs), line(briefs, 'Грядка'))
  check('«Семья»: свёрнуто — опечатка «не прочитан»', /Опечатка в имени\s*·\s*не прочитан/i.test(briefs), line(briefs, 'Опечатка'))

  // «Как установить»: свёрнут, внутри — ссылка на сайт каждого (Р-07, Р-13).
  check('«Как установить» свёрнут, итог у заголовка', has(briefs, 'каждое — со своего сайта') && !has(briefs, 'открыть сайт'), line(briefs, 'установить'))
  await act(`byText('button', 'Как установить').click();`)
  await sleep(300)
  const sites = await act(`return [...fold('Как установить').querySelectorAll('a')].map((a) => a.getAttribute('href') + ' ' + a.target).join('|');`)
  check(
    '«Как установить»: ссылка на сайт каждого, новой вкладкой',
    sites === 'https://example.org/shelf/ _blank|https://example.org/bed/ _blank|https://example.org/typo/ _blank|https://example.org/pond/ _blank',
    String(sites),
  )
  await act(`byText('button', 'Полка').click(); byText('button', 'Грядка').click(); byText('button', 'Опечатка в имени').click(); byText('button', 'Как установить').click();`)
  await sleep(300)
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
}

/** Обрыв связи и запуск без сети. Последним в своей части: дальше сети нет. */
async function offlineScenario() {
  // Без связи с GitHub — последний увиденный с датой прочтения.
  githubDown = true
  await act(`byText('button', 'Обновить').click();`)
  await sleep(300)
  await waitFor(`!document.querySelector('.refresh button').disabled`)
  const cut = await screen()
  check('без связи — «прочитан …, сейчас нет связи» и срез на месте', has(cut, 'сейчас нет связи') && has(cut, 'Чтение'), line(cut, 'нет связи'))
  githubDown = false

  // Прошлое чтение оборвала связь — следующий возврат читает, не дожидаясь часа (Р-40).
  const beforeReturn = github.paths.length
  await comeBack()
  const healed = await screen()
  check(
    'связь вернулась — возвращение перечитало само, часа не прошло',
    github.paths.length > beforeReturn && !has(healed, 'сейчас нет связи'),
    `запросов: ${github.paths.length - beforeReturn}`,
  )
  await send('Fetch.disable')

  // ── Без сети — из кеша работника. Последним: дальше сети нет.
  const controlled = await waitFor('navigator.serviceWorker?.controller')
  await offline(true)
  await send('Page.navigate', { url: APP })
  await sleep(2000)
  const cached = await screen()
  check(
    'без сети приложение открывается из кеша',
    controlled && cached.trim().length > 0,
    `работник ${controlled ? 'управляет' : 'не управляет'} страницей`,
  )
  await offline(false)
}

/** Часы страницы — на столько мс вперёд от настоящих; ноль — как есть. */
async function shiftClock(ms) {
  await run(`(() => {
    const Real = (window.__RealDate ??= Date);
    const shift = ${ms};
    window.Date = shift === 0 ? Real : new Proxy(Real, {
      construct: (target, args, self) => Reflect.construct(target, args.length === 0 ? [Real.now() + shift] : args, self),
      get: (target, key) => (key === 'now' ? () => Real.now() + shift : Reflect.get(target, key)),
    });
  })()`)
}

/** Приложение вернулось из фона: оба события браузера подряд. Ждёт, пока чтение, если оно началось, кончится. */
async function comeBack() {
  await run(`document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus'));`)
  await sleep(700)
  await waitFor(`![...document.querySelectorAll('button')].some((el) => el.textContent === 'Читаю…')`)
}

/**
 * Возвращение в приложение (Р-40): перечитывает срезы, если прошёл час или
 * сменился день; иначе, на других экранах и в фоне — ни одного запроса.
 * «Обновить» здесь нажимается один раз — узнать, сколько запросов в проходе.
 * Прежние недели, которые «Линия» дочитывает следом (Р-56), — не в счёт.
 */
async function comingBackScenario() {
  const ordinary = () => github.paths.flatMap((path, index) => (isHistory(path) ? [] : [github.auth[index]]))
  const count = async (step) => {
    const before = ordinary().length
    await step()
    return ordinary().length - before
  }
  const onePass = await count(async () => {
    await act(`byText('button', 'Обновить').click();`)
    await sleep(700)
    await waitFor(`!document.querySelector('.refresh button').disabled`)
  })

  const soon = await count(comeBack)
  check('возвращение сразу после чтения — ни одного запроса', soon === 0, `запросов: ${soon}`)

  await act(`byText('button', 'Зовут').click(); window.scrollTo(0, 200);`)
  await sleep(300)
  const place = `[window.scrollY, document.querySelectorAll('.line__past').length, document.querySelectorAll('.fold__btn[aria-expanded=false]').length].join(' · ')`
  const placeBefore = await run(place)
  const HOURS_2 = 2 * 60 * 60_000
  await shiftClock(HOURS_2)

  await run(`Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })`)
  const hidden = await count(comeBack)
  await run(`delete document.visibilityState`)
  check('приложение в фоне — ни одного запроса, хоть час и прошёл', hidden === 0, `запросов: ${hidden}`)

  const later = await count(comeBack)
  check('вернулся через два часа — срезы перечитаны без «Обновить», одним проходом', later > 0 && later === onePass, `запросов: ${later}, в проходе ${onePass}`)
  const placeAfter = await run(place)
  check('после возвращения лента, свёрнутый блок и прокрутка на месте', placeAfter === placeBefore && String(placeBefore).startsWith('200 '), `${placeBefore} → ${placeAfter}`)
  await act(`byText('button', 'Зовут').click();`)
  await sleep(300)

  // Экран открыт в полночь: часы — за три секунды до неё; возврат заводит таймер дня заново.
  const midnight = await run(`(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - __RealDate.now(); })()`)
  await shiftClock(midnight - 3000)
  await comeBack()
  const overnight = await count(async () => {
    await sleep(5000)
    await waitFor(`!document.querySelector('.refresh button').disabled`)
  })
  check('экран открыт в полночь — смена дня перечитывает, одним проходом', overnight === onePass, `запросов: ${overnight}, в проходе ${onePass}`)
  // День — по часам страницы: прогон, начатый после десяти вечера, уже перешёл полночь на шаге «через два часа».
  const nextDay = await run(`(() => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-'); })()`)
  const moved = await screen()
  const isPlanMoved = nextDay === PLANS[0].when ? has(moved, `сегодня · ${dayWords(nextDay)}`) : !has(moved, PLANS[0].name)
  check('экран открыт в полночь — черта и планы сдвинулись сами', nextDay > DAY && has(moved, `Сейчас · ${dayWords(nextDay)}`) && isPlanMoved, line(moved, 'Сейчас ·'))

  // Пока нас не было, токен заменили в соседнем приложении: читает он сам, второго прохода нет (Р-33).
  await run(`new Promise((resolve, reject) => {
    const open = indexedDB.open('family')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const base = open.result
      const tx = base.transaction('token', 'readwrite')
      tx.objectStore('token').put({ key: 'token', value: ${JSON.stringify(`${TOKEN}-2`)} })
      tx.oncomplete = () => { base.close(); resolve(true) }
      tx.onerror = () => reject(tx.error)
    }
  })`)
  await shiftClock(midnight + HOURS_2)
  const renewed = await count(comeBack)
  check(
    'вернулся через два часа, а токен сменился — один проход, новым токеном',
    renewed === onePass && ordinary().slice(-renewed).every((value) => value.endsWith(`${TOKEN}-2`)),
    `запросов: ${renewed}, в проходе ${onePass}`,
  )

  // На других экранах возвращение не читает.
  for (const hash of ['/settings', '/help']) {
    await go(hash)
    await shiftClock(midnight + 2 * HOURS_2)
    const other = await count(comeBack)
    check(`возвращение на «${hash}» — ни одного запроса`, other === 0, `запросов: ${other}`)
  }

  await shiftClock(0)
  await go('/')
  await comeBack()
}

/**
 * Полосы у строк серии (Р-35): под строками групп «Пруда» — полоса в масштабе
 * наибольшей, на месте строки; итоги из двух частей ключа, счёты и ноль — без
 * полосы; числа и основания на месте, отдельных блоков нет. Траты одной
 * валюты по видам — тоже серия, разные валюты — нет (Р-38).
 */
async function barsScenario() {
  for (const choice of CHOICES) {
    await openPeriod(choice.id)
    const rows = await act(`
      return [...fold('Пруд').querySelectorAll('.metric')].map((el) =>
        el.querySelector('.metric__row span').textContent + '=' + (el.querySelector('.bar__fill')?.style.width ?? '-'));
    `)
    const head = choice.id.endsWith('Month') ? 'Выходы к пруду=-|Улов=-' : 'Выходы к пруду=-'
    const money = 'Наживка=50%|Пропуск к пруду=100%|Лодка напрокат=-|Вёсла напрокат=-'
    const want = `${head}|Всего у пруда=-|Утром у пруда=100%|Без группы у пруда=-|Вечером у пруда=50%|Ночью у пруда=-|${money}`
    const got = (rows ?? []).join('|')
    check(
      `отрезок «${choice.label}»: полосы только у строк групп и трат одной валюты, наибольшая — во всю длину; итоги, счёты, ноль и разные валюты — без полосы`,
      got === want,
      got,
    )
  }
  const inside = await act(`return fold('Пруд').innerText;`)
  const folds = await act(`return fold('Пруд').querySelectorAll('.fold__btn').length;`)
  check(
    'полосы: числа и основания на месте, отдельных блоков нет',
    has(inside, '3 ч') && has(inside, '2 ч') && has(inside, '1 ч') && has(inside, 'по записям прогулок') && folds === 1,
    `блоков: ${folds}`,
  )
}

/**
 * Живое сверху (Р-45): первый блок «Экрана периода» — живое приложение,
 * не прочитанные — ниже, спящее — именем в «Давно не открывали»; внутри —
 * прежние слова. Рядом с идущей неделей — прошлая, нули и «не известно»
 * свёрнуты, смена отрезка делит заново. Свои приложения за собой убирает.
 */
async function dividedScenario() {
  await go('/family')
  await addApp('Роща', GROVE, 'https://example.org/grove/')
  await addApp('Ручей', BROOK, 'https://example.org/brook/')
  await go('/')
  await waitFor(`${LINE_READY} && document.body.innerText.includes('Кораблики')`)
  const thisWeek = await act(`return ${nodeLink(periodTitle(screenPeriod('thisWeek', DAY)))}.closest('.line__past').innerText;`)
  check('«Линия»: одна строка от приложения и сколько ещё', has(thisWeek, 'Кораблики 4') && !has(thisWeek, 'Лягушки') && has(thisWeek, 'Выходы к пруду 2 и ещё'), thisWeek.replace(/\s+/g, ' '))
  check('«Линия»: у кого среза за неделю нет — названы, не нулём', has(thisWeek, 'Не известно, среза нет: Грядка, Опечатка в имени, Роща'), line(thisWeek, 'среза нет'))
  const thisMonth = await act(`return ${nodeLink(periodTitle(screenPeriod('thisMonth', DAY)))}.closest('.line__past').innerText;`)
  check('«Линия»: одни нули — «Без записей»', has(thisMonth, 'Без записей: Ручей'), line(thisMonth, 'Без записей'))

  await openPeriod('thisWeek')
  const titles = () => act(`return [...document.querySelectorAll('.period-view section.block:not(.fold--sub)')].map((el) => el.querySelector('.fold__btn').textContent).join('|');`)
  const week = await titles()
  check(
    '«Экран периода»: сверху живые, за ними не прочитанные, внизу «Давно не открывали»',
    week === `Полка|Пруд|Ручей|Грядка|Опечатка в имени|${ASLEEP_TITLE}`,
    String(week),
  )

  const group = () => act(`return fold(${JSON.stringify(ASLEEP_TITLE)})?.innerText ?? '';`)
  const closed = await group()
  check(`«${ASLEEP_TITLE}»: имя и день у заголовка, свёрнуто`, has(closed, `Роща — с ${dayWithYear(GROVE_DAY, DAY)}`) && !has(closed, 'не известно'), closed.replace(/\s+/g, ' '))
  await act(`byText('button', ${JSON.stringify(ASLEEP_TITLE)}).click();`)
  await sleep(300)
  const opened = await group()
  check(
    `«${ASLEEP_TITLE}»: раскрыто — прежний блок целиком`,
    has(opened, `посчитано ${dayWithYear(GROVE_DAY, DAY)}`) && has(opened, `не известно: срез посчитан ${dayWithYear(GROVE_DAY, DAY)}, этой недели в нём нет`),
    opened.replace(/\s+/g, ' ').slice(0, 160),
  )
  await act(`byText('button', ${JSON.stringify(ASLEEP_TITLE)}).click();`)
  await sleep(200)

  const shelfWeek = await act(`return fold('Полка').innerText;`)
  check('идущая неделя: рядом — прошлая из того же среза', has(shelfWeek, `за всю прошлую — ${expectedReading('lastWeek')}`), line(shelfWeek, 'за всю'))

  const brook = () => act(`return fold('Ручей').innerText;`)
  const folded = await brook()
  check(
    'нули и «не известно» — свёрнутой подгруппой со счётом, живая строка видна',
    has(folded, 'Кораблики') && has(folded, 'Ещё нулевых: 2 · не известно: 1') && !has(folded, 'Лягушки') && !has(folded, 'не мерили'),
    line(folded, 'Ещё'),
  )
  await act(`startsWith('button', 'Ещё нулевых').click();`)
  await sleep(300)
  const flat = (await brook()).replace(/\s+/g, ' ')
  check(
    'подгруппа раскрыта — строки в порядке хозяина, после живых',
    ['Кораблики', 'Лягушки', 'Мальки', 'Глубина', 'не мерили'].every((name, index, all) => index === 0 || (flat.indexOf(name) > flat.indexOf(all[index - 1]))),
    flat.slice(0, 200),
  )

  await openPeriod('lastWeek')
  check('закончившаяся неделя — прошлой рядом нет', !has(await screen(), 'за всю прошлую'))

  await openPeriod('thisMonth')
  const month = await titles()
  const emptyGroup = await act(`return fold(${JSON.stringify(EMPTY_TITLE)})?.innerText ?? '';`)
  check(
    `смена отрезка делит заново: на месяце «Ручей» — в «${EMPTY_TITLE}»`,
    month === `Полка|Пруд|Грядка|Опечатка в имени|${EMPTY_TITLE}|${ASLEEP_TITLE}` && has(emptyGroup, 'Ручей'),
    String(month),
  )

  await go('/family')
  for (const name of ['Роща', 'Ручей']) {
    await act(`window.confirm = () => true; [...fold(${JSON.stringify(name)}).querySelectorAll('button')].find((el) => el.textContent === 'Убрать').click();`)
    await sleep(500)
  }
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
}

/**
 * «Как было» (Р-51): с «Экрана периода» на строку «Полки». В архиве — срез сегодня
 * и срез `PAST_DAYS` дней назад, прочитанный тем же подставным GitHub: недели
 * между ними — дыра, названная датами. «Назад» — тот же отрезок.
 *
 * Дочитывание (Р-52): без связи дыра остаётся с причиной, и за этот запуск
 * повторов нет; после перезапуска со связью она закрывается прежними версиями
 * среза; ещё один перезапуск без связи — недели на месте. Перезапускается
 * «Экран периода», а не «Линия»: она дочитала бы сама (Р-56).
 */
const PAST_DAYS = 35

async function pastScenario() {
  const day = addDays(DAY, -PAST_DAYS)
  const at = `${day}T08:00:00.000Z`
  const sessions = [{ id: 's0', updatedAt: at, date: day, bookId: 'b', minutes: 45 }]
  const old = summaryFile(buildSummary(shelfSummary({ sessions, books: [] }, day), { sessions }, day))
  const read = async (content) => {
    shelf.files = { ...shelf.files, [FILE.path]: content }
    await act(`byText('button', 'Обновить').click();`)
    await sleep(300)
    await waitFor(`!document.querySelector('.refresh button').disabled`)
  }
  await read(old.content)
  await read(FILE.content)

  const on = () => run(`document.querySelector('.switch__btn--on')?.textContent`)
  const openRow = async () => {
    await act(`[...fold('Полка').querySelectorAll('a.metric__link')].find((el) => el.innerText.startsWith('Чтение')).click();`)
    await waitFor(`document.querySelector('.past h1')`)
  }

  const relaunchOn = async (id) => {
    await openPeriod(id)
    await send('Page.reload')
    await sleep(2000)
    await waitFor(`document.querySelector('.period-view section.block')`)
  }
  await relaunchOn('lastWeek')
  const linked =await act(`return fold('Полка').querySelectorAll('.names a').length + ' ' + fold('Полка').querySelectorAll('a.metric__link').length;`)
  check('«Экран периода»: нажимается строка, а не списки названий', linked === '0 1', String(linked))

  const launched = github.paths.length
  const historyCount = () => github.paths.slice(launched).filter(isHistory).length
  const FAILED = 'Прежние недели не дочитаны'
  githubDown = true
  await run('window.scrollTo(0, 400)')
  await openRow()
  await waitFor(`document.querySelector('.history__failed')`)
  githubDown = false
  const weeks = await screen()
  check('«Как было» без связи: дыра остаётся, под переключателем — причина', has(weeks, `${FAILED}: нет связи`), line(weeks, FAILED))
  check('«Как было»: подпись строки и приложение, открыты «Недели»', has(weeks, 'Чтение') && has(weeks, 'Полка — как было') && (await on()) === 'Недели', line(weeks, 'как было'))
  check('«Как было»: идущая неделя — «идёт, по», прошлая — как на её экране',has(weeks, `идёт, по ${dayWithYear(DAY, DAY)}`) && has(weeks, expectedReading('lastWeek')), line(weeks, 'идёт'))
  const hole = line(weeks, HOLE.week.many)
  check('«Как было»: дыра названа одной строкой с датами', hole !== '' && /с \d\d\.\d\d\.\d{4} по \d\d\.\d\d\.\d{4}/.test(weeks), hole)
  check('«Как было»: неделя давнего среза — с его числом и «посчитано только по»', has(weeks, '45 мин') && has(weeks, `посчитано только по ${dayWithYear(day, DAY)}`), line(weeks, 'посчитано только'))
  check('«Как было»: ряд открылся с начала', (await run('window.scrollY')) === 0)

  await act(`byText('button', 'Месяцы').click();`)
  await sleep(300)
  const months = await screen()
  check('«Как было»: «Месяцы» — другой ряд', (await on()) === 'Месяцы' && has(months, expectedReading('thisMonth')) && !has(months, HOLE.week.many), line(months, 'идёт'))

  await run('history.back()')
  await waitFor(`document.querySelector('.period-view h1')`)
  await sleep(300)
  const returned = await run(`document.querySelector('.period-view h1')?.textContent`)
  check('«Назад» — на экран того же отрезка', returned === periodTitle(screenPeriod('lastWeek', DAY)), String(returned))

  await openPeriod('thisMonth')
  await openRow()
  check('«Как было»: с месяца открываются «Месяцы»', (await on()) === 'Месяцы', String(await on()))
  await sleep(500)
  check('«Как было»: второй раз за запуск не дочитывает, причина на месте', historyCount() === 0 && has(await screen(), FAILED), `запросов: ${historyCount()}`)

  // Прежние версии среза — по одной на неделю дыры и на неделю давнего среза; у каждой недели своё число.
  const told = [{ id: 's0', updatedAt: at, date: day, bookId: 'b', minutes: 45 }]
  for (let back = PAST_DAYS / 7 - 1; back > 0; back--) told.push({ id: `h${back}`, updatedAt: at, date: addDays(DAY, -7 * back), bookId: 'b', minutes: 50 + back })
  shelf.history = told.slice(1).map(({ date }) => {
    const known = told.filter((one) => one.date <= date)
    return { path: FILE.path, at: `${date}T12:00:00.000Z`, content: summaryFile(buildSummary(shelfSummary({ sessions: known, books: [] }, date), { sessions: known }, date)).content }
  })
  await relaunchOn('thisWeek')
  let release = () => {}
  historyHeld = new Promise((done) => (release = done))
  const beforeHistory = github.paths.length
  await openRow()
  await waitFor(`document.querySelector('.past [role=status]')`)
  const during = await screen()
  check('«Как было»: пока дочитывается — так и сказано, ряд уже виден', has(during, 'Дочитываю прежние недели…') && has(during, HOLE.week.many), line(during, 'Дочитываю'))
  release()
  await waitFor(`!document.querySelector('.past [role=status]')`)
  await sleep(300)
  const filled = await screen()
  const isFilled = (text) => told.slice(1, -1).every(({ minutes }) => has(text, `${minutes} мин`)) && !has(text, HOLE.week.many) && !has(text, HOLE.week.one)
  check('«Как было»: дыра закрылась на месте, давняя неделя досчитана', isFilled(filled) && !has(filled, 'посчитано только') && !has(filled, FAILED), filled.replace(/\s+/g, ' ').slice(0, 300))
  const asked = github.paths.slice(beforeHistory)
  check('«Как было»: запросы — только два вида истории', asked.length > 0 && asked.every(isHistory), `запросов: ${asked.length}`)

  githubDown = true
  await relaunchOn('thisWeek')
  await openRow()
  await waitFor(`document.querySelector('.history__failed')`)
  const kept = await screen()
  check('«Как было»: после перезапуска без связи дочитанные недели на месте', isFilled(kept) && has(kept, FAILED), line(kept, FAILED))
  githubDown = false

  await go('/past?app=nowhere&key=gone')
  const lost = await screen()
  check('«Как было»: строка не нашлась — фраза и ссылка на «Линию»', has(lost, 'Строка не нашлась') && (await run(`document.querySelector('.past .stub a')?.getAttribute('href')`)) === '#/', line(lost, 'не нашлась'))

  await go('/')
  await lineSettled()
}

/**
 * «Линия» дочитывает прежние недели всей семьи сама (Р-56): без захода
 * в «Как было», приложения по одному; видимое стоит на месте, «Обновить»
 * не ждёт; полный проход — раз в день. Опечатка здесь на время — настоящий
 * репозиторий: непрочитанное приложение полного прохода не даёт.
 */
async function familyWeeksScenario() {
  const BACK = 2
  const day = addDays(DAY, -7 * BACK)
  const periods = summaryPeriods(day).map((period) => ({ ...period, through: null, metrics: [row('pond.visits', 'Выходы к пруду', count(17))] }))
  pond.history = [{ path: FILE.path, at: `${day}T12:00:00.000Z`, content: summaryFile(buildSummary({ periods, attention: [] }, {}, day)).content }]
  repos[TYPO] = { files: { 'meta.json': '{"app":"typo","schemaVersion":1}\n' } }
  const relaunch = async () => {
    await send('Page.reload')
    await sleep(1500)
    await waitFor(LINE_READY)
  }
  const node = (back) => `${nodeLink(periodTitle(periodFrom('week', addDays(DAY, -7 * back), DAY)))}.closest('.line__past')`
  const text = () => run(`${node(BACK)}.innerText`)

  // Срезы прочитались, а на истории связь пропала — одна строка на всех.
  historyDown = true
  await relaunch()
  await waitFor(`document.querySelector('.history__failed')`)
  await sleep(500)
  const failed = await run(`[...document.querySelectorAll('.history__failed')].map((el) => el.textContent).join('|')`)
  check('«Линия»: недели не дочитались — одна строка, кто и почему', failed === 'Прежние недели не дочитаны: Полка, Грядка, Опечатка в имени, Пруд — нет связи', String(failed))
  historyDown = false

  // Ответы придержаны: видно «Дочитываю…», лента прокручена к неделе ниже той, что пополнится.
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true })
  let release = () => {}
  historyHeld = new Promise((done) => (release = done))
  const start = github.paths.length
  await relaunch()
  await waitFor(LINE_HISTORY)
  const before = await text()
  check('«Линия»: недели ещё нет — «среза нет», под «Прошлым» — «Дочитываю…»', /среза нет:.*Пруд/.test(before) && has(await screen(), 'Дочитываю прежние недели…'), line(before, 'среза нет'))
  await act(`byText('button', 'Обновить').click();`)
  await sleep(700)
  check('«Обновить» дочитывания не ждёт', (await run(`document.querySelector('.refresh button').disabled`)) === false)
  // Как в Safari: сам браузер место не держит.
  await run(`document.body.style.overflowAnchor = 'none'`)
  await run(`window.scrollBy(0, ${node(BACK + 1)}.getBoundingClientRect().top - 40)`)
  await sleep(300)
  const top = `Math.round(${node(BACK + 1)}.getBoundingClientRect().top)`
  const topBefore = await run(top)
  release()
  await lineSettled()
  const after = await text()
  const topAfter = await run(top)
  check('«Линия»: неделя появилась сама, без «Как было»', has(after, 'Выходы к пруду 17') && !has(after, 'Пруд,') && !/среза нет:.*Пруд/.test(after), after.replace(/\s+/g, ' '))
  check('«Линия»: пополнилась выше — видимое осталось на месте', Math.abs(topAfter - topBefore) <= 1, `${topBefore} → ${topAfter}`)
  const asked = github.paths.slice(start).filter(isHistory)
  const order = asked.map((path) => path.split('/').slice(0, 2).join('/')).filter((repo, index, all) => repo !== all[index - 1])
  check('«Линия»: приложения по одному, в порядке «Семьи», ничего дважды', order.join() === [SHELF, BED, TYPO, POND].join() && new Set(asked).size === asked.length, order.join(', '))

  const second = github.paths.length
  await relaunch()
  await lineSettled()
  const again = github.paths.slice(second).filter(isHistory).length
  check('«Линия»: второе открытие за день — ни одного запроса к истории', again === 0 && has(await text(), 'Выходы к пруду 17'), `запросов: ${again}`)

  delete repos[TYPO]
  await send('Emulation.clearDeviceMetricsOverride')
  await act(`byText('button', 'Обновить').click();`)
  await sleep(300)
  await lineSettled()
}

/**
 * «Линия» (Р-55): порядок сверху вниз, планы со ссылками в приложение, черта
 * и «Зовут» в первом же окне узкого телефона, «Назад» с «Экрана периода» —
 * то же место и то же раскрытое. Недели «Полки» прочитаны шагом раньше.
 */
async function feedScenario() {
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await run('window.scrollTo(0, 0)')
  await waitFor(`${LINE_READY} && document.querySelectorAll('.line__past').length > 6`)
  await sleep(300)

  const rows = await run(`[...document.querySelectorAll('.line__plan')].map((el) => el.querySelector('.line__name').textContent + ' ' + el.getAttribute('href') + ' ' + el.target).join('|')`)
  const wanted = PLANS.slice(0, NEAREST_PLANS).reverse().map(({ name, link }) => `${name} https://example.org/shelf/${link && `#${link}`} _blank`).join('|')
  check('планы: три ближайших, ближний — у черты; ссылка — в приложение на нужное место, без ссылки — на сайт', rows === wanted, String(rows))
  const shown = await screen()
  check('планы: завтрашний — с днём, остальные — одной строкой', has(shown, `завтра · ${dayWords(PLANS[0].when)}`) && has(shown, `Дальше — ${PLANS.length - NEAREST_PLANS}, до`) && !has(shown, 'Обмен книгами'), line(shown, 'Дальше'))

  const place = await act(`
    const top = (el) => Math.round(el.getBoundingClientRect().top);
    return {
      scroll: window.scrollY,
      ahead: top(document.querySelector('#line-ahead')),
      now: top(document.querySelector('.line__now')),
      calls: top(fold('Зовут')),
      callsHead: Math.round(byText('button', 'Зовут').getBoundingClientRect().bottom),
      ask: top(fold('Спросить ИИ')),
      past: top(document.querySelector('#line-past')),
      window: document.querySelector('nav.tabs').getBoundingClientRect().top,
    };
  `)
  check(
    '320×640: черта «Сейчас» и начало «Зовут» видны без прокрутки, лента сама не прокручена',
    place !== null && place.scroll === 0 && place.callsHead <= place.window,
    JSON.stringify(place),
  )
  check(
    '«Линия» сверху вниз: «Впереди», «Сейчас», «Зовут», «Спросить ИИ», «Прошлое»',
    place !== null && place.ahead < place.now && place.now < place.calls && place.calls < place.ask && place.ask < place.past,
  )
  const over = await run(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
  check('320 px: «Линия» — прокрутки вбок нет', over === 0, `лишних px: ${over}`)

  await act(`byText('button', 'По неделям').click();`)
  await sleep(300)
  const inner = await run(`document.querySelectorAll('.fold--sub a.line__link').length`)
  check('«По неделям» раскрывает недели месяца', inner > 0, `недель: ${inner}`)

  const week = periodTitle(periodFrom('week', addDays(DAY, -21), DAY))
  await act(`${nodeLink(week)}.scrollIntoView({ block: 'center' });`)
  await sleep(300)
  const before = await run('window.scrollY')
  // Нажатие — в строку узла, а не в заголовок: ссылка растянута на весь узел.
  const spot = await run(`(() => { const box = ${nodeLink(week)}.closest('.line__past').getBoundingClientRect(); return { x: box.right - 20, y: box.bottom - 20 }; })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 })
  await waitFor(`document.querySelector('.period-view section.block')`)
  const title = await run(`document.querySelector('.period-view h1')?.textContent`)
  check('узел нажимается целиком — экран этой недели, с начала', title === week && (await run('window.scrollY')) === 0, String(title))
  await run('history.back()')
  await waitFor(`document.querySelector('.line__past')`)
  await sleep(100)
  const after = await run('window.scrollY')
  await waitFor(LINE_READY)
  await sleep(700)
  const settled = await run('window.scrollY')
  check('«Назад» — на то же место ленты, и после чтения тоже', before > 0 && after === before && settled === before, `${before} → ${after} → ${settled}`)
  check('«Назад» — раскрытое осталось раскрытым', (await run(`document.querySelectorAll('.fold--sub a.line__link').length`)) === inner)

  await act(`byText('button', 'По неделям').click();`)
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)
}

/**
 * «Ошибки приложений» (Р-58): у «Полки» — файлы двух устройств; блок появился,
 * раскрыт, скопирован, «Скрыть» переживает перезагрузку, повтор возвращает.
 * Файлы — только на этот шаг: «Копия всей семьи» их считает.
 */
async function errorsScenario() {
  const files = shelf.files
  const at = new Date().toISOString()
  const LONG = `IDBTransactionAbortedWhileWriting${'Entries'.repeat(12)}`
  const error = (message, count) => ({ at, first: at, count, message, where: '#/entries', built: at })
  /** Телефон и ноутбук: первая ошибка — на обоих, вторая — с именем репозитория — только на телефоне. */
  const give = (count) => {
    const phone = errorsFile('01JPHONE', { device: 'Android, Chrome', built: at, errors: [error('TypeError: полка пуста', count), error(`Error: shelf-data ${LONG}`, 1)] })
    const laptop = errorsFile('01JLAPTOP', { device: 'Windows, Edge', built: at, errors: [error('TypeError: полка пуста', 2)] })
    shelf.files = { ...files, [phone.path]: phone.content, [laptop.path]: laptop.content }
  }
  const refresh = async () => {
    await act(`byText('button', 'Обновить').click();`)
    await sleep(300)
    await lineSettled()
  }
  const block = () => act(`return fold(${JSON.stringify(ERRORS_TITLE)})?.innerText ?? null;`)
  /** Кнопка внутри блока: «Скрыть» и «Скопировать для задачи» — у каждой ошибки. */
  const press = async (label, index = 0) => {
    await act(`[...fold(${JSON.stringify(ERRORS_TITLE)}).querySelectorAll('button')].filter((el) => el.textContent === ${JSON.stringify(label)})[${index}].click();`)
    await sleep(300)
  }
  const clipboard = (works) => run(`navigator.clipboard.writeText = (text) => { window.copied = text; return ${works} ? Promise.resolve() : Promise.reject(new Error('нельзя')) }; true`)

  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await refresh()
  check('ошибок не прислали — блока нет, и слов о них тоже', (await block()) === null && !has(await screen(), 'ошибок'))

  give(10)
  const start = github.paths.length
  await refresh()
  const shut = await block()
  check('«Ошибки приложений»: блок есть, свёрнут, у заголовка — сколько разных', /·\s*Полка · 2\s*$/.test(shut ?? '') && !has(shut, 'полка пуста'), String(shut))
  await refresh()
  const sent = await Promise.all(Object.keys(shelf.files).filter((path) => path.startsWith('.errors/')).map((path) => blobSha(shelf.files[path])))
  const asked = github.paths.slice(start).filter((path) => sent.some((sha) => path.endsWith(sha)))
  check('файлы ошибок скачаны по одному разу на два чтения', sent.length === 2 && asked.length === 2, `запросов: ${asked.length}`)
  const tops = await act(`return ['Зовут', ${JSON.stringify(ERRORS_TITLE)}, 'Спросить ИИ'].map((title) => fold(title).getBoundingClientRect().top).concat(document.querySelector('.line__unread').getBoundingClientRect().top);`)
  check('«Ошибки приложений» — под «Зовут» и непрочитанными, над «Спросить ИИ»', tops !== null && tops[0] < tops[3] && tops[3] < tops[1] && tops[1] < tops[2], String(tops))

  await act(`byText('button', ${JSON.stringify(ERRORS_TITLE)}).click();`)
  await sleep(300)
  const open = (await block()) ?? ''
  check('у ошибки — экран, счёт обоих устройств, сборка и устройства', has(open, `#/entries · 12 раз · ${dayWithYear(DAY, DAY)} · сборка`) && has(open, 'Windows, Edge; Android, Chrome'), line(open, '12 раз'))
  const over = await run(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
  const small = await act(`return [...fold(${JSON.stringify(ERRORS_TITLE)}).querySelectorAll('button')].filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.textContent).join('|');`)
  check('320 px: раскрытый блок — прокрутки вбок нет, кнопки не ниже 44 px', over === 0 && small === '', `лишних px: ${over}, низкие: ${small}`)

  const order = open.indexOf('полка пуста') < open.indexOf(LONG) ? [0, 1] : [1, 0]
  await clipboard(true)
  await press('Скопировать для задачи', order[1])
  const copied = String(await run('window.copied'))
  check('«Скопировать для задачи»: приложение, ошибка, экран', has(await block(), 'Скопировано') && copied.includes('Приложение: Полка') && copied.includes(LONG) && copied.includes('Экран: #/entries'), copied.replace(/\n/g, ' | '))
  check('в копии нет имени репозитория, токена и метки устройства', !['shelf-data', TOKEN, '01JPHONE'].some((secret) => copied.includes(secret)))
  await clipboard(false)
  await press('Скопировать для задачи', order[0])
  const shown = await act(`return fold(${JSON.stringify(ERRORS_TITLE)}).querySelector('pre.prompt')?.textContent ?? '';`)
  check('буфер не дался — текст показан', has(await block(), 'Скопировать не вышло') && shown.includes('Сколько раз: 12'), shown.replace(/\n/g, ' | '))
  await run(`delete navigator.clipboard.writeText`)

  await press('Скрыть', order[0])
  const left = (await block()) ?? ''
  check('«Скрыть» — пропала сразу, соседняя на месте', !has(left, 'полка пуста') && has(left, LONG) && /·\s*Полка · 1/.test(left) && !has(left, 'Скрыть все'), left.split('\n')[0])
  await send('Page.reload')
  await sleep(1500)
  await lineSettled()
  const reloaded = (await block()) ?? ''
  check('«Скрыть» переживает перезагрузку', !has(reloaded, 'полка пуста') && has(reloaded, LONG), reloaded.split('\n')[0])
  give(11)
  await refresh()
  check('повторилась — вернулась', has((await block()) ?? '', '13 раз'))
  await press('Скрыть все')
  check('«Скрыть все» — блока нет', (await block()) === null)

  shelf.files = files
  await refresh()
  check('файлы убраны — блока нет', (await block()) === null)
  await send('Emulation.clearDeviceMetricsOverride')
}

/**
 * «Экран периода» (Р-54): с недели «Как было» — вся семья за неё, без запросов;
 * «Раньше» дважды, «Назад» один раз — та же строка ряда. Прошлая неделя —
 * слово в слово та же, что с узла «Линии». По прямой ссылке читает один раз за запуск.
 * Недели «Полки» прочитаны шагом раньше, у «Пруда» — только сегодняшний срез.
 */
async function periodScenario() {
  const BACK = 3
  const open = `document.querySelector('.period-view section.block')`
  const week = (back) => periodTitle(periodFrom('week', addDays(DAY, -7 * back), DAY))
  const title = () => run(`document.querySelector('.period-view h1')?.textContent`)
  const press = async (label) => {
    await act(`startsWith('.period-view button', ${JSON.stringify(label)}).click();`)
    await sleep(300)
  }
  const openWeek = async (back) => {
    await act(`document.querySelectorAll('.past a.metric__link')[${back}].click();`)
    await waitFor(open)
  }

  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 480, deviceScaleFactor: 1, mobile: true })
  await act(`${nodeLink(week(1))}.click();`)
  await waitFor(open)
  await sleep(300)
  const blocks = () => act(`return [...document.querySelectorAll('.period-view section.block:not(.fold--sub)')].map((el) => el.innerText).join('|');`)
  const lastWeek = await blocks()

  await act(`fold('Полка').querySelector('a.metric__link').click();`)
  await waitFor(`document.querySelectorAll('.past a.metric__link').length > ${BACK + 2}`)
  await sleep(500)
  await run('window.scrollTo(0, 250)')
  await sleep(300)
  const place = await run('window.scrollY')
  const before = github.paths.length

  await openWeek(BACK)
  const old = await screen()
  check('«Экран периода»: неделя из ряда — заголовок и строка с числом той недели', (await title()) === week(BACK) && has(old, `${50 + BACK} мин`), `${await title()}`)
  check('«Экран периода»: открылся с начала', (await run('window.scrollY')) === 0)
  const noSlice = (await act(`return fold(${JSON.stringify(NO_SLICE_TITLE)})?.innerText ?? '';`)).replace(/\s+/g, ' ')
  check('«Экран периода»: у кого среза нет — в свёрнутой группе с именами', has(noSlice, '· Грядка, Опечатка в имени, Пруд') && !has(noSlice, HOLE.week.one), noSlice)
  check('«Экран периода»: ни «Давно не открывали», ни ошибок чтения, ни списков дня', !has(old, ASLEEP_TITLE) && !has(old, 'токен не видит') && !has(old, 'Борода'))

  await press('‹ Раньше')
  await press('‹ Раньше')
  const earlier = await screen()
  check('«Раньше» дважды — две недели назад', (await title()) === week(BACK + 2) && has(earlier, '45 мин'), String(await title()))
  await press('Позже ›')
  check('«Позже» — на неделю вперёд', (await title()) === week(BACK + 1), String(await title()))
  await run('history.back()')
  await waitFor(`document.querySelectorAll('.past a.metric__link').length > ${BACK + 2}`)
  await sleep(300)
  const back = await run('window.scrollY')
  check('«Назад» один раз — снова «Как было», на том же месте', place > 0 && back === place, `${place} → ${back}`)

  await openWeek(1)
  const same = await blocks()
  check('«Экран периода»: прошлая неделя — слово в слово та же, что с узла «Линии»', same !== '' && same === lastWeek, same === lastWeek ? '' : `${same}\n${lastWeek}`)
  check('«Экран периода»: пришли с другого экрана — ни одного запроса', github.paths.length === before, `запросов: ${github.paths.length - before}`)

  await go(periodHref('week', '2026-02-30'))
  const wrong = await screen()
  check('«Экран периода»: кривой адрес — фраза и ссылка на «Линию»', has(wrong, 'Такого отрезка нет') && (await run(`document.querySelector('.period-view .stub a')?.getAttribute('href')`)) === '#/', line(wrong, 'Такого'))

  await go(periodHref('week', addDays(DAY, -7 * BACK)))
  const start = github.paths.length
  await send('Page.reload')
  await waitFor(open)
  await sleep(1500)
  const once = github.paths.length - start
  await press('‹ Раньше')
  await sleep(500)
  check('«Экран периода» по прямой ссылке читает один раз', once > 0 && github.paths.length - start === once, `запросов: ${once}, после шага ${github.paths.length - start}`)

  await send('Emulation.clearDeviceMetricsOverride')
  await go('/')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
}

/** Отметить строку в форме связки — по подписи. */
function pick(label) {
  return `[...document.querySelectorAll('label.check')].find((el) => el.innerText.startsWith(${JSON.stringify(label)})).querySelector('input').click();`
}

/**
 * Связки (Р-17…Р-21): завести в «Семье», увидеть на «Экране периода» над
 * приложениями, строку, которой нет в отрезке и нет
 * в срезе вовсе, путь «поправь связку», убранное приложение.
 */
async function bundlesScenario() {
  await go('/family')
  await waitFor(`document.body.innerText.includes('Новая связка')`)
  check('«Семья»: «Связки» — пока нет', /Связки\s*·\s*нет/i.test((await screen()).replace(/ /g, ' ')))

  await act(`byText('button', 'Новая связка').click();`)
  await sleep(300)
  await act(`set(document.querySelector('input[name=bundleName]'), 'Рядом');`)
  await act(pick('Чтение'))
  await act(pick('Выходы к пруду'))
  await act(pick('Улов'))
  await sleep(100)
  await act(`byText('button', 'Сохранить').click();`)
  await sleep(500)
  check('«Семья»: связка заведена', has(await screen(), 'Связка «Рядом» заведена'))

  await act(`byText('button', 'Новая связка').click();`)
  await sleep(300)
  const taken = await act(`
    const box = [...document.querySelectorAll('label.check')].find((el) => el.innerText.startsWith('Чтение'));
    return box.querySelector('input').disabled + ' ' + box.innerText;
  `)
  check('форма: строка из другой связки недоступна (Р-17)', /^true .*в связке «Рядом»/.test(String(taken).replace(/ /g, ' ')), String(taken))
  await act(`byText('button', 'Отмена').click();`)
  await sleep(300)

  // На «Линии» связок нет; на «Экране периода» связка — над приложениями (Р-19, Р-55).
  await go('/')
  await waitFor(`${LINE_READY} && document.body.innerText.includes('Выходы к пруду')`)
  check('«Линия»: связок нет', !has(await screen(), 'Рядом'))
  await openPeriod('thisWeek')
  const order = await act(`
    const blocks = [...document.querySelectorAll('.period-view section.block')];
    const at = (title) => blocks.findIndex((el) => el.querySelector?.('.fold__btn')?.textContent === title);
    return [at('Рядом'), at('Полка')].join(' ');
  `)
  check('«Экран периода»: связка — первой, до приложений', /^0 [1-9]/.test(String(order)), String(order))

  const week = await act(`return fold('Рядом').innerText;`)
  check('связка: оба приложения, у каждого своя свежесть', has(week, 'Полка') && has(week, 'Пруд') && (week.match(/посчитано/g) ?? []).length === 2, week.replace(/\s+/g, ' ').slice(0, 160))
  check('связка: строки хозяев с основанием', has(week, 'Чтение') && has(week, 'Выходы к пруду') && has(week, 'по записям прогулок'))
  check('связка: «Улов» на неделе — «нет в срезе за этот отрезок» (Р-20)', has(week, 'Улов — нет в срезе за этот отрезок'), line(week, 'Улов'))

  await openPeriod('thisMonth')
  const month = await act(`return fold('Рядом').innerText;`)
  check('связка: на месяце — «Улов» с основанием', has(month, 'по записям улова') && !has(month, 'нет в срезе'), line(month, 'Улов'))

  await act(`byText('button', 'Рядом').click();`)
  await sleep(300)
  const brief = (await screen()).replace(/ /g, ' ')
  check('связка свёрнута — у заголовка имена приложений, без чисел', /Рядом\s*·\s*Полка · Пруд/i.test(brief), line(brief, 'Рядом'))
  await act(`byText('button', 'Рядом').click();`)
  await sleep(300)

  // Строка пропала из среза целиком — «поправь связку» ведёт в «Семью» (Р-20, Р-21).
  pond.files = pondFile(false)
  await go('/')
  await waitFor(LINE_READY)
  await openPeriod('thisMonth')
  await waitFor(`document.body.innerText.includes('ни в одном отрезке')`)
  const gone = await act(`return fold('Рядом').innerText;`)
  check('связка: строки нет ни в одном отрезке — сказано и «поправь связку»', has(gone, 'этой строки нет ни в одном отрезке') && has(gone, 'поправь связку'), line(gone, 'ни в одном'))
  const fix = await run(`[...document.querySelectorAll('a')].find((a) => a.textContent === 'поправь связку')?.getAttribute('href') ?? ''`)
  check('«поправь связку» — на связку в «Семье»', /^#\/family\?bundle=/.test(String(fix)), String(fix))
  await act(`[...document.querySelectorAll('a')].find((a) => a.textContent === 'поправь связку').click();`)
  await waitFor(`document.querySelector('input[name=bundleName]')`)
  const form = await screen()
  check('«Семья»: пришли ссылкой — форма связки открыта', (await run(`document.querySelector('input[name=bundleName]').value`)) === 'Рядом')
  check('форма: пропавшая строка помечена', has(form, 'нет в последнем срезе'), line(form, 'нет в последнем'))
  await act(`byText('button', 'Отмена').click();`)
  await sleep(300)

  // Приложение убрано: на «Экране периода» его строк нет, в форме — «приложение убрано» (Р-20).
  await act(`window.confirm = () => true; [...fold('Пруд').querySelectorAll('button')].find((el) => el.textContent === 'Убрать').click();`)
  await sleep(500)
  await act(`[...fold('Рядом').querySelectorAll('button')].find((el) => el.textContent === 'Поправить').click();`)
  await sleep(300)
  const removed = await screen()
  check('форма: строки убранного приложения — отдельно, с пометкой', has(removed, 'Убранные из') && has(removed, 'приложение убрано'), line(removed, 'убран'))
  await act(`byText('button', 'Отмена').click();`)
  await sleep(300)
  await openPeriod('thisMonth')
  const after = await act(`return fold('Рядом').innerText;`)
  check('«Экран периода»: у убранного приложения в связке строк нет', has(after, 'Чтение') && !has(after, 'Пруд') && !has(after, 'Выходы'), after.replace(/\s+/g, ' ').slice(0, 120))
  await go('/')
  await waitFor(`${LINE_READY} && !document.body.innerText.includes('Пруд')`)
  check('«Линия»: убранного приложения нет', !has(await screen(), 'Пруд'))
}

/**
 * Набранное не пропадает молча (Р-57, Я-64 ядра): приложение, связка, свой
 * вопрос для ИИ и название спрашивают на «Назад», вкладку, соседнюю форму
 * и тап по заголовку блока; записанное и чистое — нет. В конце имена, связка,
 * название и файлы «Полки» — как были: следующие проверки их сверяют.
 */
async function unsavedScenario() {
  const asked = () => run(`Boolean(document.querySelector('dialog.leave[open]'))`)
  const hash = () => run('location.hash')
  const value = (name) => run(`document.querySelector('[name="${name}"]')?.value ?? null`)
  const type = async (name, text) => {
    await act(`set(document.querySelector('[name="${name}"]'), ${JSON.stringify(text)});`)
    await sleep(200)
  }
  const answer = async (label) => {
    await act(`byText('dialog.leave button', ${JSON.stringify(label)}).click();`)
    await sleep(700)
  }
  const back = async () => {
    await run('history.back()')
    await sleep(700)
  }
  /** Вкладка нижней панели — так уходит человек; адрес под ней остаётся «откуда пришёл». */
  const tab = async (href) => {
    await act(`document.querySelector('nav.tabs a[href="${href}"]').click();`)
    await sleep(700)
  }
  /** Кнопка формы, в которой стоит поле: «Отмена» и «Сохранить» на экране не одни. */
  const press = async (name, label) => {
    await act(`[...document.querySelector('[name="${name}"]').closest('form').querySelectorAll('button')].find((el) => el.textContent === ${JSON.stringify(label)}).click();`)
    await sleep(500)
  }
  const button = async (label) => {
    await act(`byText('button', ${JSON.stringify(label)}).click();`)
    await sleep(400)
  }
  const edit = async (title) => {
    await act(`[...fold(${JSON.stringify(title)}).querySelectorAll('button')].find((el) => el.textContent === 'Поправить').click();`)
    await sleep(400)
  }
  /** В чьём блоке открыта форма с этим полем. */
  const formIn = (title, name) => act(`return Boolean(fold(${JSON.stringify(title)})?.querySelector('[name="${name}"]'));`)
  /** «Назад» с набранным: вопрос, «Остаться» — набранное цело, экран тот же. */
  const holds = async (what, name, text) => {
    const at = await hash()
    await back()
    const question = await asked()
    await answer('Остаться')
    const kept = await value(name)
    check(`${what}: «Назад» спрашивает, «Остаться» — набранное на месте`, question === true && (await asked()) === false && kept === text && (await hash()) === at, `вопрос: ${question}, в поле: ${kept}`)
  }
  /** «Назад» без несохранённого: вопроса нет, экран — откуда пришёл. */
  const leaves = async (what) => {
    await back()
    const question = await asked()
    const at = await hash()
    check(`${what}: «Назад» без вопроса, экран прежний`, question === false && at === '#/', `вопрос: ${question}, адрес: ${at}`)
  }

  // ── Приложение: новое — «Назад» и вкладка; правка — запись.
  await tab('#/family')
  await button('Добавить приложение')
  await type('name', 'Черновик')
  await holds('новое приложение', 'name', 'Черновик')
  await tab('#/')
  check('вкладка поверх набранного — вопрос', (await asked()) === true && (await hash()) === '#/family')
  await answer('Уйти без сохранения')
  check('«Уйти без сохранения» — ушёл', (await asked()) === false && (await hash()) === '#/', String(await hash()))
  await tab('#/family')
  check('ушёл без сохранения — приложения нет', !has(await screen(), 'Черновик') && (await value('name')) === null)
  await edit('Грядка')
  await type('name', 'Грядка в тени')
  await holds('правка приложения', 'name', 'Грядка в тени')
  await press('name', 'Сохранить')
  check('правка приложения записалась', has(await screen(), '«Грядка в тени» поправлено'))
  await leaves('приложение записано')
  await tab('#/family')
  await edit('Грядка в тени')
  await type('name', 'Грядка')
  await press('name', 'Сохранить')

  // ── Соседняя форма закрывает эту: спрашивает только набранная.
  await edit('Полка')
  await edit('Грядка')
  check('«Поправить» у соседа, форма чистая — сразу соседняя', (await asked()) === false && (await formIn('Грядка', 'name')) === true)
  await type('name', 'Грядка в тени')
  await edit('Полка')
  check('«Поправить» у соседа, набрано — вопрос', (await asked()) === true)
  await answer('Остаться')
  check('«Поправить» у соседа: «Остаться» — та же форма', (await formIn('Грядка', 'name')) === true && (await value('name')) === 'Грядка в тени')
  await button('Добавить приложение')
  check('«Добавить приложение» поверх набранной правки — вопрос', (await asked()) === true)
  await answer('Уйти без сохранения')
  check('«Уйти без сохранения» — открыта новая, пустая', (await value('name')) === '' && (await formIn('Грядка', 'name')) === false)
  await type('name', 'Черновик')
  await press('name', 'Отмена')
  check('«Отмена» — без вопроса', (await asked()) === false && (await value('name')) === null)

  // ── Тап по заголовку блока с набранным.
  await edit('Полка')
  await type('name', 'Полка у окна')
  await button('Полка')
  check('заголовок блока с набранной правкой — вопрос', (await asked()) === true)
  await answer('Остаться')
  check('заголовок блока: «Остаться» — набранное на месте', (await value('name')) === 'Полка у окна')
  await button('Полка')
  await answer('Уйти без сохранения')
  check('заголовок блока: «Уйти без сохранения» — форма прежняя, блок раскрыт', (await value('name')) === 'Полка' && (await formIn('Полка', 'name')) === true, String(await value('name')))

  // ── Связка набрана, форма приложения чистая — соседнее приложение без вопроса.
  await button('Новая связка')
  await type('bundleName', 'Черновик связки')
  await edit('Грядка')
  check('набрана связка, форма приложения чистая — без вопроса', (await asked()) === false && (await formIn('Грядка', 'name')) === true && (await value('bundleName')) === 'Черновик связки')
  await press('name', 'Отмена')
  await button('Связки')
  check('заголовок «Связок» с новой связкой — вопрос', (await asked()) === true)
  await answer('Остаться')
  check('заголовок «Связок»: «Остаться» — набранное на месте', (await value('bundleName')) === 'Черновик связки')
  await edit('Рядом')
  check('«Поправить» у связки поверх набранной новой — вопрос', (await asked()) === true)
  await answer('Уйти без сохранения')
  check('связка: «Уйти без сохранения» — открыта соседняя', (await value('bundleName')) === 'Рядом' && (await formIn('Рядом', 'bundleName')) === true, String(await value('bundleName')))

  // ── Связка: флажок и запись.
  await act(pick('Чтение'))
  await sleep(200)
  await holds('связка, флажок снят', 'bundleName', 'Рядом')
  const box = `[...document.querySelectorAll('label.check')].find((el) => el.innerText.startsWith('Чтение')).querySelector('input').checked`
  check('связка: «Остаться» — флажок по-прежнему снят', (await run(box)) === false)
  await act(pick('Чтение'))
  await sleep(200)
  await leaves('связка, флажок снял и вернул')
  await tab('#/family')
  await edit('Рядом')
  await type('bundleName', 'Рядом и вместе')
  await holds('связка', 'bundleName', 'Рядом и вместе')
  await press('bundleName', 'Сохранить')
  check('связка записалась', has(await screen(), 'Связка «Рядом и вместе» поправлена'))
  await leaves('связка записана')
  await tab('#/family')
  await edit('Рядом и вместе')
  await type('bundleName', 'Рядом')
  await press('bundleName', 'Сохранить')
  await tab('#/')

  // ── Свой вопрос для ИИ. Буфер — подставной: не дался — вопрос держится. Записи «Полки» — на время.
  const files = shelf.files
  shelf.files = { ...files, ...SHELF_RECORDS }
  const clipboard = (works) => run(`navigator.clipboard.writeText = () => (${works} ? Promise.resolve() : Promise.reject(new Error('нельзя'))); true`)
  const canCopy = `byText('button', 'Скопировать')?.disabled === false`
  const copied = async () => {
    for (let i = 0; i < 40 && (await act(`return ${canCopy};`)) !== true; i++) await sleep(250)
    await button('Скопировать')
  }
  await go(askHref('year'))
  await waitFor(`document.querySelector('.ask .chip')`)
  await button('Свой вопрос')
  await type('ai-question', 'Что я читал весной?')
  await holds('свой вопрос для ИИ', 'ai-question', 'Что я читал весной?')
  await clipboard(false)
  await copied()
  check('свой вопрос: буфер не дался — сказано', has(await screen(), 'Скопировать не вышло'))
  await holds('свой вопрос, буфер не дался', 'ai-question', 'Что я читал весной?')
  await clipboard(true)
  await button('Итог года')
  await copied()
  check('готовый вопрос скопирован', has(await screen(), 'Скопировано'))
  await button('Свой вопрос')
  await holds('скопирован готовый вопрос, а свой набран', 'ai-question', 'Что я читал весной?')
  await copied()
  check('свой вопрос скопирован', has(await screen(), 'Скопировано'))
  await leaves('свой вопрос скопирован')
  await run(`delete navigator.clipboard.writeText`)
  shelf.files = files

  // ── Название: сравнивается с записанным. Раздел «Название» раскрыт раньше.
  const settings = async () => {
    await act(`document.querySelector('a.gear[href="#/settings"]').click();`)
    await sleep(700)
  }
  await settings()
  await type('title', 'Моя неделя')
  await holds('название', 'title', 'Моя неделя')
  await press('title', 'Сохранить')
  check('название записалось', (await run('document.title')) === 'Моя неделя')
  await leaves('название записано')
  await settings()
  await press('title', 'Как было')
  await holds('«Как было» без «Сохранить»', 'title', DEFAULT_TITLE)
  await type('title', '')
  await press('title', 'Сохранить')
  check('пустое название — имя по умолчанию', (await run('document.title')) === DEFAULT_TITLE)
  await leaves('пустое название записано при своём')
  await waitFor(`!document.querySelector('.refresh button').disabled`)
}

/** Запись в хранилище приложения мимо экрана — как из соседнего окна; `body` получает `store` и отдаёт запрос. */
const inStore = (store, body) => run(`new Promise((done, fail) => {
  const open = indexedDB.open(${JSON.stringify(config.dbName)});
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(${JSON.stringify(store)}, 'readwrite');
    const ask = ((store) => ${body})(tx.objectStore(${JSON.stringify(store)}));
    tx.oncomplete = () => { open.result.close(); done(ask.result); };
    tx.onerror = () => fail(tx.error);
  };
})`)

/**
 * Отмеченное и скрытое не пропадает (Р-59): строка связки, ушедшая из среза
 * или вместе с приложением, — в форме и в записи; сбой записи назван, набранное
 * на месте; отметка «скрыто» из соседнего окна цела после «Скрыть» здесь.
 */
async function keptScenario() {
  const POOL = 'Пруд рядом'
  const NAME = 'Улов отдельно'
  const inBlock = async (title, label) => {
    await act(`[...fold(${JSON.stringify(title)}).querySelectorAll('button')].find((el) => el.textContent === ${JSON.stringify(label)}).click();`)
    await sleep(400)
  }
  const save = async () => {
    await act(`document.querySelector('form.form button[type=submit]').click();`)
    await sleep(500)
  }
  /** База не пишет, пока не вернут: место кончилось. */
  const writes = (works) =>
    run(works ? `IDBObjectStore.prototype.put = window.realPut; true` : `window.realPut = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new Error('места нет') }; true`)
  /** Строка формы с этой подписью: текст и стоит ли флажок. */
  const option = async (label) =>
    String(await act(`
      const box = [...document.querySelectorAll('label.check')].find((el) => el.innerText.startsWith(${JSON.stringify(label)}));
      return box ? box.querySelector('input').checked + ' ' + box.innerText : 'строки нет';
    `)).replace(/ /g, ' ')
  const keys = async () => (await inStore('bundles', 'store.getAll()')).find((bundle) => bundle.name === NAME)?.rows.map((each) => each.key).sort().join(' ')

  // ── Связка: срез без отмеченной строки пришёл, пока форма открыта.
  await go('/family')
  await addApp(POOL, POND, 'https://example.org/pool/')
  await waitFor(`document.body.innerText.includes('${POOL}')`)
  await sleep(1000)
  await act(`byText('button', 'Новая связка').click();`)
  await sleep(300)
  await act(`set(document.querySelector('input[name=bundleName]'), ${JSON.stringify(NAME)});`)
  await act(pick('Улов'))
  await sleep(200)
  pond.files = pondFile(false)
  await shiftClock(2 * 60 * 60_000)
  await comeBack()
  await waitFor(`document.querySelector('form.form').innerText.includes('нет в последнем срезе')`)
  const lost = await option('Улов')
  check('форма связки: отмеченная строка ушла из среза — осталась, отмечена, с пометкой', /^true Улов · нет в последнем срезе/.test(lost), lost)

  await writes(false)
  await save()
  const refused = await act(`return document.querySelector('form.form .error')?.innerText ?? '';`)
  check('связка не записалась — сказано в форме, набранное на месте', has(refused, 'не записалось') && (await run(`document.querySelector('input[name=bundleName]').value`)) === NAME && (await option('Улов')).startsWith('true'), refused)
  await writes(true)
  await save()
  check('связка записана вместе с ушедшей строкой', has(await screen(), `Связка «${NAME}» заведена`) && (await keys()) === 'pond.fish', String(await keys()))

  // ── Приложение: сбой «Убрать» и формы; потом убрано, пока открыта форма связки.
  await run('window.confirm = () => true')
  await writes(false)
  await inBlock(POOL, 'Убрать')
  check('«Убрать» приложение не вышло — сказано в его блоке', has(await act(`return fold(${JSON.stringify(POOL)}).innerText;`), 'не записалось'))
  await inBlock(NAME, 'Убрать')
  check('«Убрать» связку не вышло — сказано в её блоке', has(await act(`return fold(${JSON.stringify(NAME)}).innerText;`), 'не записалось'))
  await inBlock('Грядка', 'Поправить')
  await act(`set(document.querySelector('input[name=name]'), 'Грядка в тени');`)
  await sleep(100)
  await save()
  check('приложение не записалось — сказано в форме, набранное на месте', has(await act(`return document.querySelector('form.form .error')?.innerText ?? '';`), 'не записалось') && (await run(`document.querySelector('input[name=name]').value`)) === 'Грядка в тени')
  await writes(true)
  await inBlock('Грядка', 'Отмена')

  await inBlock(NAME, 'Поправить')
  await act(pick('Выходы к пруду'))
  await sleep(200)
  await inBlock(POOL, 'Убрать')
  // «Улова» нет уже и в архиве: сегодняшний срез лёг поверх прежнего — вместо подписи ключ (Р-20).
  const [visits, fish] = [await option('Выходы к пруду'), await option('pond.fish')]
  check('форма связки: приложение убрали — отмеченное осталось с пометкой', [visits, fish].every((each) => each.startsWith('true') && has(each, 'приложение убрано')), `${visits} | ${fish}`)
  await save()
  check('связка записана со строками убранного приложения', (await keys()) === 'pond.fish pond.visits', String(await keys()))

  // ── «Скрыть» в двух окнах: соседнее — записью в базу мимо экрана.
  await shiftClock(0)
  const files = shelf.files
  const at = new Date().toISOString()
  const WORDS = ['здесь', 'в соседнем окне', 'потом в соседнем']
  const file = errorsFile('01JPHONE', { device: 'Android, Chrome', built: at, errors: WORDS.map((word) => ({ at, first: at, count: 1, message: `Error: скрыта ${word}`, where: '#/', built: at })) })
  shelf.files = { ...files, [file.path]: file.content }
  const marks = gatherErrors([{ id: file.path, file: parseErrors(file.content) }], Date.now())
  const markOf = (word) => marks.find(({ message }) => message.endsWith(`скрыта ${word}`)).marks
  const hidden = async () => (await inStore('settings', `store.get('errorsHidden')`))?.value?.[SHELF_ID] ?? []
  const neighbour = async (...words) => {
    const value = { [SHELF_ID]: [...(await hidden()), ...words.flatMap(markOf)] }
    await inStore('settings', `store.put(${JSON.stringify({ key: 'errorsHidden', value })})`)
  }
  const block = async () => (await act(`return fold(${JSON.stringify(ERRORS_TITLE)})?.innerText ?? null;`)) ?? 'блока нет'

  await go('/')
  await lineSettled()
  await waitFor(`document.body.innerText.includes(${JSON.stringify(ERRORS_TITLE)})`)
  await act(`byText('button', ${JSON.stringify(ERRORS_TITLE)}).click();`)
  await sleep(300)
  const all = await block()
  check('«Ошибки приложений»: видны все три', WORDS.every((word) => has(all, `скрыта ${word}`)), all.split('\n')[0])
  await neighbour(WORDS[1])
  await act(`[...fold(${JSON.stringify(ERRORS_TITLE)}).querySelectorAll('.errors__list > *')].find((el) => el.innerText.includes(${JSON.stringify(`скрыта ${WORDS[0]}`)})).querySelectorAll('button').forEach((el) => { if (el.textContent === 'Скрыть') el.click(); });`)
  await sleep(500)
  const kept = await hidden()
  const rest = await block()
  check('«Скрыть» здесь не стирает скрытое в соседнем окне', WORDS.slice(0, 2).every((word) => markOf(word).every((mark) => kept.includes(mark))) && !has(rest, `скрыта ${WORDS[1]}`) && has(rest, `скрыта ${WORDS[2]}`), rest.replace(/\n/g, ' '))
  await neighbour(WORDS[2])
  await run(`window.dispatchEvent(new Event('focus'))`)
  await sleep(500)
  check('вернулся в окно — скрытое в соседнем скрыто и здесь', (await block()) === 'блока нет')
  await send('Page.reload')
  await sleep(1500)
  await lineSettled()
  check('после перезагрузки скрыты все', (await block()) === 'блока нет' && (await hidden()).length === WORDS.length, `отметок: ${(await hidden()).length}`)
  shelf.files = files
}

/**
 * Два окна (Р-60, Я-68 ядра): «Сохранить» в приложении и связке пишет только
 * изменённое поверх свежей записи; одно поле в двух окнах — осталось набранное,
 * и об этом сказано; убранное рядом не воскресает и набранного не уносит.
 * Соседнее окно — вторая вкладка: правка доходит сюда так же, как у человека.
 */
async function twoWindowsScenario() {
  const SAID = 'Записано. Пока форма была открыта'
  const LOST = 'эту запись удалили'
  const { there, close } = await neighbourTab('#/family', `document.body.innerText.includes('Новая связка')`)

  const inBlock = async (title, label) => {
    await act(`[...fold(${JSON.stringify(title)}).querySelectorAll('button')].find((el) => el.textContent === ${JSON.stringify(label)}).click();`)
    await sleep(400)
  }
  const type = async (name, text) => {
    await act(`set(document.querySelector('[name="${name}"]'), ${JSON.stringify(text)});`)
    await sleep(200)
  }
  const value = (name) => run(`document.querySelector('[name="${name}"]')?.value ?? null`)
  const press = async (label) => {
    await act(`[...document.querySelectorAll('form.form button')].find((el) => el.textContent === ${JSON.stringify(label)}).click();`)
    await sleep(500)
  }
  const flip = async (label) => {
    await act(pick(label))
    await sleep(200)
  }
  /** Что говорит форма: ответ на «Сохранить» и отказ проверки. */
  const said = async () => String(await act(`return [...document.querySelectorAll('form.form [role=alert], form.form ul.error')].map((el) => el.innerText).join(' ');`)).replace(/\s+/g, ' ')
  const hasBlock = (title) => act(`return Boolean(fold(${JSON.stringify(title)}));`)
  const record = (store, id) => inStore(store, `store.get(${JSON.stringify(id)})`)
  const live = async (store) => (await inStore(store, 'store.getAll()')).filter((each) => !each.deleted).length
  /** Правка в соседнем окне: поля и флажки — и «Сохранить»; сюда она приходит сама. */
  const editThere = async (title, fields, flips = []) => {
    await there(async () => {
      await inBlock(title, 'Поправить')
      for (const [name, text] of Object.entries(fields)) await type(name, text)
      for (const label of flips) await flip(label)
      await press('Сохранить')
    })
    await sleep(300)
  }
  const dropThere = async (title) => {
    await there(async () => {
      await run('window.confirm = () => true')
      await inBlock(title, 'Убрать')
    })
    await sleep(500)
  }

  await go('/family')
  await waitFor(`document.body.innerText.includes('Новая связка')`)

  // ── Приложение: разные поля — целы оба; без правки — запись та же.
  await inBlock('Полка', 'Поправить')
  await type('name', 'Полка у окна')
  await editThere('Полка', { site: 'https://example.org/moved/' })
  await press('Сохранить')
  let app = await record('apps', SHELF_ID)
  check('приложение в двух окнах: там сайт, здесь имя — в базе оба', app.name === 'Полка у окна' && app.site === 'https://example.org/moved/', `${app.name}, ${app.site}`)
  check('приложение записано без помех — форма закрылась', has(await screen(), '«Полка у окна» поправлено') && (await value('name')) === null)

  await inBlock('Полка у окна', 'Поправить')
  await editThere('Полка у окна', { order: '1,5' })
  const before = await record('apps', SHELF_ID)
  await press('Сохранить')
  app = await record('apps', SHELF_ID)
  check('«Сохранить» без правки — чужой порядок цел, время прежнее', app.order === 1.5 && app.updatedAt === before.updatedAt, `${app.order}, ${app.updatedAt}`)

  // ── Одно поле: осталось набранное, сказано; возврат к прежнему — тоже правка.
  await inBlock('Полка у окна', 'Поправить')
  await editThere('Полка у окна', { name: 'Полка там', site: 'https://example.org/again/' })
  await type('name', 'Полка здесь')
  await press('Сохранить')
  app = await record('apps', SHELF_ID)
  const over = await said()
  check('одно поле в двух окнах: осталось набранное здесь, форма говорит какое', app.name === 'Полка здесь' && over.includes(SAID) && over.includes('изменили и это: имя.'), over)
  await type('name', 'Полка у окна')
  await press('Сохранить')
  app = await record('apps', SHELF_ID)
  check('после ответа вернул прежнее имя — записалось, чужой сайт цел', app.name === 'Полка у окна' && app.site === 'https://example.org/again/' && (await value('name')) === null, `${app.name}, ${app.site}`)

  // ── Убрали там: набрано — форма на месте и спрашивает; не набрано — закрылась.
  const BED_ID = seedId(2)
  const apps = await live('apps')
  await inBlock('Грядка', 'Поправить')
  await type('name', 'Грядка в тени')
  await dropThere('Грядка')
  check('приложение убрали там, здесь набрано — форма на месте', (await hasBlock('Грядка')) === true && (await value('name')) === 'Грядка в тени')
  await press('Сохранить')
  check('«Сохранить» убранное: форма спрашивает, в базе оно убрано', (await said()).includes(LOST) && (await value('name')) === 'Грядка в тени' && (await record('apps', BED_ID)).deleted === true, await said())
  await press('Вернуть с моей правкой')
  app = await record('apps', BED_ID)
  check('«Вернуть с моей правкой» — та же запись, второй нет', !app.deleted && app.name === 'Грядка в тени' && (await live('apps')) === apps && (await hasBlock('Грядка в тени')) === true, `${app.name}, живых ${await live('apps')}`)

  await inBlock('Грядка в тени', 'Поправить')
  await type('name', 'Грядка')
  await dropThere('Грядка в тени')
  await press('Сохранить')
  await press('Оставить удалённой')
  check('«Оставить удалённой» — формы и блока нет, запись убрана', (await value('name')) === null && (await hasBlock('Грядка в тени')) === false && (await record('apps', BED_ID)).deleted === true)

  await inBlock('Опечатка в имени', 'Поправить')
  await dropThere('Опечатка в имени')
  check('приложение убрали там, здесь не набрано — форма закрылась', (await value('name')) === null && (await hasBlock('Опечатка в имени')) === false)

  // ── Связка: там имя, здесь строка; потом строки в обоих.
  const BUNDLE_ID = seedId(7)
  const keys = (bundle) => bundle.rows.map((each) => each.key).join(' ')
  await inBlock('Рядом', 'Поправить')
  await flip('Чтение')
  await editThere('Рядом', { bundleName: 'Рядом и вместе' })
  await press('Сохранить')
  let bundle = await record('bundles', BUNDLE_ID)
  check('связка в двух окнах: там имя, здесь строка — в базе оба', bundle.name === 'Рядом и вместе' && keys(bundle) === 'pond.visits pond.fish', `${bundle.name}: ${keys(bundle)}`)

  await inBlock('Рядом и вместе', 'Поправить')
  await editThere('Рядом и вместе', { bundleOrder: '4' }, ['Чтение'])
  await type('bundleName', 'Рядом')
  await press('Сохранить')
  bundle = await record('bundles', BUNDLE_ID)
  check('связка: там строка и порядок, здесь имя — целы все три', bundle.name === 'Рядом' && bundle.order === 4 && keys(bundle) === 'pond.visits pond.fish reading', `${bundle.name}, ${bundle.order}: ${keys(bundle)}`)

  await inBlock('Рядом', 'Поправить')
  await flip('Чтение')
  await editThere('Рядом', {}, ['pond.fish'])
  await press('Сохранить')
  bundle = await record('bundles', BUNDLE_ID)
  check('строки связки в двух окнах — остался выбор отсюда, сказано', keys(bundle) === 'pond.visits pond.fish' && (await said()).includes('изменили и это: строки.'), `${keys(bundle)}: ${await said()}`)
  await act(`byText('button', 'Новая связка').click();`)
  await sleep(400)
  check('ответ на экране, а набранное записано — соседняя форма без вопроса', (await run(`Boolean(document.querySelector('dialog.leave[open]'))`)) === false && (await value('bundleName')) === '')
  await press('Отмена')

  // ── Строку заняла связка из соседнего окна — отказ проверки.
  await inBlock('Рядом', 'Поправить')
  await flip('Чтение')
  await there(async () => {
    await act(`byText('button', 'Новая связка').click();`)
    await sleep(300)
    await type('bundleName', 'Соседняя')
    await flip('Чтение')
    await press('Сохранить')
  })
  await press('Сохранить')
  check('строку тем временем заняли — отказ, запись прежняя', (await said()).includes('Строка уже в связке «Соседняя»') && keys(await record('bundles', BUNDLE_ID)) === 'pond.visits pond.fish', await said())
  await press('Отмена')

  // ── Связку убрали там: и та, к которой пришли ссылкой, остаётся с набранным.
  await go(`/family?bundle=${BUNDLE_ID}`)
  await waitFor(`document.querySelector('[name=bundleName]')`)
  await type('bundleName', 'Рядом у воды')
  await dropThere('Рядом')
  check('связку убрали там, здесь набрано — форма на месте', (await value('bundleName')) === 'Рядом у воды')
  await press('Сохранить')
  check('«Сохранить» убранную связку: форма спрашивает, в базе она убрана', (await said()).includes(LOST) && (await record('bundles', BUNDLE_ID)).deleted === true, await said())
  await press('Вернуть с моей правкой')
  bundle = await record('bundles', BUNDLE_ID)
  check('связка вернулась с правкой, строки целы', !bundle.deleted && bundle.name === 'Рядом у воды' && keys(bundle) === 'pond.visits pond.fish', `${bundle.name}: ${keys(bundle)}`)
  await inBlock('Рядом у воды', 'Поправить')
  await dropThere('Рядом у воды')
  check('связку убрали там, здесь не набрано — форма закрылась', (await value('bundleName')) === null && (await hasBlock('Рядом у воды')) === false)

  // ── Последнее приложение убрали там: набранное в связке остаётся.
  await inBlock('Соседняя', 'Поправить')
  await type('bundleName', 'Соседняя полка')
  await dropThere('Полка у окна')
  check('приложений не осталось, в связке набрано — форма на месте', (await live('apps')) === 0 && (await value('bundleName')) === 'Соседняя полка', `живых ${await live('apps')}`)
  await press('Сохранить')
  check('и записывается', (await inStore('bundles', 'store.getAll()')).some((each) => !each.deleted && each.name === 'Соседняя полка'))
  await close()
}

/**
 * «Итоги ИИ» (Р-61): отдал файл — сохранил ответ — нашёл, открыл, удалил.
 * Повтор не задваивается, разметка видна буквами и ничего не исполняет,
 * набранное держит уход, стёртое стёрто и в базе; 320 px — без прокрутки вбок.
 * Выбор приложений — какой оставил `askAiScenario`: «Полка» снята, «Кошелёк» включён.
 */
async function answersScenario() {
  const TEXT = [
    '# **Мой год** — итог',
    '',
    '<script>window.hacked = 1</script>',
    '<img src="x" onerror="window.hacked = 2">',
    '| Месяц | Выходы | Книги | Минуты | Заметка о месяце |',
    `Подробно: https://example.org/${'a'.repeat(300)}`,
  ].join('\n')
  const hash = () => run('location.hash')
  const asked = () => run(`Boolean(document.querySelector('dialog.leave[open]'))`)
  const button = async (label) => {
    await act(`byText('button', ${JSON.stringify(label)}).click();`)
    await sleep(500)
  }
  const back = async () => {
    await run('history.back()')
    await sleep(700)
  }
  const type = async (name, text) => {
    await act(`set(document.querySelector('[name="${name}"]'), ${JSON.stringify(text)});`)
    await sleep(200)
  }
  const value = (name) => run(`document.querySelector('[name="${name}"]')?.value ?? null`)
  const records = () => inStore('answers', 'store.getAll()')
  const last = async () => (await inStore('settings', `store.get('askLast')`))?.value ?? null
  const items = () => run(`document.querySelectorAll('.answers__item').length`)
  const clipboard = (works) => run(`navigator.clipboard.writeText = (text) => { window.copied = text; return ${works} ? Promise.resolve() : Promise.reject(new Error('нельзя')) }; true`)
  /** Файл в поле — как выбранный человеком. */
  const pickFile = async (name, bytes) => {
    await run(`(() => {
      const input = document.querySelector('.answers input[type=file]');
      const chosen = new DataTransfer();
      chosen.items.add(new File([new Uint8Array(${JSON.stringify(bytes)})], ${JSON.stringify(name)}));
      input.files = chosen.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)
    await sleep(400)
  }

  // ── Файл отдан — период, вопрос и прочитанные приложения помнит устройство.
  await inStore('settings', `store.delete('askLast')`)
  await go(askHref('year'))
  await waitFor(`[...document.querySelectorAll('.ask button')].find((el) => el.textContent === 'Скопировать')?.disabled === false`)
  check('«Спросить ИИ»: итогов нет — ссылки на них нет', !has(await screen(), 'Итоги ИИ'))
  await clipboard(false)
  await button('Скопировать')
  check('буфер не дался — о файле не помнится', (await last()) === null)
  await clipboard(true)
  await button('Скопировать')
  const given = await last()
  const names = new Map((await inStore('apps', 'store.getAll()')).map((app) => [app.id, app.name]))
  const apps = (given?.apps ?? []).map((id) => names.get(id)).sort().join(', ')
  check('скопировал — помнятся период, вопрос и прочитанные приложения', given?.from === `${ASK_YEAR}-01-01` && given.to === `${ASK_YEAR}-12-31` && given.day === DAY && given.question === 'Итог года' && apps === 'Грядка, Кошелёк', `${JSON.stringify(given)}: ${apps}`)

  await act(`byText('.ask a', 'Сохранить ответ ИИ').click();`)
  await sleep(700)
  const form = await screen()
  check('«Сохранить ответ ИИ» — на экран итогов, период и вопрос подставлены', (await hash()) === `#${ANSWERS_PATH}` && has(form, `01.01–31.12.${ASK_YEAR}`) && has(form, '«Итог года»') && (await value('answer-day')) === null, line(form, 'К файлу'))
  check('итогов нет — «Пока ни одного»; пустое не сохранить', has(form, 'Пока ни одного') && (await act(`return byText('button', 'Сохранить').disabled;`)) === true)
  await type('answer-text', '  \n ')
  check('одни пробелы — «Сохранить» неактивна', (await act(`return byText('button', 'Сохранить').disabled;`)) === true)

  // ── Набранное держит уход; записанное — нет.
  await type('answer-text', TEXT)
  await back()
  check('«Назад» с вставленным ответом — вопрос', (await asked()) === true)
  await act(`byText('dialog.leave button', 'Остаться').click();`)
  await sleep(700)
  check('«Остаться» — вставленное на месте', (await value('answer-text')) === TEXT && (await hash()) === `#${ANSWERS_PATH}`)
  await run(`window.realPut = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new DOMException('места нет', 'QuotaExceededError') }; true`)
  await button('Сохранить')
  check('не записалось — сказано в форме, вставленное на месте', has(await act(`return document.querySelector('.answers form .error')?.innerText ?? '';`), 'не записалось') && (await value('answer-text')) === TEXT)
  await run(`IDBObjectStore.prototype.put = window.realPut; true`)
  await act(`byText('button', 'Сохранить').click(); byText('button', 'Сохранить').click();`)
  await sleep(700)
  let lying = await records()
  check('двойной тап — одна запись, текст как вставлен', lying.length === 1 && lying[0].text === TEXT && lying[0].id === (await blobSha(TEXT)) && lying[0].question === 'Итог года' && lying[0].apps?.length === 2, `записей: ${lying.length}`)
  const shown = await act(`return document.querySelector('.answers__item')?.innerText ?? '';`)
  check('список: день, период, вопрос и начало без знаков разметки', (await items()) === 1 && has(shown, `за 01.01–31.12.${ASK_YEAR}`) && has(shown, 'Итог года') && has(shown, 'Мой год — итог') && !shown.includes('*'), shown.replace(/\n/g, ' | '))
  check('после «Сохранить» форма пуста', (await value('answer-text')) === '')

  await type('answer-text', `\n${TEXT}\n`)
  await button('Сохранить')
  const said = await act(`return document.querySelector('.answers form [role=status]')?.innerText ?? '';`)
  check('повтор — «уже сохранён», второй записи нет', has(said, 'Этот ответ уже сохранён') && (await records()).length === 1, said)

  // ── Открыть: разметка видна буквами и ничего не исполнила.
  await act(`document.querySelector('.answers form [role=status] a').click();`)
  await sleep(700)
  const text = await run(`document.querySelector('.answers__text')?.textContent ?? null`)
  const inside = await run(`document.querySelector('.answers__text')?.childElementCount`)
  check('ссылка на сохранённый открывает его без вопроса; разметка — буквами, ничего не исполнено', (await asked()) === false && text === TEXT && inside === 0 && (await run('window.hacked ?? null')) === null, `элементов внутри: ${inside}`)
  await clipboard(true)
  await button('Скопировать')
  check('«Скопировать» — ровно сохранённое', (await run('window.copied')) === TEXT)
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  const sideways = `document.documentElement.scrollWidth - document.documentElement.clientWidth`
  const overItem = await run(sideways)
  await back()
  check('«Назад» — к списку', (await hash()) === `#${ANSWERS_PATH}` && (await items()) === 1, String(await hash()))
  const overList = await run(sideways)
  await button('Поправить')
  const overForm = await run(sideways)
  check('320 px: ответ, список и раскрытая форма — прокрутки вбок нет', overItem === 0 && overList === 0 && overForm === 0, `лишних px: ${overItem}, ${overList}, ${overForm}`)
  await send('Emulation.clearDeviceMetricsOverride')

  // ── Поля: подставленное — не набранное, поправленное — набранное; причина у поля.
  await back()
  check('одни подставленные поля — «Назад» без вопроса', (await asked()) === false && (await hash()) !== `#${ANSWERS_PATH}`, String(await hash()))
  await go(ANSWERS_PATH)
  await button('Это ответ на другой файл')
  check('«Это ответ на другой файл» — сегодня, 30 дней, вопрос пуст', (await value('answer-day')) === DAY && (await value('answer-from')) === addDays(DAY, -29) && (await value('answer-to')) === DAY && (await value('answer-question')) === '')
  const LONG = 'я'.repeat(100_000)
  await type('answer-text', LONG)
  await type('answer-from', addDays(DAY, 1))
  await button('Сохранить')
  check('«С» позже «По» — причина у поля, не записано', has(await screen(), 'Начало позже конца') && (await records()).length === 1)
  await type('answer-from', '1999-12-31')
  await type('answer-question', 'Как я читал на неделе?')
  await button('Сохранить')
  check('странный год — вопрос до записи (Р-63)', has(await screen(), 'Проверь год: «С» — 31.12.1999.') && (await records()).length === 1, line(await screen(), 'Проверь год'))
  await button('Исправить')
  check('«Исправить» — в поле с этим годом, вопроса больше нет', (await run('document.activeElement?.name')) === 'answer-from' && !has(await screen(), 'Проверь год') && (await records()).length === 1)
  await button('Сохранить')
  await button('Сохранить как есть')
  check('«Сохранить как есть» — записано с этим годом', (await records()).some((each) => each.from === '1999-12-31') && (await records()).length === 2)
  await send('Page.reload')
  await waitFor(`document.querySelectorAll('.answers__item').length === 2`)
  await act(`[...document.querySelectorAll('.answers__item')].find((el) => el.innerText.includes('на неделе')).click();`)
  await sleep(700)
  lying = await records()
  const long = lying.find((each) => each.text === LONG)
  check('100 000 знаков сохраняются, переживают перезагрузку и открываются', long?.apps === null && (await run(`document.querySelector('.answers__text')?.textContent.length`)) === LONG.length)

  // ── Удаление: запись есть, текста в ней нет.
  await run('window.confirm = () => true')
  await button('Удалить')
  await waitFor(`document.querySelectorAll('.answers__item').length === 1`)
  const grave = (await records()).find((each) => each.id === long?.id)
  check('удалил — в списке нет, в базе текст, вопрос и приложения стёрты', (await items()) === 1 && grave?.deleted === true && grave.text === '' && grave.question === '' && grave.apps === null)
  await go(`${ANSWERS_PATH}?id=${long?.id}`)
  check('удалённый по ссылке — «Этого итога здесь нет»', has(await screen(), 'Этого итога здесь нет'))
  await act(`byText('a', 'Все итоги ИИ').click();`)
  await sleep(500)

  // ── Файл: windows-1251, не текст, замена вставленного — с вопросом.
  await pickFile('ответ.txt', [0xc8, 0xf2, 0xee, 0xe3])
  check('файл в windows-1251 прочитан в поле', (await value('answer-text')) === 'Итог', String(await value('answer-text')))
  await run('window.confirm = () => false')
  await pickFile('ответ.txt', [0x41, 0x42])
  check('в поле уже есть текст, замену отклонил — текст прежний', (await value('answer-text')) === 'Итог')
  await pickFile('картинка.txt', [0x41, 0, 0x42])
  check('нулевой знак — «Это не текст», поле прежнее', has(await screen(), 'Это не текст') && (await value('answer-text')) === 'Итог')
  await type('answer-text', '')

  // ── Другие входы: «Спросить ИИ» и «Линия»; самих итогов на «Линии» нет.
  await go(askHref('month'))
  await waitFor(`document.querySelector('.ask')?.innerText.includes('Итоги ИИ · 1')`)
  check('«Спросить ИИ»: ссылка «Итоги ИИ · 1»', has(await screen(), 'Итоги ИИ · 1'))
  await go('/')
  await waitFor(LINE_READY)
  const block = await act(`return fold('Спросить ИИ')?.innerText ?? '';`)
  check('«Линия»: в «Спросить ИИ» — «Итоги ИИ»; самого ответа нет', has(block, 'Итоги ИИ') && !has(await screen(), 'Мой год — итог'), block.replace(/\n/g, ' '))
}

/**
 * Второй вопрос опирается на прошлый итог (Р-62): память из сохранённого
 * ответа идёт в файл сама, чип снимается рукой и вместе с приложением, которое
 * в итоге было; сам «Учёт», вписанный в «Семью», в файл не попадает.
 * Приложения — какими их оставил `answersScenario`: «Полка» снята, «Кошелёк»
 * включён; его же ответ без блока памяти лежит в базе.
 */
async function askAgainScenario() {
  const PAST = 'Прошлый итог'
  const REMEMBERED = 'Читал чаще всего в мае.'
  const REPLY = ['# Разбор', 'Длинный разбор, которому в следующем файле не место.', '', `**${MEMORY_START}**`, REMEMBERED, '## Полка', MEMORY_END].join('\n')
  const COPY = `[...document.querySelectorAll('.ask button')].find((el) => el.textContent === 'Скопировать')`
  const text = () => run(`document.querySelector('.ask pre.prompt')?.textContent ?? ''`)
  const isOn = () => act(`return byText('button.chip', ${JSON.stringify(PAST)})?.getAttribute('aria-pressed') ?? null;`)
  const press = async (name) => {
    await act(`byText('button.chip', ${JSON.stringify(name)}).click();`)
    await sleep(300)
    await waitFor(`!document.querySelector('.ask').innerText.includes('Читаю:')`)
  }
  const open = async () => {
    await go(askHref('year'))
    await waitFor(`${COPY}?.disabled === false`)
    await act(`const show = byText('button', 'Показать текст'); if (show.getAttribute('aria-expanded') === 'false') show.click();`)
    await sleep(300)
  }
  const remembers = (value) => value.includes(`> ${REMEMBERED}`)

  // ── Ответ без блока памяти — целиком; файл отдан и вместе с ним состав прошлого.
  await open()
  check('прошлый итог без памяти — «весь ответ», чип включён сам', (await isOn()) === 'true' && has(await screen(), 'весь ответ,') && (await text()).includes('> # **Мой год** — итог'), line(await screen(), 'весь ответ'))
  await run(`navigator.clipboard.writeText = () => Promise.resolve(); true`)
  await act(`byText('.ask button', 'Скопировать').click();`)
  await sleep(500)
  await go(ANSWERS_PATH)
  await act(`set(document.querySelector('[name="answer-text"]'), ${JSON.stringify(REPLY)});`)
  await sleep(200)
  await act(`byText('button', 'Сохранить').click();`)
  await sleep(700)

  // ── Второй вопрос: идёт память последнего, а не весь ответ и не прежний.
  await open()
  const again = await text()
  const said = await screen()
  check('прошлый итог приложен сам: память, а не весь ответ', (await isOn()) === 'true' && remembers(again) && !again.includes('Длинный разбор') && !again.includes('Мой год** — итог'), `знаков: ${again.length}`)
  check('рядом с чипом — день, период и сколько знаков памяти', has(said, `от ${formatDate(DAY)}, за 01.01–31.12.${ASK_YEAR} · память, `), line(said, '· память'))
  check('просьба о памяти — под вопросом, до первой черты; заголовок внутри итога — цитатой', again.split('\n---\n')[0].includes(MEMORY_START) && again.includes('\n> ## Полка\n') && !again.includes('\n## Полка\n'))

  await press(PAST)
  const without = await text()
  check('снял чип — в файле о прошлом итоге ни слова', (await isOn()) === 'false' && without !== '' && !without.includes(PAST) && !without.includes(REMEMBERED))
  await press('Полка')
  check('снятый руками не возвращается от нажатий на приложения', (await isOn()) === 'false' && (await text()).includes('Яблоко') && !(await text()).includes(PAST))

  // ── Экран открыт заново: решает состав.
  await go('/')
  await open()
  check('экран открыт заново — чип снова включён', (await isOn()) === 'true' && remembers(await text()))
  await press('Кошелёк')
  const reason = line(await screen(), `«${PAST}» снят`)
  check('снял приложение из прошлого итога — чип снят и сказано почему', (await isOn()) === 'false' && has(reason, 'в нём есть «Кошелёк»') && !(await text()).includes(PAST), reason)
  await press(PAST)
  check('включил руками — прошлый итог в файле, причины на экране нет', (await isOn()) === 'true' && remembers(await text()) && !has(await screen(), `«${PAST}» снят`))
  await press('Грядка')
  check('снял ещё одно приложение — включённый руками решается заново', (await isOn()) === 'false' && !(await text()).includes(PAST))
  await press('Грядка')

  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  const over = await run(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
  const height = await act(`return byText('button.chip', ${JSON.stringify(PAST)}).getBoundingClientRect().height;`)
  check('320 px: с чипом и причиной прокрутки вбок нет, чип под палец', over === 0 && height >= 44, `лишних px: ${over}, высота ${height}`)
  await send('Emulation.clearDeviceMetricsOverride')

  // ── «Учёт» в «Семье», когда-то включённый руками: качается один `meta.json`.
  await go('/family')
  await addApp('Сам Учёт', OWN, 'https://example.org/own/')
  const ownId = (await inStore('apps', 'store.getAll()')).find((app) => app.name === 'Сам Учёт')?.id
  const choice = (await inStore('settings', `store.get('askApps')`))?.value
  await inStore('settings', `store.put(${JSON.stringify({ key: 'askApps', value: { on: [...choice.on, ownId], off: choice.off } })})`)
  await go(askHref('year'))
  github.paths.length = 0
  await send('Page.reload')
  await sleep(1500)
  await waitFor(`${COPY}?.disabled === false`)
  const blobs = github.paths.filter((path) => path.startsWith(`${OWN}/git/blobs/`)).length
  const file = await text()
  check('сам «Учёт» в файл не входит: ни чипа, ни строки, ни записей', file !== '' && !file.includes('Сам Учёт') && !file.includes('чужой итог') && !has(await screen(), 'Сам Учёт'), line(await screen(), 'Сам Учёт'))
  check('у самого «Учёта» скачан только meta.json', blobs === 1, `файлов: ${blobs}`)
}

/**
 * Понедельник, а приложения ещё не открывали (Р-63): часы страницы стоят
 * на следующем понедельнике, срезы — этой недели. О новой не известно ничего —
 * не «ничего нет»; «Полка» открыта, и там пусто, — уже «ничего нет». Никто
 * не зовёт, а «Опечатка» не прочитана — «не зовут» сказано только о прочитанных
 * и при загрузке не мелькает. Длинное имя без пробелов — на 320 px.
 * Чужих срезов нет: часть своя, последней меняет репозитории и имена.
 */
async function mondayScenario() {
  const MONDAY = addDays(weekStart(DAY), 7)
  const quietFile = (day, minutes) => {
    const periods = summaryPeriods(day).map((period) => ({ ...period, through: period.to >= day ? day : null, metrics: [row('reading', 'Чтение', count(minutes))] }))
    const file = summaryFile(buildSummary({ periods, attention: [] }, {}, day))
    return { [file.path]: file.content, 'meta.json': '{"app":"polka","schemaVersion":1}\n' }
  }
  shelf.files = quietFile(DAY, 5)

  // Часы и запись всего, что говорил «Зовут», — до первой строки приложения.
  const shift = new Date(`${MONDAY}T09:00:00`).getTime() - Date.now()
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const Real = Date;
      const now = () => Real.now() + ${shift};
      window.Date = new Proxy(Real, {
        construct: (target, args, self) => Reflect.construct(target, args.length === 0 ? [now()] : args, self),
        get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
      });
      window.callsSaid = [];
      new MutationObserver(() => {
        const title = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent === 'Зовут');
        const said = title?.closest('section').innerText.replace(/\\s+/g, ' ');
        if (said && window.callsSaid.at(-1) !== said) window.callsSaid.push(said);
      }).observe(document, { childList: true, subtree: true, characterData: true });
    })()`,
  })
  const reopen = async () => {
    await send('Page.reload')
    await sleep(1000)
    await lineSettled()
  }
  const calling = () => act(`return fold('Зовут')?.innerText ?? '';`)
  const period = async (id) => {
    await go(oldBookmark(id, MONDAY))
    await waitFor(`document.querySelector('.period-view section.block')`)
    return screen()
  }

  await go('/')
  await reopen()
  const unread = 'Не прочитаны: Опечатка в имени.'
  const said = await calling()
  check('никто не зовёт, одно не прочитано — «из прочитанных», итог «не известно»', has(said, `Не зовут — из прочитанных. ${unread}`) && has(said, 'не известно'), said.replace(/\s+/g, ' '))
  // Второй запуск: срез «Полки» уже в архиве, и пока «Опечатка» читается, блок «Зовут» на экране.
  await reopen()
  const flashed = await run('window.callsSaid')
  check('пока срезы читаются, «не зовут» не мелькает', flashed?.length > 0 && !flashed.some((each) => has(each, 'сейчас не зовут') || has(each, '· не зовут')), JSON.stringify(flashed))

  const week = await act(`return ${nodeLink(periodTitle(screenPeriod('thisWeek', MONDAY)))}?.closest('.line__past').innerText ?? '';`)
  check('«Линия», «Эта неделя» — «не известно»', has(week, 'Эта неделя') && has(week, NO_SLICE_ANYWHERE), week.replace(/\s+/g, ' '))
  const thisWeek = await period('thisWeek')
  check('экран этой недели — то же «не известно», не прочитанное названо', has(thisWeek, `${NO_SLICE_ANYWHERE} ${unread}`) && !has(thisWeek, 'ничего нет'), line(thisWeek, 'Не известно'))
  const lastWeek = await period('lastWeek')
  check('прошлая неделя — срезы её застали: блоки, а не слова', has(lastWeek, 'Чтение') && !has(lastWeek, NO_SLICE_ANYWHERE))

  // «Опечатка» поправлена; «Полку» открыли: срез понедельника есть, и он пустой.
  repos[TYPO] = repos[BED]
  shelf.files = quietFile(MONDAY, 0)
  await go('/')
  await reopen()
  const allRead = await calling()
  check('прочитаны все — прежнее «не зовут»', has(allRead, 'Приложения сейчас не зовут.') && !has(allRead, 'Не прочитаны'), allRead.replace(/\s+/g, ' '))
  const opened = await period('thisWeek')
  check('один срез недели есть и он пустой — «ничего нет», остальные ниже', has(opened, NOTHING_LIVE) && !has(opened, NO_SLICE_ANYWHERE) && has(opened, ASLEEP_TITLE), line(opened, 'ничего нет'))

  // Имя — одним словом, длиннее экрана.
  await inStore('apps', `store.put({ ...(${JSON.stringify({ id: SHELF_ID, updatedAt: `${DAY}T08:00:00.000Z`, dataRepo: SHELF, site: 'https://example.org/shelf/', order: 1 })}), name: ${JSON.stringify(LONG_NAME)} })`)
  shelf.files = quietFile(MONDAY, 5)
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await go('/')
  await reopen()
  const sideways = () => run('document.documentElement.scrollWidth - document.documentElement.clientWidth')
  const overLine = await sideways()
  const long = await period('thisWeek')
  const overPeriod = await sideways()
  await go('/family')
  const overFamily = await sideways()
  const add = await act(`const box = byText('button', 'Добавить приложение').getBoundingClientRect(); return box.left >= 0 && box.right <= 320;`)
  check('320 px, имя одним словом: «Линия», экран периода и «Семья» — прокрутки вбок нет', has(long, LONG_NAME) && overLine === 0 && overPeriod === 0 && overFamily === 0, `лишних px: ${overLine}, ${overPeriod}, ${overFamily}`)
  check('320 px: «Добавить приложение» видна целиком', add === true)
  await go(pastHref(SHELF_ID, 'week', 'reading'))
  const overPast = await sideways()
  await go(askHref('month'))
  await waitFor(`document.querySelector('.ask')?.innerText.includes(${JSON.stringify(LONG_NAME)})`)
  const overAsk = await sideways()
  check('320 px, имя одним словом: «Как было» и «Спросить ИИ» — прокрутки вбок нет', has(await screen(), LONG_NAME) && overPast === 0 && overAsk === 0, `лишних px: ${overPast}, ${overAsk}`)
  await send('Emulation.clearDeviceMetricsOverride')
}

/** Имя приложения одним словом, длиннее узкого экрана. */
const LONG_NAME = 'Книгохранилищеприусадебногохозяйства'

// ─── Прогон ────────────────────────────────────────────────────────────────

/*
 * Начало части: то, что прежние сценарии оставляют следующим. Части идут
 * порознь, поэтому каждая, кроме первых двух, кладёт это в свою базу сама —
 * мимо экрана: через экран то же самое проверяет `familyScenario`. Поменялась
 * модель — поправить и здесь.
 */

/** Идентификатор записи по её номеру: ULID, раньше всех созданных прогоном. */
const seedId = (number) => `01JSEED${String(number).padStart(19, '0')}`
const SHELF_ID = seedId(1)
const POND_ID = seedId(4)

/** Разделы «Настроек», которые `scenario` раскрыл и так оставил: «Как было» у названия ищет `botListScenario`. */
const OPENED = { 'settings:title': false, 'settings:copy': false, 'settings:about': false, 'settings:about:report': false }

/** Кладёт записи: `{ база: { хранилище: [записи] } }`. Базы к этому времени завело приложение. */
async function put(bases) {
  await run(`(async () => {
    for (const [name, stores] of Object.entries(${JSON.stringify(bases)})) {
      const base = await new Promise((done, fail) => { const ask = indexedDB.open(name); ask.onsuccess = () => done(ask.result); ask.onerror = () => fail(ask.error); });
      const tx = base.transaction(Object.keys(stores), 'readwrite');
      for (const [store, rows] of Object.entries(stores)) for (const row of rows) tx.objectStore(store).put(row);
      await new Promise((done, fail) => { tx.oncomplete = done; tx.onerror = () => fail(tx.error); });
      base.close();
    }
  })()`)
  await send('Page.reload')
  await sleep(1000)
}

/** Приложение открыто на пустой базе, разделы «Настроек» раскрыты. */
async function openEmpty() {
  await preparePage()
  await send('Page.navigate', { url: APP })
  // База, открытая раньше приложения, вышла бы пустой, без хранилищ.
  const wanted = JSON.stringify(['family', config.dbName])
  const bases = () => run(`indexedDB.databases().then((all) => ${wanted}.every((name) => all.some((base) => base.name === name)))`)
  let ready = await waitFor(`document.body.innerText.includes('Приложений пока нет')`, 30_000)
  for (let i = 0; ready && !(await bases()); i++) {
    if (i === 40) ready = false
    await sleep(250)
  }
  if (!ready) throw new Error('начало части: приложение не открылось на пустой базе')
  // Работник берёт страницу под управление только со следующей загрузки: дождаться его до перезагрузки в `put`.
  const worker = await run(`Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((done) => setTimeout(done, 30_000, false))])`)
  if (!worker) throw new Error('начало части: работник не установился')
  await put({ [config.dbName]: { settings: [{ key: 'folds', value: OPENED }] } })
  await waitFor(`document.body.innerText.includes('Приложений пока нет')`, 30_000)
}

/**
 * После `familyScenario` и `dividedScenario`: четыре приложения, два убранных,
 * токен «семья»; «Линия» открыта и срезы прочитаны. `weeks` — и прежние недели
 * «Полки», дочитанные сегодня; `bundled` — и связка, у которой «Пруд» убран.
 */
async function seed({ weeks = false, bundled = false } = {}) {
  await openEmpty()
  await catchGitHub()

  const at = new Date().toISOString()
  const app = (order, name, dataRepo, site, more) => ({ id: seedId(order), updatedAt: at, name, dataRepo, site: `https://example.org/${site}/`, order, ...more })
  const apps = [
    app(1, 'Полка', SHELF, 'shelf'),
    app(2, 'Грядка', BED, 'bed'),
    app(3, 'Опечатка в имени', TYPO, 'typo'),
    app(4, 'Пруд', POND, 'pond', bundled ? { deleted: true } : {}),
    app(5, 'Роща', GROVE, 'grove', { deleted: true }),
    app(6, 'Ручей', BROOK, 'brook', { deleted: true }),
  ]
  const settings = [{ key: 'syncEnabled', value: true }]
  const seen = []
  if (weeks) {
    settings.push({ key: 'historyDay', value: { day: DAY, apps: apps.slice(0, 4).map(({ id, dataRepo }) => `${id} ${dataRepo}`) } })
    const sessions = [5, 4, 3, 2, 1].map((back) => ({ id: `h${back}`, updatedAt: at, date: addDays(DAY, -7 * back), bookId: 'b', minutes: 50 + back }))
    for (const { id, date } of sessions) {
      const known = sessions.filter((one) => one.date <= date)
      const summary = buildSummary(shelfSummary({ sessions: known, books: [] }, date), { sessions: known }, date)
      seen.push({ id: `${SHELF_ID}:${date}`, updatedAt: at, app: SHELF_ID, computedOn: date, readAt: at, sha: `seed-${id}`, summary })
    }
  }
  const rows = [['reading', SHELF_ID], ['pond.visits', POND_ID], ['pond.fish', POND_ID]].map(([key, id]) => ({ app: id, key }))
  const bundles = bundled ? [{ id: seedId(7), updatedAt: at, name: 'Рядом', order: 1, rows }] : []

  await put({
    family: { token: [{ key: 'token', value: TOKEN }] },
    [config.dbName]: { apps, seen, bundles, settings },
  })
  const ready = await waitFor(`${LINE_READY} && document.body.innerText.includes('Чтение')`, 30_000)
  if (!ready) throw new Error('начало части: «Линия» не прочитала срезы')
  await lineSettled()
}

const seedFamily = () => seed()
const seedWeeks = () => seed({ weeks: true })
const seedBundle = () => seed({ weeks: true, bundled: true })

/**
 * Части прогона: идут разом, у каждой свой браузер и пустая база, внутри —
 * шаги подряд. Каждый `…Scenario` — ровно в одной части, забытый роняет прогон.
 *
 * Новый сценарий — функция `async function имяScenario()` выше и её имя здесь,
 * в `PARTS`, а не вызовом в `scenario()`. Без `Scenario` на конце имени забытый
 * не заметят. Место — в конец части, чьи данные ему нужны (в `family` — перед
 * `offlineScenario`). Хватает приложений, токена и срезов — в конец `start`,
 * самой короткой, с `seedFamily` перед ним; нужна связка — `seedBundle`. Длинный,
 * с полминуты, — своей частью: `имя: [seedBundle, имяScenario]`. Сценарии одной
 * части видят записи друг друга, разных — нет; время частей — в конце вывода.
 */
const PARTS = {
  // Пустая база: вкладки, «Справка», «Настройки» без единого приложения.
  start: [scenario],
  // Приложения и токен вписаны формами — и дальше живут; без сети — последним.
  family: [openEmpty, familyScenario, barsScenario, dividedScenario, offlineScenario],
  // Каждый следующий смотрит на недели, которые дочитал `pastScenario`.
  line: [seedFamily, pastScenario, feedScenario, periodScenario, familyWeeksScenario, errorsScenario],
  // Связки убирают «Пруд»: списку для бота и копии нужно убранное приложение.
  bundles: [seedWeeks, bundlesScenario, botListScenario, familyCopyScenario],
  // `unsavedScenario` правит приложения, связку и название и сам возвращает их как были.
  // `twoWindowsScenario` убирает приложения одно за другим — последним.
  forms: [seedBundle, unsavedScenario, keptScenario, twoWindowsScenario],
  // Часы страницы — на следующем понедельнике, и репозитории меняются: своя база.
  monday: [seedFamily, mondayScenario],
  back: [seedBundle, comingBackScenario, askAiScenario, manyUpdatesScenario, answersScenario, askAgainScenario],
}

// Собираем сами, а не полагаемся на dist от прошлого раза: прогон, который
// молча проверяет вчерашнюю сборку, показывает зелёное на сломанном коде.
const steps = await splitRun(import.meta.url, PARTS, () => build({ root: ROOT, logLevel: 'warn' }))

let server
let browser
let profile

process.on('exit', () => browser?.kill())

try {
  server = await startServer()
  profile = mkdtempSync(join(tmpdir(), 'smoke-'))
  browser = spawn(
    findBrowser(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      // Пустой временный профиль: своей базы у прогона нет и быть не должно.
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  current = await connect(await pageSocket())
  await runSteps(steps, checks)
} catch (failure) {
  problems.push(failure instanceof Error ? failure.message : String(failure))
} finally {
  current?.socket.close()
  browser?.kill()
  await server?.close()
}

// Браузер отпускает профиль не мгновенно, и на Windows удаление сразу
// после kill падает с EPERM. Не удалось — останется во временных.
await sleep(500)
if (profile) {
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // Уберётся с временными файлами.
  }
}

const failed = checks.filter((each) => !each.passed)

for (const each of checks) {
  console.log(`${each.passed ? '  ok' : 'НЕТ '} ${each.what}${each.seen ? ` — ${each.seen}` : ''}`)
}

if (problems.length > 0) {
  console.log('\nБраузер сообщил об ошибках:')
  for (const problem of problems) console.log(`  ${problem}`)
}

const bad = failed.length > 0 || problems.length > 0
console.log(
  bad
    ? `\nЧасть не прошла: проверок ${checks.length}, не сошлось ${failed.length}, ошибок ${problems.length}`
    : `\nЧасть прошла: ${checks.length} проверок, ошибок нет`,
)

await reportPart(checks, problems)
process.exit(bad ? 1 : 0)
