/**
 * Снимки всех экранов собранного приложения и замер вёрстки.
 *
 * `npm run shots` — все экраны, `npm run shots -- <имя>` — только те, чьё имя
 * начинается с этого слова. PNG — в `shots/` (в git не идёт), имя файла —
 * экран, вид и ширина: `month-open-360.png`. Вид `start` — экран, как
 * открылся, `open` — со всеми раскрытыми блоками.
 *
 * Каждый экран в обоих видах меряется на всех ширинах `MEASURED`: прокрутка
 * страницы вбок, элемент за краем окна, надпись шире своего места. Новое
 * нарушение, ошибка в консоли или не открывшийся экран — код выхода 1.
 * Известные нарушения — в `KNOWN`.
 *
 * Данные выдуманные (Р-01): пустой временный профиль, подставной GitHub,
 * в сеть браузер не ходит. Часы страницы и дата сборки закреплены — два
 * запуска подряд дают те же экраны.
 *
 * Обвязка — короткой копией из `scripts/smoke.mjs`, со своим портом отладки.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { config } from '../src/app/config.ts'
import { MEMORY_END, MEMORY_START } from '../src/ask/answers.ts'
import { ANSWERS_PATH, answerHref, askHref } from '../src/ask/span.ts'
import { fakeGitHub } from '../src/reading/fakeGitHub.ts'
import { addDays, addMonths, monthOf } from '../src/shared/core/dates.ts'
import { errorsFile } from '../src/shared/core/errors.ts'
import { buildSummary, SUMMARY_PATH, summaryFile, summaryPeriods } from '../src/shared/core/summary.ts'
import { shelfSummary } from '../src/shared/testing/shelf.ts'
import { STALE_TITLE } from '../src/view/attention.ts'
import { ASLEEP_TITLE, EMPTY_TITLE, NO_SLICE_TITLE, NO_SLICES,NOTHING_LIVE } from '../src/view/division.ts'
import { ERRORS_TITLE } from '../src/view/errors.ts'
import { HOLE } from '../src/view/past.ts'
import { NO_PLANS } from '../src/view/line.ts'
import { oldBookmark, periodHref } from '../src/view/periods.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'shots')

/** Свой порт: у прогона — другой, и они не мешают друг другу. */
const DEBUG_PORT = 9334

/** Закреплённый день страницы — среда в середине месяца: неделя и месяц не совпадают. */
const DAY = '2026-12-16'
const NOW = `${DAY}T09:00:00.000Z`
const TIMEZONE = 'Europe/Moscow'

/** Ширины снимков: телефон — оба вида, компьютер — только как открылся. */
const PHONE = 360
const DESKTOP = 1280

/** Ширины замера. До `MOBILE_UP_TO` включительно окно — телефон или планшет. */
const MEASURED = [320, 360, 390, 768, 1280, 1920]
const MOBILE_UP_TO = 768

/** Высота окна для замера; для снимка окно растёт до высоты страницы. */
const HEIGHT = 800

/**
 * Нарушения, которые уже есть и ждут разбора: экран, ширина, текст элемента —
 * как в выводе. Новое сюда не дописывается, а чинится. Все — «Настройки»:
 * состояние у заголовка «Синхронизация» и строки кнопок в его форме (форма —
 * экран ядра); страница и нижняя панель уезжают вслед за ними.
 */
const KNOWN = [
  { screen: 'settings', width: 320, element: 'страница' },
  { screen: 'settings', width: 320, element: 'Линия Семья' },
  { screen: 'settings', width: 320, element: '· выключена' },
  { screen: 'settings', width: 320, element: 'Токен доступа Сохранён Заменить Забыть Один для всех приложе' },
  { screen: 'settings', width: 320, element: 'Забыть' },
  { screen: 'settings', width: 320, element: 'Синхронизировать' },
  { screen: 'settings', width: 360, element: 'страница' },
  { screen: 'settings', width: 360, element: 'Линия Семья' },
  { screen: 'settings', width: 360, element: 'Синхронизировать' },
]

// ─── Выдуманные данные ─────────────────────────────────────────────────────

const TOKEN = 'fake-family-token'
const SHELF = 'someone/shelf-data'
const POND = 'someone/pond-data'
const MEADOW = 'someone/meadow-data'
const GROVE = 'someone/grove-data'
const RAVINE = 'someone/ravine-data'
const BROOK = 'someone/brook-data'
const POOL = 'someone/pool-data'
const BACKWATER = 'someone/backwater-data'

/** План вперёд (Я-63) — для «Линии» (Р-55). */
const plan = (when, name) => ({ key: `${when}:${name}`, name, when, link: '/plans' })

const SHELF_PLANS = [
  plan('2027-01-12', 'Вернуть книги в библиотеку'),
  plan('2027-03-08', 'Книжная ярмарка'),
  plan('2026-12', 'Дочитать до Нового года'),
]
const POND_PLANS = [
  plan(addDays(DAY, 1), 'Подкормка'),
  plan('2026-12-30', 'Осмотр мостков и свай дальнего берега'),
  plan('2027-01-12', 'Проверка лунок'),
  plan('2027-02', 'Чистка дна'),
  plan('2027-05-01', 'Открытие сезона'),
]

/** «Полка» ядра: чтение по отрезкам, «Зовут» и два списка названий, второй — пустой; планы — по желанию. */
function shelfFiles(ahead = SHELF_PLANS) {
  const session = (id, date, minutes) => ({ id, updatedAt: `${DAY}T08:00:00.000Z`, date, bookId: 'b', minutes })
  const sessions = [
    session('s1', DAY, 25),
    session('s2', addDays(DAY, -7), 70),
    session('s3', `${addMonths(monthOf(DAY), -1)}-03`, 130),
  ]
  const books = [{ id: 'b', updatedAt: `${DAY}T08:00:00.000Z`, title: 'Книга', addedOn: null }]
  const lists = [
    { key: 'shelf.reading', label: 'Читаю', names: ['Яблоко', 'Борода'], link: '/reading', basis: 'две книги со статусом «читаю»' },
    { key: 'shelf.next', label: 'Что почитать', names: [], link: '/next', basis: 'в «прочитать» пусто' },
  ]
  const slice = files('polka', { ...shelfSummary({ sessions, books }, DAY), lists, ahead }, { sessions, books })
  // Записи — для «Спросить ИИ» (Р-41): срез их не касается.
  const months = [`${DAY.slice(0, 4)}-08`, addMonths(monthOf(DAY), -1), monthOf(DAY)]
  const read = months.map((month, index) => [
    `sessions/${month}.json`,
    JSON.stringify([1, 2, 3].slice(index).map((day) => ({ ...session(`${month}-${day}`, `${month}-0${day}`, 20 + day), bookId: 'book-1' }))),
  ])
  const shelf = JSON.stringify([{ ...books[0], id: 'book-1', title: 'Выдуманная книга с длинным названием' }])
  return { files: { ...slice.files, 'books/undated.json': shelf, ...Object.fromEntries(read) } }
}

/**
 * «Пруд»: счёт, минуты по группам — одна с точкой в названии (Р-43) — и траты
 * одной валюты: строки с полосами (Р-35, Р-38). Дни болезни — его же: они
 * стоят строкой у остальных живых (Р-47). Планов у него больше, чем поместилось в срез.
 */
