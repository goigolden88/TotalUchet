import { describe, expect, it } from 'vitest'
import { addDays } from '../shared/core/dates.ts'
import { buildSummary, type Summary } from '../shared/core/summary.ts'
import { shelfSummary } from '../shared/testing/shelf.ts'
import type { App } from '../app/model.ts'
import { calls as callsOf, callsBrief, noCallsText, STALE_AFTER_DAYS, staleBrief, type Calls } from './attention.ts'

const TODAY = '2026-09-24'
const AT = `${TODAY}T10:00:00.000Z`

/** Ни одного увиденного среза. */
const NOTHING: Calls = { groups: [], stale: [], anyFresh: false, anySeen: false, unread: [] }

/** Выдуманные приложения (Р-01). */
function app(id: string, order: number, name = `Приложение ${id}`): App {
  return { id, updatedAt: AT, name, dataRepo: `someone/${id}-data`, site: `https://example.org/${id}/`, order }
}

/** Прочитаны все — если не сказано иначе. */
const calls = (apps: readonly App[], latest: ReadonlyMap<string, Summary>, today: string, unread: readonly App[] | null = []) =>
  callsOf(apps, latest, today, unread)

const withBooks: Summary = buildSummary(
  shelfSummary({ sessions: [], books: [{ id: 'b', updatedAt: AT, title: 'Книга', addedOn: null }] }, '2026-09-24'),
  {},
  '2026-09-24',
)

const quiet: Summary = { ...withBooks, attention: [] }

describe('«Зовут» (Р-06)', () => {
  it('пункты — по приложениям в их порядке, со счётом, днём, основанием и ссылкой', () => {
    const result = calls([app('b', 2), app('a', 1)], new Map([['a', withBooks], ['b', withBooks]]), TODAY)
    expect(result.anySeen).toBe(true)
    expect(result.stale).toEqual([])
    expect(callsBrief(result)).toBe('Приложение a, Приложение b')
    expect(result.groups.map((group) => group.app.id)).toEqual(['a', 'b'])
    expect(result.groups[0]?.items).toEqual([
      {
        key: 'undated-books',
        label: 'Книги без даты',
        count: '1',
        day: 'за 24.09',
        basis: 'по датам добавления всех книг',
        href: 'https://example.org/a/#/books',
      },
    ])
  })

  it('count null — без счёта', () => {
    const attention = withBooks.attention.map((one) => ({ ...one, count: null }))
    const result = calls([app('a', 1)], new Map([['a', { ...withBooks, attention }]]), TODAY)
    expect(result.groups[0]?.items[0]?.count).toBe('')
  })

  it('пусто — не зовут, но срез увиден; нет срезов — сказать нечего (Я-21)', () => {
    const result = calls([app('a', 1)], new Map([['a', quiet]]), TODAY)
    expect(result).toEqual({ groups: [], stale: [], anyFresh: true, anySeen: true, unread: [] })
    expect(noCallsText(result)).toBe('Приложения сейчас не зовут.')
    expect(callsBrief(result)).toBe('не зовут')
    expect(calls([app('a', 1)], new Map(), TODAY)).toEqual(NOTHING)
  })

  it('убранное приложение не зовёт', () => {
    const gone = { ...app('a', 1), deleted: true }
    expect(calls([gone], new Map([['a', withBooks]]), TODAY)).toEqual(NOTHING)
  })
})

