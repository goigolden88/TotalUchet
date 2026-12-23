import { describe, expect, it } from 'vitest'
import { isCutOff, isDue, isNewDay, REREAD_AFTER_MIN, type LastRead } from './again.ts'

/** Местное время: день сравнивается по часам устройства. */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()

const read = (when: number, patch: Partial<LastRead> = {}): LastRead => ({ at: when, running: false, cutOff: false, ...patch })

const AFTER_MS = REREAD_AFTER_MIN * 60_000

describe('пора ли перечитать при возвращении (Р-40)', () => {
  it('тот же день и меньше часа — нет', () => {
    expect(isDue(read(at(21, 12)), at(21, 12, 1))).toBe(false)
    expect(isDue(read(at(21, 12)), at(21, 12) + AFTER_MS - 1)).toBe(false)
  })

  it('час и больше — да', () => {
    expect(isDue(read(at(21, 12)), at(21, 12) + AFTER_MS)).toBe(true)
    expect(isDue(read(at(21, 12)), at(21, 20))).toBe(true)
  })

  it('другой день через минуту — да', () => {
    expect(isDue(read(at(20, 23, 59)), at(21, 0, 0))).toBe(true)
  })

  it('чтение идёт — нет, что бы ни сменилось', () => {
    expect(isDue(read(at(20, 12), { running: true }), at(21, 12))).toBe(false)
    expect(isDue(read(at(21, 12), { running: true, cutOff: true }), at(21, 12, 1))).toBe(false)
  })

  it('прошлое никого не дочиталось из-за связи — да, не дожидаясь часа', () => {
    expect(isDue(read(at(21, 12), { cutOff: true }), at(21, 12, 1))).toBe(true)
  })

  it('ещё не читали — нет: первое чтение за открытием экрана', () => {
    expect(isDue(null, at(21, 12))).toBe(false)
  })
})

describe('смена дня на открытом экране (Р-40)', () => {
  it('только день: ни час, ни обрыв связи полночи не касаются', () => {
    expect(isNewDay(read(at(20, 23, 59)), at(21, 0, 0))).toBe(true)
    expect(isNewDay(read(at(21, 1)), at(21, 23))).toBe(false)
    expect(isNewDay(read(at(21, 12), { cutOff: true }), at(21, 12, 1))).toBe(false)
  })

  it('чтение идёт или ещё не читали — нет', () => {
    expect(isNewDay(read(at(20, 23, 59), { running: true }), at(21, 0, 0))).toBe(false)
    expect(isNewDay(null, at(21, 0, 0))).toBe(false)
  })
})

describe('проход оборван связью (Р-40)', () => {
  it('никого не дочитались — да, даже если у кого-то не разобрано имя репозитория', () => {
    expect(isCutOff(['offline', 'offline'])).toBe(true)
    expect(isCutOff(['badRepo', 'offline'])).toBe(true)
  })

  it('до кого-то дошли или дело не в связи — нет', () => {
    expect(isCutOff(['fresh', 'offline'])).toBe(false)
    expect(isCutOff(['none', 'offline'])).toBe(false)
    expect(isCutOff(['badToken', 'badToken'])).toBe(false)
    expect(isCutOff([])).toBe(false)
  })
})
