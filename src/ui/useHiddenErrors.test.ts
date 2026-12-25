import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import type { AppErrors } from '../reading/read.ts'
import type { HiddenErrors } from '../view/errors.ts'
import { HIDDEN_ERRORS_KEY, hiddenMarks } from './useHiddenErrors.ts'

/** Два окна над одной базой (Р-59). Приложения и отметки — выдуманные (Р-01). */
const SHELF = 'A1'
const POND = 'A2'
const item = (...marks: string[]) => [{ marks }]
const app = (id: string): App => ({ id, updatedAt: '', name: id, dataRepo: `someone/${id}`, site: 'https://example.org/', order: 1 })

/** Прочитанные файлы без единой ошибки: все отметки приложения отработали. */
const readEmpty = (id: string): Map<string, { errors?: AppErrors }> => new Map([[id, { errors: { dataRepo: `someone/${id}`, files: [], missed: [] } }]])

function openWindow() {
  let shown: HiddenErrors | undefined
  return { ...hiddenMarks((next) => (shown = next)), shown: () => shown }
}

const stored = () => db.settings.get<HiddenErrors>(HIDDEN_ERRORS_KEY)

beforeEach(async () => {
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.close().catch(() => {})
})

describe('отметки «Скрыть» — поверх свежих (Р-59)', () => {
  it('скрыто в двух окнах — целы обе; вернулся в окно — видно и чужое', async () => {
    const [first, second] = [openWindow(), openWindow()]
    await Promise.all([first.reload(), second.reload()])
    await first.hide(SHELF, item('а'))
    await second.hide(SHELF, item('б'))
    expect(await stored()).toEqual({ [SHELF]: ['а', 'б'] })
    expect(first.shown()).toEqual({ [SHELF]: ['а'] })
    await first.reload()
    expect(first.shown()).toEqual({ [SHELF]: ['а', 'б'] })
  })

  it('два быстрых нажатия — на экране сразу, записаны оба', async () => {
    const one = openWindow()
    await one.reload()
    const pressed = [one.hide(SHELF, item('а')), one.hide(POND, item('б'))]
    expect(one.shown()).toEqual({ [SHELF]: ['а'], [POND]: ['б'] })
    await Promise.all(pressed)
    expect(await stored()).toEqual({ [SHELF]: ['а'], [POND]: ['б'] })
  })

  it('уборка отработавших не стирает дописанное соседним окном', async () => {
    const [first, second] = [openWindow(), openWindow()]
    await first.hide(SHELF, item('давняя'))
    await second.hide(POND, item('б'))
    await first.clean([app(SHELF)], readEmpty(SHELF))
    expect(await stored()).toEqual({ [POND]: ['б'] })
    expect(first.shown()).toEqual({ [POND]: ['б'] })
  })

  it('не записалось — скрыто и после перечитывания; следующая запись уносит обе', async () => {
    const one = openWindow()
    vi.spyOn(db.settings, 'set').mockRejectedValueOnce(new Error('места нет')).mockRejectedValueOnce(new Error('места нет'))
    await one.hide(SHELF, item('а'))
    await one.reload()
    expect(one.shown()).toEqual({ [SHELF]: ['а'] })
    expect(await stored()).toBeUndefined()
    await one.hide(SHELF, item('б'))
    expect(await stored()).toEqual({ [SHELF]: ['а', 'б'] })
  })

  it('не прочиталось — в базу не пишется: там могло быть чужое', async () => {
    await db.settings.set(HIDDEN_ERRORS_KEY, { [POND]: ['чужая'] })
    const one = openWindow()
    vi.spyOn(db.settings, 'get').mockRejectedValueOnce(new Error('база закрыта'))
    await one.hide(SHELF, item('а'))
    expect(one.shown()).toEqual({ [SHELF]: ['а'] })
    expect(await stored()).toEqual({ [POND]: ['чужая'] })
    await one.reload()
    expect(await stored()).toEqual({ [POND]: ['чужая'], [SHELF]: ['а'] })
  })
})