describe('свежие и давние срезы (Р-42)', () => {
  /** Срез, посчитанный за столько дней до сегодня. */
  const old = (summary: Summary, days: number): Summary => ({ ...summary, computedOn: addDays(TODAY, -days) })

  it('срез двухмесячной давности без пунктов — «не известно», а не «не зовут»', () => {
    const result = calls([app('a', 1)], new Map([['a', { ...quiet, computedOn: '2026-10-20' }]]), '2026-12-23')
    expect(noCallsText(result)).toBe('Не известно: приложения давно не открывали.')
    expect(callsBrief(result)).toBe('не известно')
    // Самого приложения в давних нет: пунктов у него нет, его называет «Давно не открывали» (Р-45).
    expect(result).toEqual({ groups: [], stale: [], anyFresh: false, anySeen: true, unread: [] })
  })

  it('с пунктами — в давних, тем же видом, и не среди зовущих', () => {
    const fresh = calls([app('a', 1)], new Map([['a', withBooks]]), TODAY)
    const result = calls([app('a', 1)], new Map([['a', old(withBooks, 60)]]), TODAY)
    expect(result.groups).toEqual([])
    expect(result.stale[0]?.items).toEqual(fresh.groups[0]?.items)
  })

  it('ровно предел — ещё свежий, на день больше — давний', () => {
    expect(STALE_AFTER_DAYS).toBe(7)
    const edge = calls([app('a', 1)], new Map([['a', old(withBooks, 7)]]), TODAY)
    expect([edge.groups.length, edge.stale.length]).toEqual([1, 0])
    const over = calls([app('a', 1)], new Map([['a', old(withBooks, 8)]]), TODAY)
    expect([over.groups.length, over.stale.length]).toEqual([0, 1])
  })

  it('один свежий без пунктов и один давний — «не зовут», давний отдельно', () => {
    const result = calls([app('a', 1), app('b', 2)], new Map([['a', quiet], ['b', old(withBooks, 8)]]), TODAY)
    expect(noCallsText(result)).toBe('Приложения сейчас не зовут.')
    expect(callsBrief(result)).toBe('не зовут')
    expect(result.stale.map((group) => group.app.id)).toEqual(['b'])
  })

  it('давние — в порядке приложений, а не по давности; убранного и того, у кого пунктов нет, — нет', () => {
    const apps = [app('d', 4), app('c', 3, 'Пруд'), { ...app('b', 2), deleted: true }, app('a', 1, 'Полка')]
    const latest = new Map([['a', old(withBooks, 10)], ['b', old(withBooks, 10)], ['c', old(withBooks, 30)], ['d', old(quiet, 10)]])
    const result = calls(apps, latest, TODAY)
    expect(result.stale.map((group) => group.app.id)).toEqual(['a', 'c'])
    expect(staleBrief(result.stale)).toBe('Полка (14.09), Пруд (25.08)')
  })
})

describe('не прочитанные — не «не зовут» (Р-63)', () => {
  const car = app('b', 2, 'Тележка')
  const apps = [app('a', 1), car, app('c', 3, 'Пруд')]
  const old: Summary = { ...quiet, computedOn: addDays(TODAY, -60) }

  it('никто не зовёт, а чей-то срез ни разу не прочитался — назван, итог «не известно»', () => {
    const result = calls(apps, new Map([['a', quiet]]), TODAY, [car])
    expect(noCallsText(result)).toBe('Не зовут — из прочитанных. Не прочитаны: Тележка.')
    expect(callsBrief(result)).toBe('не известно')
    expect(noCallsText(calls(apps, new Map([['a', quiet]]), TODAY, apps.slice(1)))).toBe('Не зовут — из прочитанных. Не прочитаны: Тележка, Пруд.')
  })

  it('прочитанные давние — «не зовут» нет и о них', () => {
    const result = calls(apps, new Map([['a', old]]), TODAY, [car])
    expect(noCallsText(result)).toBe('Не известно: прочитанные давно не открывали. Не прочитаны: Тележка.')
    expect(callsBrief(result)).toBe('не известно')
  })

  it('чей-то первый срез ещё читается — ни «не зовут», ни «не известно»', () => {
    const result = calls(apps, new Map([['a', quiet]]), TODAY, null)
    for (const text of [noCallsText(result), callsBrief(result)]) expect(text).not.toMatch(/не зовут|не известно/i)
  })

  it('кто-то зовёт — итог прежний: имена', () => {
    for (const unread of [[car], null]) expect(callsBrief(calls(apps, new Map([['a', withBooks]]), TODAY, unread))).toBe('Приложение a')
  })
})

describe('день другого года — с годом (Р-63)', () => {
  it('«за ДД.ММ» пункта и день давнего среза', () => {
    const fresh = calls([app('a', 1)], new Map([['a', { ...withBooks, computedOn: '2026-12-30' }]]), '2027-01-02')
    expect(fresh.groups[0]?.items[0]?.day).toBe('за 24.09.2026')
    const { stale } = calls([app('a', 1, 'Полка')], new Map([['a', withBooks]]), '2027-01-02')
    expect(staleBrief(stale)).toBe('Полка (24.09.2026)')
  })
})