function pondFiles(ahead = POND_PLANS) {
  /** По местам отрезков среза: прошлая и идущая неделя, прошлый и идущий месяц. */
  const illness = [2, 3, 1, 5]
  const time = [
    ['pond.total', 'Всего у пруда', 420],
    ['pond.group.morning', 'Утром у пруда', 120],
    ['pond.group.пруд 2.0', 'Пруд 2.0', 240],
    ['pond.group.evening', 'Вечером у пруда', 60],
    ['pond.group.night', 'Ночью у пруда', 0],
    ['pond.group.dawn', 'На рассвете у пруда', 0],
  ]
  const money = [
    ['pond.spend.bait', 'Наживка', 30_000],
    ['pond.spend.ticket', 'Пропуск к пруду', 60_000],
  ]
  const periods = summaryPeriods(DAY).map((period, index) => {
    const times = period.grain === 'week' ? 1 : 4
    return {
      ...period,
      through: period.to >= DAY ? DAY : null,
      metrics: [
        { key: 'pond.visits', label: 'Выходы к пруду', value: { n: 2 * times, unit: 'count' }, basis: 'по записям прогулок' },
        { key: 'pond.fish', label: 'Улов', value: { unknown: 'no-data', text: 'улов не записывали' }, basis: 'по записям улова' },
        ...time.map(([key, label, n]) => ({ key, label, value: { n: n * times, unit: 'minutes' }, basis: 'по записям прогулок' })),
        ...money.map(([key, label, amount]) => ({ key, label, value: { money: amount * times, currency: 'RUB' }, basis: 'по чекам' })),
        { key: 'illness.days', label: 'Дни болезни', value: { n: illness[index], unit: 'days' }, basis: 'по записям здоровья' },
      ],
    }
  })
  // `app` — приложения с деньгами: «Спросить ИИ» его само не выбирает (Р-41).
  return files('zloty', { periods, attention: [], ahead }, {}, DAY, ahead.length > 0 ? 4 : 0)
}

/**
 * Архив «Пруда» для «Как было» (Р-51): срезы прошлых недель, день расчёта —
 * минуты прошлой и идущей недели, прошлого и идущего месяца. Между ними —
 * дыра в одну неделю и в две подряд; `null` — строки в срезе нет, слова —
 * «не известно» хозяина.
 */
const PAST_KEY = 'pond.group.пруд 2.0'
const PAST_LABEL = 'Пруд 2.0'
const POND_ARCHIVE = [
  ['2026-12-02', [310, 95, 1040, 95]],
  ['2026-11-11', [180, 45, 615, 225]],
  ['2026-10-14', [0, 130, 870, 260]],
  ['2026-10-07', [null, 60, 870, 60]],
  ['2026-09-30', ['прогулок не записывали', 75, 450, 795]],
].map(([day, minutes]) => {
  const periods = summaryPeriods(day).map((period, index) => {
    const said = minutes[index]
    const value = typeof said === 'string' ? { unknown: 'no-data', text: said } : { n: said, unit: 'minutes' }
    const row = said === null ? { key: 'pond.total', label: 'Всего у пруда', value: { n: 60, unit: 'minutes' } } : { key: PAST_KEY, label: PAST_LABEL, value }
    // Соседние строки того же среза — для «Экрана периода» (Р-54): счёт и вторая строка серии, с полосами.
    const beside = [
      { key: 'pond.visits', label: 'Выходы к пруду', value: { n: 3, unit: 'count' } },
      { key: 'pond.group.morning', label: 'Утром у пруда', value: { n: 50, unit: 'minutes' } },
    ]
    return { ...period, through: period.to >= day ? day : null, metrics: [...beside, row].map((each) => ({ ...each, basis: 'по записям прогулок' })) }
  })
  return buildSummary({ periods, attention: [] }, {}, day)
})

/** Положить архив «Пруда» в базу: приложение находится по имени, `id` записи — как у `seenId`. */
const ADD_ARCHIVE = `new Promise((resolve, reject) => {
  const open = indexedDB.open(${JSON.stringify(config.dbName)});
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(['apps', 'seen'], 'readwrite');
    tx.objectStore('apps').getAll().onsuccess = (event) => {
      const app = event.target.result.find((each) => each.name === 'Пруд').id;
      for (const summary of ${JSON.stringify(POND_ARCHIVE)}) {
        const at = summary.computedOn + 'T09:00:00.000Z';
        tx.objectStore('seen').put({ id: app + ':' + summary.computedOn, updatedAt: at, app, computedOn: summary.computedOn, readAt: at, sha: summary.computedOn, summary });
      }
    };
    tx.oncomplete = () => { open.result.close(); resolve(true); };
    tx.onerror = () => reject(tx.error);
  };
})`

/**
 * «Луг»: не открывали с прошлой недели, а данные прошлого месяца кончаются
 * на середине — закончившиеся отрезки не досчитаны, каждый по-своему (Р-39).
 */
function meadowFiles() {
  const day = addDays(DAY, -7)
  const periods = summaryPeriods(day).map((period) => ({
    ...period,
    through: period.to >= day ? day : period.grain === 'month' ? `${monthOf(period.from)}-15` : null,
    metrics: [{ key: 'meadow.walks', label: 'Прогулки по лугу', value: { n: 3, unit: 'count' }, basis: 'по записям прогулок' }],
  }))
  return files('meadow', { periods, attention: [] }, {}, day)
}

/** Давно не открытые — для «Давно не проверялось» (Р-42): у «Рощи» в том срезе есть пункт и план, у «Оврага» — ни того, ни другого. */
function longAgoFiles(app, days, attention, ahead) {
  const day = addDays(DAY, -days)
  const periods = summaryPeriods(day).map((period) => ({
    ...period,
    through: period.to >= day ? day : null,
    metrics: [{ key: `${app}.walks`, label: 'Прогулки', value: { n: 3, unit: 'count' }, basis: 'по записям прогулок' }],
  }))
  return files(app, { periods, attention: attention.map((one) => ({ ...one, day })), ahead }, {}, day)
}

const GROVE_CALLS = [
  { key: 'grove.feeders', label: 'Кормушки в дальней части рощи без корма', count: 2, link: '/feeders', basis: 'по записям о кормушках' },
]

/** «Ручей»: срез начала месяца, в нём одни нули — «Без записей за этот отрезок» на идущем месяце (Р-45). */
function brookFiles() {
  const day = addDays(DAY, -11)
  const zero = (key, label) => ({ key, label, value: { n: 0, unit: 'count' }, basis: 'по записям прогулок' })
  const periods = summaryPeriods(day).map((period) => ({
    ...period,
    through: period.to >= day ? day : null,
    metrics: [zero('brook.walks', 'Прогулки вдоль ручья'), zero('brook.boats', 'Кораблики')],
  }))
  return files('brook', { periods, attention: [] }, {}, day)
}

/** Файлы репозитория данных: срез и `meta.json`. `rest` — сколько планов в срез не поместилось. */
function files(app, body, data, day = DAY, rest = 0) {
  const summary = buildSummary(body, data, day)
  const file = summaryFile(rest > 0 ? { ...summary, ahead: { ...summary.ahead, rest } } : summary)
  return { files: { [file.path]: file.content, 'meta.json': `{"app":"${app}","schemaVersion":1}\n` } }
}

