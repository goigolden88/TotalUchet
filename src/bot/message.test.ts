import { describe, expect, it } from 'vitest'
import type { App } from '../app/model.ts'
import { buildSummary, type Metric, type NameList, type Summary } from '../shared/core/summary.ts'
import { shelfSummary, type Session } from '../shared/testing/shelf.ts'
import { formatMoney } from '../view/values.ts'
import {
  BAR_CHAR,
  BAR_WIDTH,
  barText,
  botMessage,
  escapeHtml,
  listProblemMessage,
  MESSAGE_LIMIT,
  READ_TOKEN_SECRET,
  type AppRead,
  type MessageInput,
} from './message.ts'

/** Выдуманные приложения и срезы «Полки» ядра (Р-01). 28.09.2026 — понедельник. */
const TODAY = '2026-09-28'
const SHELF: App = { id: 'A1', updatedAt: '', name: 'Полка', dataRepo: 'someone/shelf-data', site: 'https://example.org/shelf/', order: 1 }
const POND: App = { id: 'A2', updatedAt: '', name: 'Пруд', dataRepo: 'someone/pond-data', site: 'https://example.org/pond/', order: 2 }

const SESSIONS: Session[] = [
  { id: 's1', updatedAt: '2026-09-23T08:00:00.000Z', date: '2026-09-22', bookId: 'b', minutes: 25 },
  { id: 's2', updatedAt: '2026-09-27T08:00:00.000Z', date: '2026-09-26', bookId: 'b', minutes: 90 },
]

/** Понедельник, срез воскресенья: неделя закончилась, а её вечер в срез не вошёл (Р-39). */
const SUNDAY = 'Неделя закончилась 27.09, а посчитана не до конца — открой приложение с сетью'

/** Срез, посчитанный в воскресенье: его «идущая неделя» — наша прошлая. */
function summaryOn(day: string, books: { addedOn: string | null }[] = []): Summary {
  const data = {
    sessions: SESSIONS.filter((session) => session.date <= day),
    books: books.map((book, index) => ({ id: `b${index}`, updatedAt: '', title: 'x', addedOn: book.addedOn })),
  }
  return buildSummary(shelfSummary(data, day), data, day)
}

function input(reads: AppRead[], over: Partial<MessageInput> = {}): MessageInput {
  return { title: 'Мой учёт', summaryUrl: 'https://example.org/meta/', choice: 'lastWeek', today: TODAY, reads, tokenExpires: null, ...over }
}

function text(reads: AppRead[], over: Partial<MessageInput> = {}): string {
  return botMessage(input(reads, over))
    .map((part) => part.html)
    .join('\n')
}

