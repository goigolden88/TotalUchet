import { describe, expect, it } from 'vitest'
import type { App } from '../app/model.ts'
import { DEFAULT_TITLE } from '../ui/title.ts'
import { botList, isListStale, listCore, listText, parseBotList } from './list.ts'
import { LAST_DAYS } from './schedule.ts'

/** Выдуманные приложения (Р-01). */
const SHELF: App = { id: 'A1', updatedAt: '2026-09-20T08:00:00.000Z', name: 'Полка', dataRepo: 'someone/shelf-data', site: 'https://example.org/shelf/', order: 2 }
const POND: App = { id: 'A2', updatedAt: '2026-09-20T08:00:00.000Z', name: 'Пруд', dataRepo: 'someone/pond-data', site: 'https://example.org/pond/', order: 1 }
const GONE: App = { ...SHELF, id: 'A3', name: 'Старое', deleted: true }

describe('список для бота (Р-28)', () => {
  it('живые приложения в порядке человека, своё название, адрес «Сводки» без хвоста экрана', () => {
    const list = botList([SHELF, POND, GONE], 'Мой учёт', 'https://example.org/meta/#/settings')
    expect(list.apps.map((app) => app.name)).toEqual(['Пруд', 'Полка'])
    expect(list.title).toBe('Мой учёт')
    expect(list.summaryUrl).toBe('https://example.org/meta/')
  })

  it('своего названия нет — имя по умолчанию', () => {
    expect(botList([], '', 'https://example.org/meta/').title).toBe(DEFAULT_TITLE)
  })

  it('туда и обратно — то же', () => {
    const list = botList([SHELF, POND], 'Мой учёт', 'https://example.org/meta/')
    expect(parseBotList(listText(list))).toEqual({ ok: true, list })
  })

  it('по какой день собирать неделю — туда и обратно; не задан — воскресенье (Р-44)', () => {
    for (const { id } of LAST_DAYS) {
      const list = botList([SHELF], '', 'https://example.org/meta/', id)
      expect(list.lastDay).toBe(id)
      expect(parseBotList(listText(list))).toEqual({ ok: true, list })
    }
    expect(botList([SHELF], '', 'https://example.org/meta/').lastDay).toBe('sunday')
  })

  it('в файле — ни токена, ни архива, ни связок', () => {
    const text = listText(botList([SHELF], '', 'https://example.org/meta/'))
    expect(Object.keys(JSON.parse(text))).toEqual(['kind', 'version', 'title', 'summaryUrl', 'lastDay', 'apps'])
  })
})

describe('устарел ли список бота (Р-49)', () => {
  const URL = 'https://example.org/meta/'
  const list = botList([SHELF, POND], 'Мой учёт', URL, 'saturday')
  const got = listCore(list)

  it('скачан такой же — нет; только `updatedAt` или число порядка при тех же местах — тоже нет', () => {
    expect(isListStale(list, got)).toBe(false)
    const touched = [{ ...SHELF, updatedAt: '2026-12-24T08:00:00.000Z', order: 5 }, POND]
    expect(isListStale(botList(touched, 'Мой учёт', URL, 'saturday'), got)).toBe(false)
  })

  it('другой день, своё название, адрес — да', () => {
    expect(isListStale(botList([SHELF, POND], 'Мой учёт', URL, 'friday'), got)).toBe(true)
    expect(isListStale(botList([SHELF, POND], 'Другое', URL, 'saturday'), got)).toBe(true)
    expect(isListStale(botList([SHELF, POND], 'Мой учёт', 'https://example.org/other/', 'saturday'), got)).toBe(true)
  })

  it.each([
    ['имя', [{ ...SHELF, name: 'Шкаф' }, POND]],
    ['репозиторий', [{ ...SHELF, dataRepo: 'someone/other-data' }, POND]],
    ['сайт', [{ ...SHELF, site: 'https://example.org/other/' }, POND]],
    ['порядок', [{ ...SHELF, order: 0 }, POND]],
    ['убрано', [POND]],
    ['добавлено', [SHELF, POND, { ...SHELF, id: 'A4', name: 'Ручей', order: 3 }]],
  ])('приложения: другое — %s — да', (_, apps) => {
    expect(isListStale(botList(apps, 'Мой учёт', URL, 'saturday'), got)).toBe(true)
  })

  it('ничего не скачано: день не меняли — нет; сменили — да; вернули — нет, что бы ни стало с приложениями', () => {
    expect(isListStale(list, null)).toBe(false)
    expect(isListStale(list, { lastDay: 'sunday' })).toBe(true)
    expect(isListStale(botList([SHELF], 'Другое', URL, 'sunday'), { lastDay: 'sunday' })).toBe(false)
  })
})

describe('разбор списка — что не так, словами', () => {
  const good = botList([SHELF], '', 'https://example.org/meta/')

  it('не JSON, чужой JSON, другая версия', () => {
    expect(parseBotList('{')).toEqual({ ok: false, problem: 'файл — не JSON' })
    expect(parseBotList('{"apps":[]}')).toMatchObject({ ok: false, problem: expect.stringContaining('это не список для бота') })
    expect(parseBotList(JSON.stringify({ ...good, version: 2 }))).toMatchObject({ ok: false, problem: expect.stringContaining('форма списка 2') })
  })

  it('скачан раньше, без дня — читается, воскресенье; чужой день — отказ словами (Р-44)', () => {
    const { lastDay: _, ...old } = good
    expect(parseBotList(JSON.stringify(old))).toEqual({ ok: true, list: { ...good, lastDay: 'sunday' } })
    for (const lastDay of ['monday', '', null, 6]) {
      expect(parseBotList(JSON.stringify({ ...good, lastDay }))).toMatchObject({
        ok: false,
        problem: expect.stringContaining('по какой день собирать неделю'),
      })
    }
  })

  it('приложение с кривым репозиторием — проверкой «Семьи», с номером', () => {
    const bad = { ...good, apps: [{ ...SHELF, dataRepo: 'без-слеша' }] }
    expect(parseBotList(JSON.stringify(bad))).toMatchObject({ ok: false, problem: expect.stringMatching(/^приложение 1: /) })
  })

  it('без id и без адреса «Сводки» — не принимается', () => {
    expect(parseBotList(JSON.stringify({ ...good, apps: [{ ...SHELF, id: '' }] }))).toEqual({ ok: false, problem: 'приложение 1: нет id' })
    expect(parseBotList(JSON.stringify({ ...good, summaryUrl: 'ftp://x' }))).toEqual({ ok: false, problem: 'нет адреса «Сводки»' })
  })
})