const shelf = shelfFiles()
const pond = pondFiles()

/** Планы свежих приложений: как задуманы или ни одного — раздел есть, а он пуст. */
function setPlans(isNone) {
  shelf.files = (isNone ? shelfFiles([]) : shelfFiles()).files
  pond.files = (isNone ? pondFiles([]) : pondFiles()).files
}

/**
 * Ошибки приложений (Р-58): у «Полки» — одна на двух устройствах и длинная без
 * пробелов, у «Пруда» — одна, на новой сборке не повторялась. Зовётся после
 * `setPlans`: он кладёт файлы заново.
 */
function addErrors() {
  const old = `${addDays(DAY, -6)}T18:40:00.000Z`
  const error = (message, where, count, first, last) => ({ at: `${last}T07:30:00.000Z`, first: `${first}T07:30:00.000Z`, count, message, where, built: old })
  const empty = error("TypeError: Cannot read properties of undefined (reading 'minutes')", '#/entries', 9, addDays(DAY, -3), addDays(DAY, -1))
  const long = error(`InvalidStateError: ${'IDBDatabaseTransactionStoreClosed'.repeat(3)}`, '#/settings', 1, DAY, DAY)
  const add = (repo, id, device, built, errors) => {
    const file = errorsFile(id, { device, built, errors })
    repo.files = { ...repo.files, [file.path]: file.content }
  }
  add(shelf, 'phone', 'Android, Chrome', old, [empty, long])
  add(shelf, 'laptop', 'Windows, Edge', old, [{ ...empty, count: 3 }])
  add(pond, 'phone', 'Android, Samsung Internet', NOW, [error('Error: лодка не найдена', '#/', 1, addDays(DAY, -2), addDays(DAY, -2))])
}

const github = fakeGitHub({
  [SHELF]: shelf,
  [POND]: pond,
  [MEADOW]: meadowFiles(),
  [GROVE]: longAgoFiles('grove', 57, GROVE_CALLS, [plan(addDays(DAY, 2), 'Починить кормушки')]),
  [RAVINE]: longAgoFiles('ravine', 59, []),
  [BROOK]: brookFiles(),
  // Срез битый, а не репозитория нет: ответ 404 браузер счёл бы ошибкой страницы.
  [POOL]: { files: { [SUMMARY_PATH]: '{' } },
  [BACKWATER]: { files: { [SUMMARY_PATH]: '{' } },
})

// ─── Экраны ────────────────────────────────────────────────────────────────

/** Страница прочитала оба среза: «посчитано» — у каждого приложения. */
const BOTH_READ = `(document.querySelector('#root').innerText.match(/посчитано/g) ?? []).length >= 2`

/** «Линия»: проход чтения кончился, узлы прошлого собраны. */
const LINE_READ = `document.querySelector('.refresh button')?.disabled === false && document.querySelector('.line__past')`

/** И прежние недели дочитаны (Р-56). */
const LINE_READY = `${LINE_READ} && !document.querySelector('.line__pasts [role=status]')`

/** «Экран периода» открылся с блоками приложений. */
const PERIOD_READY = `document.querySelector('.period-view section.block') && ${BOTH_READ}`

/** Живых приложений нет — их «посчитано» в свёрнутой группе: признак — она сама (Р-45). */
const ASLEEP_READY = `document.querySelector('.period-view') && byText('button', ${JSON.stringify(ASLEEP_TITLE)})`

/** Адрес нынешнего отрезка: `thisWeek`, `lastWeek`, `thisMonth`, `lastMonth`. */
const now = (id) => oldBookmark(id, DAY)

/** Нажать на «Экране периода» строку с архивом — открыть «Как было» (Р-51). */
const OPEN_PAST = `[...document.querySelectorAll('a.metric__link')].find((el) => el.innerText.startsWith(${JSON.stringify(PAST_LABEL)})).click();`

/** То же у «Полки»: её прежние недели не прочитаны (Р-52). */
const OPEN_SHELF_PAST = `byText('button', 'Полка').closest('section').querySelector('a.metric__link').click();`

/** На странице есть эти слова. */
const says = (words) => `document.querySelector('#root').innerText.includes(${JSON.stringify(words)})`

/** «Как было»: прежние недели дочитаны (Р-52). */
const READ_OUT = `!document.querySelector('.past [role=status]')`

/** Прежние недели сегодня ещё не дочитывали (Р-56). */
const FORGET_HISTORY = `new Promise((resolve, reject) => {
  const open = indexedDB.open(${JSON.stringify(config.dbName)});
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('settings', 'readwrite');
    tx.objectStore('settings').delete('historyDay');
    tx.oncomplete = () => { open.result.close(); resolve(true); };
    tx.onerror = () => reject(tx.error);
  };
})`

/**
 * Связка для снимка формы (Р-59): строка из среза, строка, которой в нём нет,
 * и строка убранного приложения. `isPut` — положить, иначе — убрать: другим
 * экранам она ни к чему.
 */
const BUNDLE_ID = '01JSHOTSBUNDLE000000000000'
const setBundle = (isPut) => `new Promise((resolve, reject) => {
  const open = indexedDB.open(${JSON.stringify(config.dbName)});
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(['apps', 'bundles'], 'readwrite');
    const bundles = tx.objectStore('bundles');
    if (${isPut}) tx.objectStore('apps').getAll().onsuccess = (event) => {
      const app = event.target.result.find((each) => each.name === 'Пруд').id;
      const rows = [{ app, key: 'pond.visits' }, { app, key: 'pond.group.мостки' }, { app: 'gone', key: 'glade.walks' }];
      bundles.put({ id: ${JSON.stringify(BUNDLE_ID)}, updatedAt: ${JSON.stringify(NOW)}, name: 'Прогулки у воды', order: 1, rows });
    };
    else bundles.delete(${JSON.stringify(BUNDLE_ID)});
    tx.oncomplete = () => { open.result.close(); resolve(true); };
    tx.onerror = () => reject(tx.error);
  };
})`

/**
 * Итоги ИИ (Р-61), выдуманные: с готовым вопросом, со своим — длинным, и без
 * вопроса; в ответе — таблица и адрес длиннее экрана. И последний отданный файл.
 */
