import { describe, expect, it } from 'vitest'
import type { App } from '../app/model.ts'
import type { AppErrors } from '../reading/read.ts'
import type { DeviceErrors, SentError } from '../shared/core/errors.ts'
import { cleanHidden, errorGroups, errorsBrief, parseHidden, withHidden, type HiddenErrors } from './errors.ts'

/** Всё выдуманное (Р-01): приложения, репозитории, ошибки. */
const app = (id: string, name: string, dataRepo: string, order: number): App => ({ id, updatedAt: '', name, dataRepo, site: 'https://example.org/', order })
const POND = app('A1', 'Пруд', 'someone/pond-data', 2)
const SHELF = app('A2', 'Полка', 'someone/shelf-data', 1)
const APPS = [POND, SHELF]

/** Время устройства, без пояса: дни на экране — по его часам. */
const iso = (local: string) => new Date(local).toISOString()
const NOW = Date.parse(iso('2026-12-25T12:00'))
const OLD_BUILD = iso('2026-12-20T09:05')
const NEW_BUILD = iso('2026-12-24T18:30')

function error(over: Partial<SentError> = {}): SentError {
  const at = over.at ?? iso('2026-12-24T10:00')
  return { at, first: at, count: 1, message: 'TypeError: полка пуста', where: '#/entries', built: OLD_BUILD, ...over }
}

const device = (name: string, errors: SentError[], built = OLD_BUILD): DeviceErrors => ({ device: name, built, errors })

function read(...entries: [App, Record<string, DeviceErrors>, Partial<AppErrors>?][]): Map<string, { errors?: AppErrors }> {
  return new Map(
    entries.map(([{ id, dataRepo }, files, over]) => [
      id,
      { errors: { dataRepo, missed: [], files: Object.entries(files).map(([name, file]) => ({ id: `.errors/${name}.json`, file })), ...over } },
    ]),
  )
}

const groups = (states: ReturnType<typeof read>, hidden: HiddenErrors = {}) => errorGroups(APPS, states, hidden, NOW)

/** Единственная ошибка «Полки». */
function only(files: Record<string, DeviceErrors>) {
  const items = groups(read([SHELF, files])).flatMap((group) => group.items)
  expect(items).toHaveLength(1)
  return items[0]!
}

describe('«Ошибки приложений» — что показать (Р-58)', () => {
  it('приложения — в порядке «Семьи», ошибки — поздние первыми, у заголовка — сколько разных', () => {
    const early = error({ at: iso('2026-12-22T10:00'), message: 'Error: раньше' })
    const found = groups(read([POND, { p: device('Android, Chrome', [error({ count: 7 })]) }], [SHELF, { s: device('Android, Chrome', [early, error()]) }]))
    expect(found.map((group) => group.app.name)).toEqual(['Полка', 'Пруд'])
    expect(found[0]?.items.map((item) => item.message)).toEqual(['TypeError: полка пуста', 'Error: раньше'])
    expect(errorsBrief(found)).toBe('Полка · 2, Пруд · 1')
  })

  it('показывать нечего — пусто: не читали, ошибок нет, давняя, приложение убрано', () => {
    expect(groups(new Map([[SHELF.id, {}]]))).toEqual([])
    expect(groups(read([SHELF, { s: device('Android, Chrome', []) }]))).toEqual([])
    expect(groups(read([SHELF, { s: device('Android, Chrome', [error({ at: iso('2026-11-01T10:00') })]) }]))).toEqual([])
    const states = read([SHELF, { s: device('Android, Chrome', [error()]) }])
    expect(errorGroups([{ ...SHELF, deleted: true }], states, {}, NOW)).toEqual([])
  })

  it('репозиторий сменили, а новый не прочитан — прежние ошибки уже не его', () => {
    expect(groups(read([SHELF, { s: device('Android, Chrome', [error()]) }, { dataRepo: 'someone/old-data' }]))).toEqual([])
  })

  it('мелкая строка: один раз — без счёта, один день — один раз', () => {
    expect(only({ s: device('Android, Chrome', [error()]) }).facts).toBe('#/entries · 24.12 · сборка 20.12 09:05 · Android, Chrome')
  })

  it('мелкая строка: два устройства — счёт вместе, дни с первого по последний', () => {
    const phone = device('Android, Chrome', [error({ count: 10, first: iso('2026-12-23T08:00') })])
    const laptop = device('Windows, Edge', [error({ count: 2, at: iso('2026-12-23T20:00'), built: '' })])
    expect(only({ a: phone, b: laptop }).facts).toBe('#/entries · 12 раз · с 23.12 по 24.12 · сборка 20.12 09:05 · Android, Chrome; Windows, Edge')
  })

  it('январь: дни и сборка прошлого года — с годом (Р-63)', () => {
    const states = read([SHELF, { s: device('Android, Chrome', [error({ first: iso('2026-12-24T10:00'), at: iso('2027-01-01T10:00') })]) }])
    const [found] = errorGroups(APPS, states, {}, Date.parse(iso('2027-01-02T12:00')))
    expect(found?.items[0]?.facts).toBe('#/entries · с 24.12.2026 по 01.01 · сборка 20.12.2026 09:05 · Android, Chrome')
  })

  it('непонятное время и пустая сборка — без них, а ошибка видна', () => {
    expect(only({ s: device('Android, Chrome', [error({ at: 'вчера', built: '' })]) }).facts).toBe('#/entries · Android, Chrome')
  })

  it('«на новой сборке не повторялась» — только когда новая у всех её устройств', () => {
    const updated = device('Android, Chrome', [error()], NEW_BUILD)
    expect(only({ a: updated }).quiet).toBe(true)
    expect(only({ a: updated, b: device('Windows, Edge', [error()]) }).quiet).toBe(false)
  })
})