describe('сообщение бота — то же, что «Сводка» (Р-26)', () => {
  it('шапка, «Зовут», блок приложения, ссылка на «Сводку» — одним сообщением со звуком', () => {
    const parts = botMessage(input([{ app: SHELF, kind: 'read', summary: summaryOn('2026-09-27', [{ addedOn: null }]) }]))
    expect(parts).toHaveLength(1)
    expect(parts[0]?.silent).toBe(false)
    const html = parts[0]?.html ?? ''
    expect(html).toContain('<b>Мой учёт</b>\nПрошлая неделя · ')
    expect(html).toContain('<b>Зовут</b>: Полка')
    expect(html).toContain('Книги без даты · <b>1</b> · за 27.09 — <a href="https://example.org/shelf/#/books">открыть</a>')
    expect(html).toContain(
      `<b>Полка</b>\nпосчитано 27.09 · по записям по 27.09\n${SUNDAY}\n<blockquote expandable>Чтение — 1 ч 55 мин\n<i>по 2 сеансам</i></blockquote>`,
    )
    expect(html.endsWith('<a href="https://example.org/meta/">Открыть «Мой учёт»</a>')).toBe(true)
  })

  it('прошлый месяц — отрезок месяца', () => {
    expect(text([{ app: SHELF, kind: 'read', summary: summaryOn('2026-09-27') }], { choice: 'lastMonth', today: '2026-10-01' })).toContain(
      'Прошлый месяц · ',
    )
  })

  it('идущая неделя — «Эта неделя», у приложения «идёт, по», как на «Сводке» (Р-44)', () => {
    // 27.09.2026 — воскресенье: неделя собрана по субботу.
    const html = text([{ app: SHELF, kind: 'read', summary: summaryOn('2026-09-26') }], { choice: 'thisWeek', today: '2026-09-27' })
    expect(html).toContain('<b>Мой учёт</b>\nЭта неделя · 21–27 сентября 2026')
    expect(html).toContain('\nидёт, по 26.09\n<blockquote expandable>Чтение — 1 ч 55 мин')
  })

  it('приложения в порядке человека; ошибка одного — строкой в его блоке, остальные как обычно', () => {
    const html = text([
      { app: POND, kind: 'failed', text: 'срез не отдаёт', badToken: false, notGiven: true },
      { app: SHELF, kind: 'read', summary: summaryOn('2026-09-27') },
    ])
    expect(html.indexOf('<b>Полка</b>\nпосчитано')).toBeLessThan(html.indexOf('<b>Пруд</b>\nсрез не отдаёт'))
  })

  it('никто не зовёт — «не зовут», не «всё сделано» (Я-21)', () => {
    const quiet = { ...summaryOn('2026-09-27'), attention: [] }
    expect(text([{ app: SHELF, kind: 'read', summary: quiet }])).toContain('<b>Зовут</b>\nПриложения сейчас не зовут.')
  })

  it('никто не зовёт, а кого-то не прочитали — он назван; «срез не отдаёт» — нет (Р-63)', () => {
    const shelf: AppRead = { app: SHELF, kind: 'read', summary: { ...summaryOn('2026-09-27'), attention: [] } }
    const cart: App = { ...POND, name: 'Тележка & <Ко>' }
    const failed = (notGiven: boolean): AppRead => ({ app: cart, kind: 'failed', text: 'GitHub ответил 500', badToken: false, notGiven })
    const html = text([failed(false), shelf])
    expect(html).toContain('<b>Зовут</b>\nНе зовут — из прочитанных. Не прочитаны: Тележка &amp; &lt;Ко&gt;.\n')
    expect(html).not.toContain('сейчас не зовут')
    expect(text([failed(true), shelf])).toContain('<b>Зовут</b>\nПриложения сейчас не зовут.')
  })

  it('ни одного среза — «Зовут» молчит', () => {
    expect(text([{ app: SHELF, kind: 'failed', text: 'срез не отдаёт', badToken: false, notGiven: true }])).not.toContain('Зовут')
  })

  it('срез старше недели — «Давно не открывали» с днём, не соседняя неделя (Р-45)', () => {
    const html = text([{ app: SHELF, kind: 'read', summary: summaryOn('2026-09-10') }])
    expect(html).toContain('\n\n<b>Давно не открывали</b>: Полка — с 10.09\n\n')
    expect(html).not.toContain('<b>Полка</b>\nпосчитано')
  })

  it('подписи и основания экранируются', () => {
    const odd: Summary = {
      ...summaryOn('2026-09-27'),
      attention: [],
      periods: summaryOn('2026-09-27').periods.map((period) =>
        'unknown' in period.metrics ? period : { ...period, metrics: [{ key: 'k', label: 'A <b> & C', value: { n: 1, unit: 'count' }, basis: '"x" < y' }] },
      ),
    }
    const html = text([{ app: { ...SHELF, name: 'Полка & <Ко>' }, kind: 'read', summary: odd }])
    expect(html).toContain('<b>Полка &amp; &lt;Ко&gt;</b>')
    expect(html).toContain('A &lt;b&gt; &amp; C — 1\n<i>&quot;x&quot; &lt; y</i>')
    expect(escapeHtml('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;')
  })

  it('ни одного числа, которого нет в срезе: строки — только строки хозяина (Я-15)', () => {
    const html = text([
      { app: SHELF, kind: 'read', summary: summaryOn('2026-09-27') },
      { app: POND, kind: 'read', summary: summaryOn('2026-09-27') },
    ])
    // Две «Полки» по 1 ч 55 мин — и ни одной суммы 3 ч 50 мин.
    expect(html.match(/1 ч 55 мин/g)).toHaveLength(2)
    expect(html).not.toContain('3 ч 50 мин')
  })
})

describe('«Зовут»: давние срезы — отдельно (Р-42)', () => {
  const STALE = '2026-09-10'
  const call = (site: string, day: string) =>
    `Книги без даты · <b>1</b> · за ${day} — <a href="https://example.org/${site}/#/books">открыть</a>\n<i>по датам добавления всех книг</i>`

  const quietOn = (day: string): Summary => ({ ...summaryOn(day), attention: [] })

  it('снаружи — зовущие по свежим и давние одной строкой; пункты тех и других — в одной цитате', () => {
    const html = text([
      { app: SHELF, kind: 'read', summary: summaryOn('2026-09-27', [{ addedOn: null }]) },
      { app: POND, kind: 'read', summary: summaryOn(STALE, [{ addedOn: null }]) },
    ])
    expect(html).toContain(
      '<b>Зовут</b>: Полка\nДавно не проверялось: Пруд (10.09)\n' +
        `<blockquote expandable><b>Полка</b>\n${call('shelf', '27.09')}\n<b>Пруд</b> · посчитано 10.09\n${call('pond', '10.09')}</blockquote>`,
    )
  })

  it('свежий без пунктов и давний без пунктов — «не зовут»; давнего называет только «Давно не открывали» (Р-45)', () => {
    const html = text([
      { app: SHELF, kind: 'read', summary: quietOn('2026-09-27') },
      { app: POND, kind: 'read', summary: quietOn(STALE) },
    ])
    expect(html).toContain('<b>Зовут</b>\nПриложения сейчас не зовут.\n\n<b>Полка</b>')
    expect(html).not.toContain('Давно не проверялось')
    expect(html).toContain('<b>Давно не открывали</b>: Пруд — с 10.09')
  })

  it('все давние — «не известно», а не «не зовут»', () => {
    const html = text([
      { app: SHELF, kind: 'read', summary: quietOn(STALE) },
      { app: { ...POND, name: 'Пруд & <Ко>' }, kind: 'read', summary: summaryOn('2026-09-08', [{ addedOn: null }]) },
    ])
    expect(html).toContain(
      '<b>Зовут</b>\nНе известно: приложения давно не открывали.\n' +
        'Давно не проверялось: Пруд &amp; &lt;Ко&gt; (08.09)\n' +
        `<blockquote expandable><b>Пруд &amp; &lt;Ко&gt;</b> · посчитано 08.09\n${call('pond', '08.09')}</blockquote>`,
    )
    expect(html).toContain('<b>Давно не открывали</b>: Полка — с 10.09, Пруд &amp; &lt;Ко&gt; — с 08.09')
    expect(html).not.toContain('не зовут')
  })
})

describe('живые — блоками, остальные — одной строкой на группу (Р-45)', () => {
  const quiet = (day: string): Summary => ({ ...summaryOn(day), attention: [] })
  const app = (order: number, name: string): App => ({ ...SHELF, id: `B${order}`, name, order })
  const zeros = (): Summary => {
    const base = quiet('2026-09-27')
    const metrics: Metric[] = [{ key: 'k', label: 'Прогулки', value: { n: 0, unit: 'count' }, basis: 'по записям' }]
    return { ...base, periods: base.periods.map((period) => ({ ...period, metrics })) }
  }

  it('две спящие — одна строка; живое — выше них, хоть по порядку человека и последнее', () => {
    const parts = botMessage(
      input([
        { app: app(1, 'Луг'), kind: 'read', summary: quiet('2026-09-10') },
        { app: app(2, 'Роща'), kind: 'read', summary: quiet('2026-08-20') },
        { app: app(3, 'Ручей'), kind: 'read', summary: zeros() },
        { app: app(4, 'Полка'), kind: 'read', summary: quiet('2026-09-27') },
      ]),
    )
    expect(parts.map((part) => part.silent)).toEqual([false])
    const html = parts[0]?.html ?? ''
    expect(html).toContain('</blockquote>\n\n<b>Без записей за этот отрезок</b>: Ручей\n<b>Давно не открывали</b>: Луг — с 10.09, Роща — с 20.08\n\n<a ')
    expect(html.indexOf('<b>Полка</b>\nпосчитано')).toBeLessThan(html.indexOf('Без записей'))
    expect(html).not.toContain('Прогулки')
  })

  it('живых нет — одна часть без звука и короче 600 знаков при пяти приложениях', () => {
    const reads: AppRead[] = ['Полка', 'Пруд', 'Луг', 'Роща', 'Ручей'].map((name, index) => ({
      app: app(index, name),
      kind: 'read',
      summary: index === 4 ? zeros() : quiet('2026-08-20'),
    }))
    const parts = botMessage(input(reads))
    expect(parts).toHaveLength(1)
    expect(parts[0]?.silent).toBe(true)
    expect(parts[0]?.html.length).toBeLessThan(600)
    expect(parts[0]?.html).toContain('<b>Зовут</b>\nПриложения сейчас не зовут.')
    expect(parts[0]?.html).not.toContain('<blockquote')
  })

  it('ни одного среза не прочитано — со звуком: это поломка, а не тихая неделя', () => {
    const parts = botMessage(input([{ app: SHELF, kind: 'failed', text: 'нет связи', badToken: false, notGiven: false }]))
    expect(parts.map((part) => part.silent)).toEqual([false])
  })

  describe('живых нет: без звука — только когда не прочитанных нет (Р-48)', () => {
    const empty: AppRead = { app: app(1, 'Ручей'), kind: 'read', summary: zeros() }
    const asleep: AppRead = { app: app(2, 'Луг'), kind: 'read', summary: quiet('2026-08-20') }
    const live: AppRead = { app: app(3, 'Полка'), kind: 'read', summary: quiet('2026-09-27') }
    const notGiven: AppRead = { app: app(4, 'Пруд'), kind: 'failed', text: 'срез не отдаёт', badToken: false, notGiven: true }
    const failed: AppRead = { app: app(5, 'Роща'), kind: 'failed', text: 'токен не видит репозиторий', badToken: false, notGiven: false }
    const badToken: AppRead = { ...failed, text: 'токен не принят', badToken: true }
    const silent = (...reads: AppRead[]) => botMessage(input(reads)).map((part) => part.silent)

    it('все прочитаны или срез не отдают — без звука', () => {
      expect(silent(empty, asleep)).toEqual([true])
      expect(silent(empty, asleep, notGiven)).toEqual([true])
    })

    it('спят все — слова на экране другие, а бот, как и прежде, без звука (Р-63)', () => {
      expect(silent(asleep)).toEqual([true])
      expect(silent(asleep, notGiven)).toEqual([true])
      expect(silent(asleep, failed)).toEqual([false])
    })

    it('хоть одно не прочиталось — со звуком, причина в тексте', () => {
      expect(silent(empty, asleep, failed)).toEqual([false])
      expect(silent(empty, notGiven, badToken)).toEqual([false])
      expect(text([empty, failed])).toContain('<b>Роща</b>\nтокен не видит репозиторий')
    })

    it('не прочиталось ни одно — со звуком; срез не отдаёт ни одно — тоже: сказать «ничего нет» не из чего (Я-21)', () => {
      expect(silent(failed)).toEqual([false])
      expect(silent(badToken)).toEqual([false])
      expect(silent(notGiven)).toEqual([false])
    })

    it('живое есть — со звуком, прочитаны остальные или нет', () => {
      expect(silent(live, empty)).toEqual([false])
      expect(silent(live, failed)).toEqual([false])
    })
  })

  it('идущая неделя — рядом прошлая, теми же словами, что на экране', () => {
    const sessions = [...SESSIONS, { id: 's0', updatedAt: '2026-09-17T08:00:00.000Z', date: '2026-09-16', bookId: 'b', minutes: 40 }]
    const summary = buildSummary(shelfSummary({ sessions, books: [] }, '2026-09-27'), {}, '2026-09-27')
    const html = text([{ app: SHELF, kind: 'read', summary }], { choice: 'thisWeek', today: '2026-09-27' })
    expect(html).toContain('Чтение — 1 ч 55 мин · за всю прошлую — 40 мин\n<i>')
    expect(text([{ app: SHELF, kind: 'read', summary }])).not.toContain('за всю прошлую')
  })
})

describe('списки названий — снаружи цитаты (Я-43, Р-31)', () => {
  /** Выдуманные списки выдуманной «Полки» (Р-01). */
  const LISTS: NameList[] = [
    { key: 'shelf.reading', label: 'Читаю', names: ['Яблоко', 'Борода'], link: '/reading', basis: '2 книги со статусом «читаю»' },
    { key: 'shelf.next', label: 'Что почитать', names: [], link: '/next', basis: 'в «прочитать» пусто' },
  ]
  const withLists = (day: string): Summary => ({ ...summaryOn(day), lists: LISTS })

  it('сразу под шапкой приложения, до цитаты; пустой список — подпись и основание', () => {
    const html = text([{ app: SHELF, kind: 'read', summary: withLists('2026-09-27') }])
    expect(html).toContain(
      `<b>Полка</b>\nпосчитано 27.09 · по записям по 27.09\n${SUNDAY}\n` +
        '<b>Читаю</b>: Яблоко, Борода\n<i>2 книги со статусом «читаю»</i>\n' +
        '<b>Что почитать</b>\n<i>в «прочитать» пусто</i>\n' +
        '<blockquote expandable>Чтение — 1 ч 55 мин',
    )
    const quoted = html.match(/<blockquote[^>]*>[\s\S]*?<\/blockquote>/g) ?? []
    for (const each of quoted) expect(each).not.toContain('Яблоко')
  })

  it('в недельном и месячном сообщении', () => {
    for (const over of [{ choice: 'lastWeek' as const }, { choice: 'lastMonth' as const, today: '2026-10-01' }]) {
      expect(text([{ app: SHELF, kind: 'read', summary: withLists('2026-09-27') }], over)).toContain('<b>Читаю</b>: Яблоко, Борода')
    }
  })

  it('отрезка нет в срезе — приложение одной строкой, списков в сообщении нет (Р-45)', () => {
    const html = text([{ app: SHELF, kind: 'read', summary: { ...summaryOn('2026-09-10'), lists: LISTS } }])
    expect(html).toContain('<b>Давно не открывали</b>: Полка — с 10.09')
    expect(html).not.toContain('Яблоко')
  })

  it('нет раздела — блок как прежде', () => {
    expect(text([{ app: SHELF, kind: 'read', summary: summaryOn('2026-09-27') }])).toContain(
      `<b>Полка</b>\nпосчитано 27.09 · по записям по 27.09\n${SUNDAY}\n<blockquote expandable>`,
    )
  })

  it('подпись, названия и основание экранируются', () => {
    const odd: NameList = { key: 'k', label: 'A & <B>', names: ['<i>x</i>', 'y & z'], link: '/', basis: '"q" < r' }
    const html = text([{ app: SHELF, kind: 'read', summary: { ...summaryOn('2026-09-27'), lists: [odd] } }])
    expect(html).toContain('<b>A &amp; &lt;B&gt;</b>: &lt;i&gt;x&lt;/i&gt;, y &amp; z\n<i>&quot;q&quot; &lt; r</i>')
  })
})

describe('токен бота (Р-29)', () => {
  it('401 у всех — одна строка наверху вместо блоков', () => {
    const html = text([
      { app: SHELF, kind: 'failed', text: 'токен не принят', badToken: true, notGiven: false },
      { app: POND, kind: 'failed', text: 'токен не принят', badToken: true, notGiven: false },
    ])
    expect(html).toContain(`Токен бота не принят — истёк или отозван. Выпусти новый и впиши в секрет ${READ_TOKEN_SECRET}.`)
    expect(html).not.toContain('<b>Полка</b>')
  })

  it('401 у одного — строкой в его блоке', () => {
    const html = text([
      { app: SHELF, kind: 'failed', text: 'токен не принят', badToken: true, notGiven: false },
      { app: POND, kind: 'read', summary: summaryOn('2026-09-27') },
    ])
    expect(html).not.toContain('Токен бота не принят')
    expect(html).toContain('<b>Полка</b>\nтокен не принят')
  })

  it('истекает через 30 дней или раньше — строка в шапке; позже — нет', () => {
    const reads: AppRead[] = [{ app: SHELF, kind: 'read', summary: summaryOn('2026-09-27') }]
    expect(text(reads, { tokenExpires: '2026-10-28' })).toContain('Токен бота истекает 28.10 — выпусти новый и впиши в секрет READ_TOKEN.')
    expect(text(reads, { tokenExpires: '2026-10-29' })).not.toContain('истекает')
  })
})

describe('полосы у строк серии (Р-35)', () => {
  /** Выдуманные строки прошлой недели «Полки» в форме ключей «Делу Время» (Р-01). */
  function withRows(metrics: Metric[]): Summary {
    const base = summaryOn('2026-09-27')
    return { ...base, attention: [], periods: base.periods.map((period) => ({ ...period, metrics })) }
  }
  const minutes = (key: string, n: number): Metric => ({ key, label: key, value: { n, unit: 'minutes' }, basis: `основание ${key}` })
  const count = (key: string, n: number): Metric => ({ key, label: key, value: { n, unit: 'count' }, basis: `основание ${key}` })
  const unknown = (key: string): Metric => ({ key, label: key, value: { unknown: 'no-data', text: 'записей нет' }, basis: `основание ${key}` })
  const bar = (length: number) => BAR_CHAR.repeat(length)

  it('полоса — между строкой и основанием; наибольшая — 10 делений; «Всего», «Без группы», план — без полосы; ноль и «не известно» — счётом в конце (Р-45)', () => {
    const html = text([
      {
        app: SHELF,
        kind: 'read',
        summary: withRows([
          minutes('time.total', 210),
          minutes('time.group.beta', 30),
          minutes('time.ungrouped', 60),
          minutes('time.group.alpha', 120),
          minutes('time.group.gamma', 0),
          unknown('time.group.delta'),
          count('plan.planned', 5),
          count('plan.done', 3),
        ]),
      },
    ])
    expect(BAR_WIDTH).toBe(10)
    expect(html).toContain(
      '<blockquote expandable>time.total — 3 ч 30 мин\n<i>основание time.total</i>\n' +
        `time.group.beta — 30 мин\n${bar(3)}\n<i>основание time.group.beta</i>\n` +
        'time.ungrouped — 1 ч\n<i>основание time.ungrouped</i>\n' +
        `time.group.alpha — 2 ч\n${bar(BAR_WIDTH)}\n<i>основание time.group.alpha</i>\n` +
        'plan.planned — 5\n<i>основание plan.planned</i>\n' +
        'plan.done — 3\n<i>основание plan.done</i>\n' +
        'Ещё нулевых: 1 · не известно: 1</blockquote>',
    )
  })

  it('траты по видам одной валюты — полосы `▇` (Р-38); общая трата и чужая валюта — без полосы, новых чисел нет', () => {
    const money = (key: string, amount: number, currency = 'RUB'): Metric => ({
      key,
      label: key,
      value: { money: amount, currency },
      basis: `основание ${key}`,
    })
    const html = text([
      {
        app: SHELF,
        kind: 'read',
        summary: withRows([
          money('cart.spend', 500_000),
          money('cart.spend.fuel', 100_000),
          money('cart.spend.repair', 400_000),
          money('cart.trip.toll', 30_000, 'RUB'),
          money('cart.trip.ferry', 20_000, 'EUR'),
        ]),
      },
    ])
    const rub = (amount: number) => formatMoney(amount, 'RUB')
    expect(html).toContain(
      `<blockquote expandable>cart.spend — ${rub(500_000)}\n<i>основание cart.spend</i>\n` +
        `cart.spend.fuel — ${rub(100_000)}\n${bar(3)}\n<i>основание cart.spend.fuel</i>\n` +
        `cart.spend.repair — ${rub(400_000)}\n${bar(BAR_WIDTH)}\n<i>основание cart.spend.repair</i>\n` +
        `cart.trip.toll — ${rub(30_000)}\n<i>основание cart.trip.toll</i>\n` +
        `cart.trip.ferry — ${formatMoney(20_000, 'EUR')}\n<i>основание cart.trip.ferry</i></blockquote>`,
    )
  })

  it('малое значение — хоть одно деление', () => {
    expect(barText(0.01)).toBe(bar(1))
    expect(barText(0.5)).toBe(bar(5))
    expect(barText(1)).toBe(bar(BAR_WIDTH))
  })

  it('не влезло — делится по строкам, полоса не отрывается от своей строки', () => {
    const metrics = Array.from({ length: 40 }, (_, index) => ({ ...minutes(`time.group.k${index}`, index + 1), basis: 'основание '.repeat(20) }))
    const parts = botMessage(input([{ app: SHELF, kind: 'read', summary: withRows(metrics) }]))
    for (const part of parts) expect(part.html.length).toBeLessThanOrEqual(MESSAGE_LIMIT)
    const quotes = parts.flatMap((part) => [...part.html.matchAll(/<blockquote expandable>([\s\S]*?)<\/blockquote>/g)].map((match) => match[1] ?? ''))
    expect(quotes.length).toBeGreaterThan(1)
    for (const quoted of quotes) {
      const lines = quoted.split('\n')
      expect(lines.length % 3).toBe(0)
      for (let index = 0; index < lines.length; index += 3) {
        expect(lines[index]).toMatch(/^time\.group\.k\d+ — /)
        expect(lines[index + 1]).toMatch(new RegExp(`^${BAR_CHAR}+$`))
        expect(lines[index + 2]).toMatch(/^<i>/)
      }
    }
    expect(parts.map((part) => part.html).join('\n')).toContain(`time.group.k39 — 40 мин\n${bar(BAR_WIDTH)}\n`)
  })
})

describe('лимит Телеграма (Р-26)', () => {
  /** Срез с `rows` строками длинного основания в прошлой неделе. */
  function wide(rows: number): Summary {
    const base = summaryOn('2026-09-27')
    const metrics = Array.from({ length: rows }, (_, index) => ({
      key: `k${index}`,
      label: `Строка ${index}`,
      value: { n: index, unit: 'count' as const },
      basis: 'основание '.repeat(20),
    }))
    return { ...base, attention: [], periods: base.periods.map((period) => ({ ...period, metrics })) }
  }

  it('не влезло — продолжение без звука, приложения не рвутся', () => {
    const parts = botMessage(
      input([
        { app: SHELF, kind: 'read', summary: wide(12) },
        { app: POND, kind: 'read', summary: wide(12) },
      ]),
    )
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.map((part) => part.silent)).toEqual([false, ...parts.slice(1).map(() => true)])
    for (const part of parts) expect(part.html.length).toBeLessThanOrEqual(MESSAGE_LIMIT)
    expect(parts.filter((part) => part.html.includes('<b>Пруд</b>'))).toHaveLength(1)
  })

  it('одно приложение больше лимита — по строкам, с тем же заголовком, ни одна строка не потеряна', () => {
    const parts = botMessage(input([{ app: SHELF, kind: 'read', summary: wide(40) }]))
    for (const part of parts) expect(part.html.length).toBeLessThanOrEqual(MESSAGE_LIMIT)
    const html = parts.map((part) => part.html).join('\n')
    expect(html.match(/<b>Полка<\/b>/g)?.length).toBeGreaterThan(1)
    for (let index = 0; index < 40; index += 1) expect(html).toContain(`Строка ${index} — `)
  })

  it('списки названий — в первой части приложения, в продолжении не повторяются (Р-31)', () => {
    const lists: NameList[] = [{ key: 'k', label: 'Читаю', names: ['Яблоко'], link: '/', basis: 'одна книга' }]
    const parts = botMessage(input([{ app: SHELF, kind: 'read', summary: { ...wide(40), lists } }]))
    for (const part of parts) expect(part.html.length).toBeLessThanOrEqual(MESSAGE_LIMIT)
    expect(parts.map((part) => part.html).join('\n').match(/Яблоко/g)).toHaveLength(1)
  })
})