const ANSWER_TEXT = [
  '# **Мой 2026** — тихий год у воды',
  '',
  'Записи есть с марта по декабрь; января и февраля нет, и на весь год я их не растягиваю.',
  '',
  '| Месяц | Прогулки | Чтение | Заметка |',
  '|---|---|---|---|',
  '| Октябрь | 9 | 4 ч 20 мин | дожди, больше чтения |',
  '',
  '- Прогулок больше всего в августе — **14**.',
  `- Подробнее: https://example.org/${'pond-'.repeat(20)}`,
  '',
  MEMORY_START,
  'Прогулок больше всего в августе — 14; чтения больше в октябре — 4 ч 20 мин. Советовал гулять и в будни. Неясно, что было в январе и феврале. Проверить: стало ли прогулок в будни больше.',
  MEMORY_END,
].join('\n')
const ASK_LAST = { day: DAY, from: '2026-11-17', to: DAY, question: 'Что изменилось', apps: [] }
const ANSWERS = [
  { id: 'a1', day: DAY, from: '2026-01-01', to: '2026-12-31', question: 'Итог года', text: ANSWER_TEXT },
  {
    id: 'a2',
    day: '2026-12-01',
    from: '2026-11-02',
    to: '2026-12-01',
    question: 'Как прогулки у пруда связаны с тем, сколько я читаю по вечерам, и что из этого заметно по выходным, а что — в будни, когда времени на то и другое почти нет?',
    text: 'По выходным вы и гуляете, и читаете больше обычного: из девяти суббот с прогулкой чтение было в семи. Совпадение — не причина, а будней в записях слишком мало.',
  },
  { id: 'a3', day: '2026-10-05', from: '2025-10-05', to: '2026-10-05', question: '', text: 'Коротко: год ровный.' },
]
const setAnswers = (isPut) => `new Promise((resolve, reject) => {
  const open = indexedDB.open(${JSON.stringify(config.dbName)});
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(['answers', 'settings'], 'readwrite');
    const answers = tx.objectStore('answers');
    for (const each of ${JSON.stringify(ANSWERS)}) {
      if (${isPut}) answers.put({ ...each, updatedAt: ${JSON.stringify(NOW)}, apps: null });
      else answers.delete(each.id);
    }
    if (${isPut}) tx.objectStore('settings').put({ key: 'askLast', value: ${JSON.stringify(ASK_LAST)} });
    else tx.objectStore('settings').delete('askLast');
    tx.oncomplete = () => { open.result.close(); resolve(true); };
    tx.onerror = () => reject(tx.error);
  };
})`

/** «Сохранить» в форме связки, когда база не пишет: место кончилось. Имя поправлено: без правки писать нечего (Р-60). */
const SAVE_REFUSED = `
  set(document.querySelector('input[name=bundleName]'), 'Прогулки у воды и льда');
  const put = IDBObjectStore.prototype.put;
  setTimeout(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
    document.querySelector('form.form button[type=submit]').click();
  }, 100);
  setTimeout(() => { IDBObjectStore.prototype.put = put; }, 400);
`

/** «Пруд» в «Семье»: набран порядок `order`, запись тем временем изменили — `change`, — и «Сохранить» (Р-60). */
const savePond = (order, change) => `
  const press = (label) => [...byText('button', 'Пруд').closest('section').querySelectorAll('button')].find((el) => el.textContent === label).click();
  press('Поправить');
  setTimeout(() => {
    set(document.querySelector('input[name=order]'), ${JSON.stringify(order)});
    const open = indexedDB.open(${JSON.stringify(config.dbName)});
    open.onsuccess = () => {
      const tx = open.result.transaction('apps', 'readwrite');
      const apps = tx.objectStore('apps');
      apps.getAll().onsuccess = (event) => {
        apps.put({ ...event.target.result.find((each) => each.name === 'Пруд'), ...${JSON.stringify(change)} });
      };
      tx.oncomplete = () => { open.result.close(); press('Сохранить'); };
    };
  }, 200);
`

/** «Настройки»: виден один раздел «Телеграм-бот», раскрыт, выбрана суббота. */
const BOT_SATURDAY = `
  const bot = byText('button', 'Телеграм-бот');
  for (const block of document.querySelectorAll('section.block')) if (!block.contains(bot)) block.style.display = 'none';
  if (bot.getAttribute('aria-expanded') === 'false') bot.click();
  setTimeout(() => {
    const day = document.querySelector('select[name=lastDay]');
    day.value = 'saturday';
    day.dispatchEvent(new Event('change', { bubbles: true }));
  }, 200);
`

/** Ни одно обновление не прочитано; «Линия» узнаёт об этом, когда на неё возвращаются. */
const UNREAD_CHANGES = `
  const open = indexedDB.open(${JSON.stringify(config.dbName)});
  open.onsuccess = () => {
    const tx = open.result.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'seenChanges', value: 0 });
    tx.oncomplete = () => {
      open.result.close();
      location.hash = '/family';
      setTimeout(() => { location.hash = '/'; }, 300);
    };
  };
`

/**
 * Экраны по порядку. `ready` — признак, что экран открылся; `then` — что
 * нажать после; `opened` — признак, что нажатое сработало; `after` — что
 * нажать, когда экран снят, чтобы следующие его не видели. Без `apps` —
 * до того, как приложения добавлены. `stale` — ещё и с «Лугом», давно
 * не открытым: такие экраны — последними, остальные его не видят. `longAgo` —
 * ещё и с «Рощей» и «Оврагом», не открытыми два месяца (Р-42), и «Ручьём»
 * с одними нулями (Р-45); `onlyLongAgo` — только с ними; `unread` — с ними
 * и двумя непрочитанными (Р-48). `history` — что GitHub отвечает на запросы
 * истории среза: `hold` — молчит, `refuse` — отказывает; нет — отвечает.
 * Такой экран открывается перезапуском: прочитанное за запуск не повторяется.
 * `dark` — в тёмной теме; `noPlans` — у свежих приложений планов нет (Р-55);
 * `errors` — приложения прислали ошибки (Р-58); `bundle` — в базе есть связка,
 * тоже перезапуском; `answers` — сохранённые итоги ИИ и последний отданный
 * файл (Р-61), так же.
 */