describe('текст для задачи', () => {
  it('приложение, ошибка, экран, сколько раз и когда, сборка, устройства; пути файла — нет', () => {
    const phone = device('Android, Chrome', [error({ count: 12, first: iso('2026-12-23T08:00') })])
    expect(only({ '01JDEVICE': phone }).copy).toBe(
      [
        'Приложение: Полка',
        'Ошибка: TypeError: полка пуста',
        'Экран: #/entries',
        'Сколько раз: 12, с 23.12 по 24.12',
        'Сборка: 20.12 09:05',
        'Устройства: Android, Chrome',
      ].join('\n'),
    )
  })

  it('имени репозитория данных нет — ни с владельцем, ни отдельно, в любом регистре', () => {
    const message = 'Error: someone/shelf-data не открылся, Shelf-Data.json пуст'
    const { copy } = only({ s: device('Android, Chrome', [error({ message, where: '#/shelf-data' })]) })
    expect(copy).not.toMatch(/shelf-data/i)
    expect(copy).toContain('Ошибка: Error: … не открылся, ….json пуст')
    expect(copy).toContain('Экран: #/…')
  })

  it('точка в имени репозитория — точка, а не любой знак', () => {
    const dotted = { ...SHELF, dataRepo: 'someone/my.data' }
    const states = read([dotted, { s: device('Android, Chrome', [error({ message: 'my.data и my-data' })]) }])
    expect(errorGroups([dotted], states, {}, NOW)[0]?.items[0]?.copy).toContain('Ошибка: … и my-data')
  })
})

describe('«Скрыть» — до повтора', () => {
  const one = error({ message: 'Error: первая' })
  const two = error({ message: 'Error: вторая', at: iso('2026-12-23T10:00') })
  const states = read([SHELF, { s: device('Android, Chrome', [one, two]) }])
  const messages = (found: ReturnType<typeof groups>) => found.flatMap((group) => group.items.map((item) => item.message))

  it('скрытая не видна, соседняя — на месте; счёт вырос — видна снова', () => {
    const hidden = withHidden({}, SHELF.id, groups(states)[0]!.items.slice(0, 1))
    expect(messages(groups(states, hidden))).toEqual(['Error: вторая'])
    const again = read([SHELF, { s: device('Android, Chrome', [{ ...one, count: 2 }, two]) }])
    expect(messages(groups(again, hidden))).toEqual(['Error: первая', 'Error: вторая'])
  })

  it('все сразу — приложения нет; отметка другого приложения не прячет', () => {
    const items = groups(states)[0]!.items
    expect(groups(states, withHidden({}, SHELF.id, items))).toEqual([])
    expect(groups(states, withHidden({}, POND.id, items))[0]?.items).toHaveLength(2)
  })

  it('отметки, которых в файлах больше нет, убраны; у непрочитанного приложения — оставлены', () => {
    const mark = groups(states)[0]!.items[0]!.marks[0]!
    const hidden = { [SHELF.id]: [mark, 'давняя'], [POND.id]: ['чужая'], A9: ['убранного'] }
    expect(cleanHidden(hidden, APPS, states, NOW)).toEqual({ [SHELF.id]: [mark], [POND.id]: ['чужая'], A9: ['убранного'] })
    expect(cleanHidden({ [SHELF.id]: ['давняя'] }, APPS, states, NOW)).toEqual({})
  })

  it('не дочитан хоть один файл или репозиторий уже другой — отметки целы; менять нечего — тот же объект', () => {
    const hidden = { [SHELF.id]: ['давняя'] }
    expect(cleanHidden(hidden, APPS, read([SHELF, {}, { missed: ['.errors/x.json'] }]), NOW)).toBe(hidden)
    expect(cleanHidden(hidden, APPS, read([SHELF, {}, { dataRepo: 'someone/old-data' }]), NOW)).toBe(hidden)
    const good = withHidden({}, SHELF.id, groups(states)[0]!.items)
    expect(cleanHidden(good, APPS, states, NOW)).toBe(good)
  })

  it('кривое значение настройки — как пустое', () => {
    for (const value of [undefined, null, 'x', 7, ['отметка'], { A2: 'отметка' }, { A2: [7] }]) expect(parseHidden(value)).toEqual({})
    expect(parseHidden({ A1: 5, A2: ['отметка'] })).toEqual({ A2: ['отметка'] })
  })
})