describe('дни болезни — первой строкой цитаты у остальных живых (Р-47)', () => {
  const MEADOW: App = { ...SHELF, id: 'A3', name: 'Луг & <Ко>', order: 3 }
  const LINE = 'Дни &lt;болезни&gt;: 3 дня («Луг &amp; &lt;Ко&gt;», по 27.09)'

  /** Срез воскресенья с одними этими строками на каждом отрезке. */
  function withRows(metrics: Metric[]): Summary {
    const base = summaryOn('2026-09-27')
    return { ...base, attention: [], periods: base.periods.map((period) => ({ ...period, metrics })) }
  }
  const row = (key: string, label: string, value: Metric['value'], basis = 'по записям'): Metric => ({ key, label, value, basis })
  const walks = row('meadow.walks', 'Прогулки', { n: 2, unit: 'count' })
  const owner = (days: number) => withRows([walks, row('illness.days', 'Дни <болезни>', { n: days, unit: 'days' })])
  const reads = (summary: Summary): AppRead[] => [
    { app: SHELF, kind: 'read', summary: { ...summaryOn('2026-09-27'), attention: [] } },
    { app: POND, kind: 'read', summary: { ...summaryOn('2026-09-27'), attention: [] } },
    { app: MEADOW, kind: 'read', summary },
  ]

  it('внутри цитаты, первой, один раз на приложение; у хозяина — только своя строка; всё экранировано', () => {
    const html = text(reads(owner(3)))
    expect(html.split(`<blockquote expandable>${LINE}\nЧтение — 1 ч 55 мин`)).toHaveLength(3)
    expect(html.split(LINE)).toHaveLength(3)
    expect(html).toContain('<blockquote expandable>Прогулки — 2\n<i>по записям</i>\nДни &lt;болезни&gt; — 3 дня\n')
    expect(html.replace(/<blockquote[^>]*>[\s\S]*?<\/blockquote>/g, '')).not.toContain('болезни')
  })

  it('болезни нет — сообщение прежнее: у соседей ни слова', () => {
    const [without, zero] = [withRows([walks]), owner(0)].map((summary) => text(reads(summary)))
    expect(zero).toBe(without?.replace('Прогулки — 2\n<i>по записям</i>', 'Прогулки — 2\n<i>по записям</i>\nДни &lt;болезни&gt; — 0 дней\n<i>по записям</i>'))
    expect(without).toContain('<blockquote expandable>Чтение — 1 ч 55 мин\n<i>по 2 сеансам</i></blockquote>')
  })

  it('блок разрезан по лимиту — строка только в первой части', () => {
    const long = Array.from({ length: 40 }, (_, index) => row(`k${index}`, `Строка ${index}`, { n: index + 1, unit: 'count' }, 'основание '.repeat(20)))
    const parts = botMessage(
      input([
        { app: SHELF, kind: 'read', summary: withRows(long) },
        { app: MEADOW, kind: 'read', summary: owner(3) },
      ]),
    )
    for (const part of parts) expect(part.html.length).toBeLessThanOrEqual(MESSAGE_LIMIT)
    const html = parts.map((part) => part.html).join('\n')
    expect(html.match(/<b>Полка<\/b>/g)?.length).toBeGreaterThan(1)
    expect(html.split(LINE)).toHaveLength(2)
    expect(html).toContain(`<blockquote expandable>${LINE}\nСтрока 0 — 1\n`)
  })
})

describe('список не читается (Р-29)', () => {
  it('сообщение со словами причины', () => {
    expect(listProblemMessage('Мой учёт', 'файл — не JSON')).toEqual([
      { html: '<b>Мой учёт</b>\nСписок приложений для бота не читается: файл — не JSON.', silent: false },
    ])
  })
})