const SCREENS = [
  { name: 'line-empty', hash: '/', ready: `document.querySelector('.stub')` },
  { name: 'line', hash: '/', apps: true, ready: LINE_READY },
  { name: 'line-dark', hash: '/', apps: true, dark: true, ready: LINE_READY },
  { name: 'line-far', hash: '/', apps: true, ready: LINE_READY, then: `startsWith('button', 'Дальше — ').click();`, opened: says('день не назван'), after: `startsWith('button', 'Дальше — ').click();` },
  { name: 'line-no-plans', hash: '/', apps: true, noPlans: true, ready: LINE_READY, then: `byText('button', 'Обновить').click();`, opened: `${says(NO_PLANS)} && ${LINE_READY}` },
  // Ошибки приложений (Р-58). Следующий экран открывается перезапуском: прочитанных ошибок в памяти у него нет.
  { name: 'line-errors', hash: '/', apps: true, errors: true, ready: LINE_READY, then: `byText('button', 'Обновить').click();`, opened: `byText('button', ${JSON.stringify(ERRORS_TITLE)}) && ${LINE_READY}` },
  // Прежние недели всей семьи (Р-56): дочитываются; отказ — одной строкой, у каждого своя причина с именем репозитория.
  { name: 'line-reading', hash: '/', apps: true, history: 'hold', ready: `${LINE_READ} && ${says('Дочитываю прежние недели…')}` },
  { name: 'line-failed', hash: '/', apps: true, history: 'refuse', ready: `${LINE_READY} && document.querySelector('.line__pasts .history__failed')` },
  { name: 'week', hash: now('thisWeek'), apps: true, ready: `${PERIOD_READY} && document.querySelector('.bar__fill') && ${says('(«Пруд»)')}` },
  { name: 'month', hash: now('thisMonth'), apps: true, ready: `${PERIOD_READY} && document.querySelector('.bar__fill')` },
  { name: 'past-weeks', hash: now('thisWeek'), apps: true, ready: PERIOD_READY, then: OPEN_PAST, opened: `document.querySelector('.past .bar__fill') && ${says(HOLE.week.many)} && ${READ_OUT}` },
  {
    name: 'past-months',
    hash: now('thisWeek'),
    apps: true,
    ready: PERIOD_READY,
    then: `${OPEN_PAST} setTimeout(() => byText('button', 'Месяцы').click(), 200);`,
    opened: `document.querySelector('.past .bar__fill') && ${says('1–31 октября 2026')} && ${READ_OUT}`,
  },
  // Прежние недели «Полки» (Р-52): ответы придержаны — «Дочитываю…», потом отпущены отказом — причина с именем репозитория.
  { name: 'past-reading', hash: now('thisWeek'), apps: true, history: 'hold', ready: PERIOD_READY, then: OPEN_SHELF_PAST, opened: says('Дочитываю прежние недели…') },
  { name: 'past-failed', hash: now('thisWeek'), apps: true, history: 'refuse', ready: PERIOD_READY, then: OPEN_SHELF_PAST, opened: `document.querySelector('.past .history__failed')` },
  { name: 'past-lost', hash: '/past?app=nowhere&key=gone', apps: true, ready: `document.querySelector('.past .stub')` },
  // «Экран периода» (Р-54): «Пруд» — из архива, у «Полки» среза нет; неделя не досчитана; пустая — в дыре архива, с шагами в обе стороны.
  { name: 'period-week', hash: periodHref('week', '2026-11-30'), apps: true, ready: `document.querySelector('.period-view .bar__fill') && ${says('посчитано только по 02.12')} && byText('button', ${JSON.stringify(NO_SLICE_TITLE)})` },
  { name: 'period-month', hash: periodHref('month', '2026-10-01'), apps: true, ready: `document.querySelector('.period-view .bar__fill') && ${says('Октябрь 2026')}` },
  { name: 'period-empty', hash: periodHref('week', '2026-10-19'), apps: true, ready: `${says(NO_SLICES)} && document.querySelectorAll('.period-view .steps .btn').length === 2` },
  // После перерыва (Я-59): обновления — одной строкой, «Линия» под ней. За собой убирает «Понятно».
  { name: 'updates', hash: '/', apps: true, ready: LINE_READY, then: UNREAD_CHANGES, opened: `${says('Обновлений:')} && ${LINE_READY}`, after: `byText('button', 'Понятно').click();` },
  { name: 'family', hash: '/family', apps: true, ready: `document.querySelectorAll('.family__app').length >= 2 && ${BOTH_READ}` },
  // Ответ формы на «Сохранить» (Р-60): приложение убрали в другом окне; то же поле поправили и там. Место «Пруда» — прежнее, второе.
  {
    name: 'family-gone',
    hash: '/family',
    apps: true,
    ready: `document.querySelectorAll('.family__app').length >= 2 && ${BOTH_READ}`,
    then: savePond('3', { deleted: true }),
    opened: `byText('button', 'Вернуть с моей правкой')`,
    after: `byText('button', 'Вернуть с моей правкой').click();`,
  },
  {
    name: 'family-over',
    hash: '/family',
    apps: true,
    ready: `document.querySelectorAll('.family__app').length >= 2 && ${BOTH_READ}`,
    then: savePond('4', { order: 5 }),
    opened: says('Осталось ваше'),
    after: `byText('button', 'Понятно').click();`,
  },
  {
    name: 'family-add',
    hash: '/family',
    apps: true,
    ready: `document.querySelectorAll('.family__app').length >= 2 && ${BOTH_READ}`,
    then: `byText('button', 'Добавить приложение').click();`,
    opened: `document.querySelector('input[name=dataRepo]')`,
  },
  // Форма связки (Р-59): строки, которых в срезе нет, — с пометкой; запись не вышла — сказано, набранное на месте.
  {
    name: 'family-bundle',
    hash: `/family?bundle=${BUNDLE_ID}`,
    apps: true,
    bundle: true,
    ready: `document.querySelector('input[name=bundleName]') && ${says('нет в последнем срезе')} && ${says('приложение убрано')}`,
    then: SAVE_REFUSED,
    opened: says('не записалось'),
  },
  { name: 'settings', hash: '/settings', apps: true, ready: `byText('h1', 'Настройки') && document.querySelector('.fold__btn')` },
  // Один раздел «Телеграм-бот» с выбранной субботой (Р-44); соседние скрыты — их меряет `settings`.
  {
    name: 'settings-bot',
    hash: '/settings',
    apps: true,
    ready: `byText('button', 'Телеграм-бот')`,
    then: BOT_SATURDAY,
    opened: `${says('Скачай список заново')} && ${says('список устарел')}`,
  },
  // Он же свёрнутый: у заголовка — «список устарел» (Р-49).
  {
    name: 'settings-bot-folded',
    hash: '/settings',
    apps: true,
    ready: `byText('button', 'Телеграм-бот')`,
    then: `${BOT_SATURDAY} setTimeout(() => bot.click(), 600);`,
    opened: `${says('список устарел')} && byText('button', 'Телеграм-бот').getAttribute('aria-expanded') === 'false'`,
  },
  { name: 'ask', hash: askHref('year'), apps: true, ready: `document.querySelector('.ask .btn--primary')?.disabled === false && ${says('снято: внутри деньги')}` },
  // «Итоги ИИ» (Р-61): пусто — поля раскрыты; список; поля с причинами; один ответ. Вход — с «Спросить ИИ».
  { name: 'answers-empty', hash: ANSWERS_PATH, apps: true, ready: `document.querySelector('.answers .stub') && document.querySelector('[name=answer-day]')` },
  { name: 'answers', hash: ANSWERS_PATH, apps: true, answers: true, ready: `document.querySelectorAll('.answers__item').length === 3 && ${says('К файлу от')}` },
  {
    name: 'answers-form',
    hash: ANSWERS_PATH,
    apps: true,
    answers: true,
    ready: says('К файлу от'),
    then: `
      byText('button', 'Поправить').click();
      set(document.querySelector('[name=answer-text]'), ${JSON.stringify(ANSWER_TEXT)});
      setTimeout(() => { set(document.querySelector('[name=answer-from]'), '2026-12-17'); set(document.querySelector('[name=answer-day]'), '2026-12-18'); }, 100);
      setTimeout(() => byText('button', 'Сохранить').click(), 200);
    `,
    opened: `${says('Начало позже конца')} && ${says('ещё не наступил')}`,
    // Набранное иначе спросит при уходе на следующий экран.
    after: `
      set(document.querySelector('[name=answer-text]'), '');
      set(document.querySelector('[name=answer-from]'), ${JSON.stringify(ASK_LAST.from)});
      set(document.querySelector('[name=answer-day]'), ${JSON.stringify(ASK_LAST.day)});
    `,
  },
  { name: 'answers-open', hash: answerHref('a1'), apps: true, answers: true, ready: `document.querySelector('.answers__text')` },
  { name: 'answers-dark', hash: ANSWERS_PATH, apps: true, answers: true, dark: true, ready: `document.querySelectorAll('.answers__item').length === 3` },
  { name: 'ask-answers', hash: askHref('quarter'), apps: true, answers: true, ready: `document.querySelector('.ask .btn--primary')?.disabled === false && ${says('Итоги ИИ · 3')} && ${says('«Прошлый итог» снят')}` },
  // Прошлый итог (Р-62): выше — снят сам, состав неизвестен; здесь — включён руками и стоит в тексте.
  {
    name: 'ask-past',
    hash: askHref('quarter'),
    apps: true,
    answers: true,
    ready: `document.querySelector('.ask .btn--primary')?.disabled === false && byText('button', 'Прошлый итог')`,
    then: `byText('button', 'Прошлый итог').click();`,
    opened: `byText('button', 'Прошлый итог').getAttribute('aria-pressed') === 'true'`,
  },
  { name: 'help', hash: '/help', apps: true, ready: `document.querySelector('.help .fold__btn')` },
  { name: 'last-week', hash: now('lastWeek'), apps: true, stale: true, ready: `${PERIOD_READY} && ${says('а посчитана не до конца — открой')}` },
  { name: 'last-month', hash: now('lastMonth'), apps: true, stale: true, ready: `${PERIOD_READY} && ${says('а данные только по')}` },
  // Давний срез: «Давно не проверялось» (Р-42) и план «по срезу от» (Р-55).
  { name: 'line-stale', hash: '/', apps: true, longAgo: true, ready: `${LINE_READY} && byText('button', ${JSON.stringify(STALE_TITLE)}) && ${says('по срезу от')}` },
  { name: 'divided', hash: now('thisMonth'), apps: true, longAgo: true, ready: `${PERIOD_READY} && byText('button', ${JSON.stringify(EMPTY_TITLE)})` },
  // Последними: свежие приложения убраны из «Семьи», остались только давние — живых нет.
  { name: 'calls-unknown', hash: '/', apps: true, onlyLongAgo: true, ready: `${LINE_READY} && ${says('Не известно: приложения давно не открывали')}` },
  { name: 'no-live', hash: now('thisMonth'), apps: true, onlyLongAgo: true, ready: `${ASLEEP_READY} && ${says(NOTHING_LIVE)}` },
  // Самыми последними: к давним добавлены два с битым срезом — не прочитаны, причина — под «Зовут» и в той же строке (Р-48).
  { name: 'line-unread', hash: '/', apps: true, unread: true, ready: `${LINE_READY} && ${says('Дальний затон — ')}` },
  { name: 'no-live-unread', hash: now('thisMonth'), apps: true, unread: true, ready: `${ASLEEP_READY} && ${says('Не прочитаны: Омут, Дальний затон.')}` },
]

const wanted = process.argv[2] ?? ''
const chosen = SCREENS.filter((screen) => screen.name.startsWith(wanted))
if (chosen.length === 0) {
  console.log(`Экрана «${wanted}» нет. Есть: ${SCREENS.map((screen) => screen.name).join(', ')}`)
  process.exit(1)
}

// ─── Браузер ───────────────────────────────────────────────────────────────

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

function findBrowser() {
  const found = BROWSERS.find((path) => path && existsSync(path))
  if (!found) throw new Error('Браузер на Chromium не найден. Укажите путь в переменной CHROME_PATH.')
  return found
}

/** Адрес собранного приложения. Заполняется, когда поднимется сервер. */
let APP = ''

/**
 * Сборка — в свою временную папку: дата сборки в ней закреплена, и в `dist/`
 * такой сборке делать нечего.
 */
async function startServer(outDir) {
  const define = { __BUILD_TIME__: JSON.stringify(NOW) }
  await build({ root: ROOT, logLevel: 'warn', define, build: { outDir, emptyOutDir: true } })
  const server = await preview({ root: ROOT, build: { outDir } })
  APP = server.resolvedUrls?.local?.[0] ?? ''
  if (!APP) {
    await server.close()
    throw new Error('Сервер просмотра не назвал адрес')
  }
  return server
}

/** Адрес вкладки в протоколе отладки. */
async function pageSocket() {
  for (let i = 0; i < 120; i++) {
    try {
      const tabs = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json())
      const page = tabs.find((tab) => tab.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {
      // Браузер ещё не открыл порт.
    }
    await sleep(250)
  }
  throw new Error('Браузер не отдал порт отладки')
}

/** Ошибки браузера и не открывшиеся экраны. Любая — код выхода 1. */
const problems = []

let socket
let seq = 0
const waiting = new Map()

function connect(url) {
  socket = new WebSocket(url)
  socket.onmessage = (event) => {
    const { id, method, params, result } = JSON.parse(event.data)
    if (id !== undefined) {
      waiting.get(id)?.(result)
      waiting.delete(id)
    } else if (method === 'Fetch.requestPaused') {
      void answer(params)
    } else if (method === 'Runtime.exceptionThrown') {
      problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      problems.push(params.args.map((arg) => arg.value ?? arg.description).join(' '))
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error' && !(historyMode === 'refuse' && isHistory(params.entry.url ?? ''))) {
      problems.push(`${params.entry.text} ${params.entry.url ?? ''}`.trim())
    }
  }
  return new Promise((done, fail) => {
    socket.onopen = done
    socket.onerror = () => fail(new Error('Нет связи с браузером'))
  })
}

/** Команда протокола. Ответ с ошибкой приходит без `result` — вернётся undefined. */
function send(method, params = {}) {
  const id = ++seq
  return new Promise((done) => {
    waiting.set(id, done)
    socket.send(JSON.stringify({ id, method, params }))
  })
}

const CORS = [
  { name: 'Access-Control-Allow-Origin', value: '*' },
  { name: 'Access-Control-Allow-Headers', value: 'Authorization, Accept, X-GitHub-Api-Version, Content-Type' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, OPTIONS' },
]

/** Запрос истории среза (Р-52): список версий или файл на коммите. */
const isHistory = (url) => /\/(commits\?|contents\/)/.test(url)

/** Как экран просит отвечать на историю — поле `history` экрана. */
let historyMode

/** Придержанные запросы истории: отпускаются, когда режим сменился. */
let held = []

function setHistoryMode(mode) {
  historyMode = mode
  const waiting = held
  held = []
  for (const params of waiting) void answer(params)
}

/** Своё — серверу просмотра, GitHub — подставному, остальное обрывается и считается ошибкой. */
async function answer({ requestId, request }) {
  if (request.url.startsWith(new URL(APP).origin)) {
    await send('Fetch.continueRequest', { requestId })
  } else if (!request.url.startsWith('https://api.github.com/')) {
    problems.push(`Запрос в сеть: ${request.url}`)
    await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
  } else if (request.method === 'OPTIONS') {
    await send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: CORS })
  } else if (historyMode === 'hold' && isHistory(request.url)) {
    held.push({ requestId, request })
  } else if (historyMode === 'refuse' && isHistory(request.url)) {
    await send('Fetch.fulfillRequest', { requestId, responseCode: 403, responseHeaders: CORS, body: Buffer.from('{}').toString('base64') })
  } else {
    const response = await github.fetch(request.url, { headers: request.headers })
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: response.status,
      responseHeaders: [...CORS, ...[...response.headers].map(([name, value]) => ({ name, value }))],
      body: Buffer.from(await response.text()).toString('base64'),
    })
  }
}

/** Помощники внутри каждого шага: `set` пишет в поле как человек — React слушает событие. */
const HELPERS = `
  const set = (el, value) => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const byText = (tag, label) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim() === label);
  const startsWith = (tag, prefix) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim().startsWith(prefix));
`

/** Выполняет выражение на странице. Исключение здесь — тоже ошибка. */
async function run(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (!result || result.exceptionDetails) {
    problems.push(result?.exceptionDetails.exception?.description ?? `протокол не ответил: ${expression.slice(0, 60)}`)
    return null
  }
  return result.result.value
}

const act = (body) => run(`(() => {${HELPERS}\n${body}\n})()`)

/** Ждёт, пока выражение на странице станет истинным. */
async function waitFor(expression, ms = 10_000) {
  for (let spent = 0; spent < ms; spent += 100) {
    const seen = await act(`return Boolean(${expression});`)
    if (seen !== false) return seen === true
    await sleep(100)
  }
  return false
}

/** Перерисовка после нажатия или смены окна: шрифты и два кадра. */
async function settle(ms = 0) {
  await sleep(ms)
  await run(`document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))`)
}

async function resize(width, height, scale = 1) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width <= MOBILE_UP_TO })
  await settle()
}

// ─── Замер ─────────────────────────────────────────────────────────────────

/**
 * Выполняется на странице. Нарушения вёрстки в окне этой ширины: что не так,
 * текст элемента, на сколько px. Блок, который прокручивается вбок
 * намеренно, и всё внутри него — не нарушение. У элемента за краем вложенные
 * не повторяются.
 */
function measure(width) {
  const found = []
  const name = (el) =>
    (el.innerText || el.getAttribute('aria-label') || el.className || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 60)
  const scrolls = (el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)
  const inScroller = (el) => {
    for (let up = el; up && up !== document.body; up = up.parentElement) if (scrolls(up)) return true
    return false
  }

  const page = document.documentElement
  const over = page.scrollWidth - page.clientWidth
  if (over > 0) found.push({ what: 'страница прокручивается вбок', element: 'страница', over })

  const outside = new Set()
  const labels = new Set()
  for (const el of document.body.querySelectorAll('*')) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || inScroller(el)) continue

    const box = el.getBoundingClientRect()
    const beyond = Math.max(-box.left, box.right - width)
    if (box.width > 0 && beyond > 0.5) {
      if (!outside.has(el.parentElement)) found.push({ what: 'за краем окна', element: name(el), over: Math.ceil(beyond) })
      outside.add(el)
    }

    // «Спросить ИИ» — кнопки и чипы, «Итоги ИИ» — кнопки, поля и строки списка, выпадающие списки, строки блоков и «Как было», шаги «Экрана периода», планы и узлы «Линии» — под палец, не ниже 44 px.
    if (box.height < 44 && el.matches('.ask .btn, .ask .chip, .answers .btn, .answers .field input, .answers .field textarea, .answers__item,.field select, .metric__link, .past .switch__btn, .period-view .btn, .line__plan, .line__past, .line-view .btn, .line-view .fold__btn')) {
      found.push({ what: 'ниже 44 px', element: name(el), over: Math.ceil(44 - box.height) })
    }

    // Кнопки, чипы и подписи — всё, у чего есть свой текст. У строчного
    // своей ширины нет: её держит ближайший блок.
    if (![...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim())) continue
    let place = el
    while (getComputedStyle(place).display === 'inline') place = place.parentElement
    if (labels.has(place)) continue
    labels.add(place)
    const wide = place.scrollWidth - place.clientWidth
    if (place !== document.body && wide > 0) found.push({ what: 'надпись шире своего места', element: name(place), over: wide })
  }
  return found
}

/** Все нарушения запуска: экран, вид, ширина и то, что вернул замер. */
const violations = []

const isKnown = (each) =>
  KNOWN.some((known) => known.screen === each.screen && known.width === each.width && known.element === each.element)

async function measureAll(screen, view) {
  for (const width of MEASURED) {
    await resize(width, HEIGHT)
    for (const each of (await run(`(${measure})(${width})`)) ?? []) violations.push({ screen, view, width, ...each })
  }
}

// ─── Снимки ────────────────────────────────────────────────────────────────

let taken = 0

/** Снимок во всю высоту: окно растёт до страницы, и нижняя панель остаётся внизу. */
async function shoot(screen, view, width) {
  const scale = width === PHONE ? 2 : 1
  await resize(width, HEIGHT, scale)
  await resize(width, await run('document.documentElement.scrollHeight'), scale)
  // Страница, вылезшая вбок, растягивает окно телефона и вниз: без этого
  // нижняя панель обрезалась бы.
  const height = await run('Math.max(document.documentElement.scrollHeight, innerHeight)')
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  })
  const file = `${screen}-${view}-${width}.png`
  if (!shot?.data) {
    problems.push(`снимок ${file} не получился`)
    return
  }
  writeFileSync(join(OUT, file), Buffer.from(shot.data, 'base64'))
  taken++
}

/** Раскрыть все блоки, и вложенные тоже. Раскрытое помечается, чтобы вернуть как было. */
async function unfold() {
  for (let depth = 0; depth < 5; depth++) {
    const closed = await act(`
      const closed = [...document.querySelectorAll('.fold__btn[aria-expanded=false]')];
      for (const el of closed) { el.dataset.shots = ''; el.click(); }
      return closed.length;
    `)
    if (!closed) return
    await settle(300)
  }
}

/** Свернуть раскрытое, вложенные — первыми: следующий экран открывается в своём виде. */
async function foldBack() {
  await act(`
    for (const el of [...document.querySelectorAll('.fold__btn[data-shots]')].reverse()) {
      delete el.dataset.shots;
      el.click();
    }
  `)
  await settle(300)
}

const setTheme = (value) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] })

/** Прежний экран оставил историю непрочитанной или с отказом: следующему — новый запуск. */
let isHistorySpoiled = false

/** Связка для снимка формы — в базе. */
let isBundlePut = false

/** Выдуманные итоги ИИ — в базе. */
let areAnswersPut = false

async function show(screen) {
  setHistoryMode(screen.history)
  setPlans(screen.noPlans === true)
  if (screen.errors) addErrors()
  await setTheme(screen.dark ? 'dark' : 'light')
  await resize(PHONE, HEIGHT)
  await act(`location.hash = ${JSON.stringify(screen.hash)};`)
  if (screen.history) await run(FORGET_HISTORY)
  const isBundleMoved = isBundlePut !== (screen.bundle === true)
  if (isBundleMoved) {
    isBundlePut = !isBundlePut
    await run(setBundle(isBundlePut))
  }
  const areAnswersMoved = areAnswersPut !== (screen.answers === true)
  if (areAnswersMoved) {
    areAnswersPut = !areAnswersPut
    await run(setAnswers(areAnswersPut))
  }
  if (screen.history || isHistorySpoiled || isBundleMoved || areAnswersMoved) await send('Page.reload')
  isHistorySpoiled = screen.history !== undefined
  await sleep(500)
  let opened = await waitFor(screen.ready)
  if (opened && screen.then) {
    await act(screen.then)
    await settle(300)
    opened = await waitFor(screen.opened)
  }
  if (!opened) {
    problems.push(`экран «${screen.name}» не открылся`)
    return
  }
  await settle(300)

  await shoot(screen.name, 'start', PHONE)
  await shoot(screen.name, 'start', DESKTOP)
  await measureAll(screen.name, 'start')

  if (!(await run(`Boolean(document.querySelector('.fold__btn'))`))) return
  await resize(PHONE, HEIGHT)
  await unfold()
  await shoot(screen.name, 'open', PHONE)
  await measureAll(screen.name, 'open')
  await foldBack()
  if (screen.after) await act(screen.after)
}

/** Приложение — формой «Семьи». */
async function addApp(name, repo, site) {
  await act(`location.hash = '/family';`)
  const add = `byText('button', 'Добавить приложение')`
  await waitFor(add)
  await act(`${add}.click();`)
  await waitFor(`document.querySelector('input[name=name]')`)
  await act(`
    set(document.querySelector('input[name=name]'), ${JSON.stringify(name)});
    set(document.querySelector('input[name=dataRepo]'), ${JSON.stringify(repo)});
    set(document.querySelector('input[name=site]'), ${JSON.stringify(site)});
  `)
  await sleep(100)
  await act(`byText('button', 'Сохранить').click();`)
  await waitFor(`!document.querySelector('input[name=name]')`)
}

/** Убрать приложение — кнопкой в его блоке «Семьи». */
async function dropApp(name) {
  await act(`location.hash = '/family';`)
  const block = `byText('button', ${JSON.stringify(name)})?.closest('section')`
  const drop = `[...(${block}?.querySelectorAll('.btn--danger') ?? [])].find((el) => el.textContent === 'Убрать')`
  if (!(await waitFor(drop))) throw new Error(`«${name}» в «Семье» не нашлось`)
  await act(`window.confirm = () => true; ${drop}.click();`)
  if (!(await waitFor(`!${block}`))) throw new Error(`«${name}» не убралось`)
}

/** Два приложения и выдуманный токен — в «Синхронизации». */
async function addData() {
  await addApp('Полка', SHELF, 'https://example.org/shelf/')
  await addApp('Пруд', POND, 'https://example.org/pond/')

  const token = `document.querySelector('input[type=password]')`
  await act(`location.hash = '/settings';`)
  await waitFor(`byText('button', 'Синхронизация')`)
  await act(`byText('button', 'Синхронизация').click();`)
  await waitFor(`document.querySelector('.check input')`)
  await act(`document.querySelector('.check input').click();`)
  await waitFor(token)
  await act(`set(${token}, ${JSON.stringify(TOKEN)});`)
  await sleep(300)
  // Токен записывается, когда уходят с поля (Я-67 ядра).
  await act(`${token}.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`)
  await sleep(500)
  await act(`byText('button', 'Синхронизация').click();`)
  await sleep(300)

  // Срезы прочитаны и легли в архив: экран один и тот же, снимают его одного или со всеми.
  await act(`location.hash = '/';`)
  if (!(await waitFor(LINE_READY))) throw new Error('Выдуманные срезы не прочитались')
  await run(ADD_ARCHIVE)
  // Архив положен мимо приложения: узлы «Линии» соберутся заново после чтения.
  await act(`byText('button', 'Обновить').click();`)
  if (!(await waitFor(`byText('time', 'Октябрь 2026')`))) throw new Error('Архив на «Линии» не появился')
}

/** Часы страницы стоят: `new Date()` и `Date.now()` — всегда `NOW`. */
const CLOCK = `{
  const now = Date.parse(${JSON.stringify(NOW)});
  globalThis.Date = new Proxy(Date, {
    construct: (target, args, self) => Reflect.construct(target, args.length === 0 ? [now] : args, self),
    apply: (target) => new target(now).toString(),
    get: (target, key) => (key === 'now' ? () => now : Reflect.get(target, key)),
  });
}`

async function takeAll() {
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] })
  await send('Emulation.setTimezoneOverride', { timezoneId: TIMEZONE })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK })
  await resize(PHONE, HEIGHT)
  await send('Page.navigate', { url: APP })
  await sleep(500)
  if (!(await waitFor(`document.querySelector('nav.tabs')`))) throw new Error('Приложение не открылось')

  for (const screen of chosen.filter((each) => !each.apps)) await show(screen)
  const rest = chosen.filter((each) => each.apps)
  if (rest.length === 0) return
  await addData()
  for (const screen of rest.filter((each) => !each.stale && !each.longAgo && !each.onlyLongAgo && !each.unread)) await show(screen)
  const stale = rest.filter((each) => each.stale)
  const longAgo = rest.filter((each) => each.longAgo)
  const onlyLongAgo = rest.filter((each) => each.onlyLongAgo)
  const unread = rest.filter((each) => each.unread)
  if (stale.length + longAgo.length + onlyLongAgo.length + unread.length === 0) return
  await addApp('Луг', MEADOW, 'https://example.org/meadow/')
  for (const screen of stale) await show(screen)
  if (longAgo.length + onlyLongAgo.length + unread.length === 0) return
  await addApp('Роща', GROVE, 'https://example.org/grove/')
  await addApp('Овраг', RAVINE, 'https://example.org/ravine/')
  await addApp('Ручей', BROOK, 'https://example.org/brook/')
  for (const screen of longAgo) await show(screen)
  if (onlyLongAgo.length + unread.length === 0) return
  for (const name of ['Полка', 'Пруд', 'Луг']) await dropApp(name)
  for (const screen of onlyLongAgo) await show(screen)
  if (unread.length === 0) return
  await addApp('Омут', POOL, 'https://example.org/pool/')
  await addApp('Дальний затон', BACKWATER, 'https://example.org/backwater/')
  for (const screen of unread) await show(screen)
}

// ─── Запуск ────────────────────────────────────────────────────────────────

let server
let browser
const temp = mkdtempSync(join(tmpdir(), 'shots-'))

try {
  server = await startServer(join(temp, 'dist'))
  // Снимки прошлого полного запуска не смешиваются с новыми.
  if (wanted === '') rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  browser = spawn(
    findBrowser(),
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${join(temp, 'profile')}`,
      '--no-first-run',
      '--disable-gpu',
      '--hide-scrollbars',
      // Мимо подставного GitHub в сеть не уйдёт и работник: чужих имён браузер не знает.
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  await connect(await pageSocket())
  await takeAll()
} catch (failure) {
  problems.push(failure instanceof Error ? failure.message : String(failure))
} finally {
  socket?.close()
  browser?.kill()
  await server?.close()
}

// Браузер отпускает профиль не мгновенно. Не удалилось — уберётся с временными.
await sleep(500)
try {
  rmSync(temp, { recursive: true, force: true })
} catch {
  // Останется во временных файлах.
}

const line = (each) => `  ${each.screen} · ${each.view} · ${each.width} px · ${each.what}: «${each.element}» на ${each.over} px`
const known = violations.filter(isKnown)
const fresh = violations.filter((each) => !isKnown(each))

if (known.length > 0) console.log(['\nИзвестные нарушения (KNOWN):', ...known.map(line)].join('\n'))
if (fresh.length > 0) console.log(['\nНовые нарушения вёрстки:', ...fresh.map(line)].join('\n'))
if (problems.length > 0) console.log(['\nОшибки:', ...problems.map((problem) => `  ${problem}`)].join('\n'))

const bad = fresh.length > 0 || problems.length > 0
console.log(
  `\n${bad ? 'Не прошло' : 'Прошло'}: экранов ${chosen.length}, снимков ${taken} в shots/, ` +
    `нарушений новых ${fresh.length}, известных ${known.length}, ошибок ${problems.length}`,
)
process.exit(bad ? 1 : 0)
