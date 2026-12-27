import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '../app/core.ts'
import type { Answer } from '../app/model.ts'
import { toDateStr } from '../shared/core/dates.ts'
import { blobSha } from '../shared/core/github.ts'
import {
  ANSWER_MAX,
  ANSWER_MAX_BYTES,
  byFresh,
  checkAnswer,
  decodeFile,
  dropAnswer,
  fileTooBig,
  lastFrom,
  periodText,
  saveAnswer,
  savedOn,
  START_LENGTH,
  startOf,
  type AnswerInput,
} from './answers.ts'

/** «Итоги ИИ» (Р-61). Ответы — выдуманные (Р-01). */

const TODAY = '2026-12-26'
const INPUT: AnswerInput = {
  day: TODAY,
  from: '2026-11-27',
  to: TODAY,
  question: 'Что изменилось',
  text: '# Итог\n\nЧитал чаще.',
  apps: ['a', 'b'],
}

const problemsOf = (over: Partial<AnswerInput>) => {
  const checked = checkAnswer({ ...INPUT, ...over }, TODAY)
  return checked.ok ? {} : checked.problems
}

describe('проверка формы', () => {
  it('готовый текст: переводы строк — \\n, края обрезаны', () => {
    const checked = checkAnswer({ ...INPUT, text: '\r\n  Раз\r\nдва\rтри \n', question: ' Свой  ' }, TODAY)
    expect(checked).toEqual({ ok: true, fields: { ...INPUT, text: 'Раз\nдва\nтри', question: 'Свой' } })
  })

  it('пустое и одни пробелы — нет; без вопроса — можно', () => {
    expect(problemsOf({ text: ' \n ' }).text).toBeTruthy()
    expect(problemsOf({ question: '' })).toEqual({})
  })

  it('предел: ровно столько — можно; длиннее — сколько сейчас и сколько можно', () => {
    expect(problemsOf({ text: 'я'.repeat(ANSWER_MAX) })).toEqual({})
    const said = (problemsOf({ text: 'я'.repeat(ANSWER_MAX + 1) }).text ?? '').replace(/\s/g, '')
    expect(said).toContain(String(ANSWER_MAX + 1))
    expect(said).toContain(`${ANSWER_MAX}`)
  })

  it('даты: настоящие, начало не позже конца, «Собран» не позже сегодня', () => {
    expect(Object.keys(problemsOf({ day: '', from: '2026-02-31', to: 'вчера' })).sort()).toEqual(['day', 'from', 'to'])
    expect(Object.keys(problemsOf({ from: '2026-12-27', to: TODAY }))).toEqual(['from'])
    expect(Object.keys(problemsOf({ day: '2026-12-27' }))).toEqual(['day'])
    // Год в «Моём году» кончается позже сегодняшнего дня.
    expect(problemsOf({ from: '2026-01-01', to: '2026-12-31' })).toEqual({})
  })
})

describe('последний отданный файл — askLast', () => {
  const LAST = { day: TODAY, from: '2026-11-27', to: TODAY, question: 'Что изменилось', apps: ['a'] }

  it('целое — как есть, лишнее отброшено', () => {
    expect(lastFrom({ ...LAST, extra: 1 })).toEqual(LAST)
  })

  it('кривое — как будто не отдавали', () => {
    const bad = [
      undefined,
      null,
      'a',
      [],
      { ...LAST, day: 'сегодня' },
      { ...LAST, from: '2026-12-31' },
      { ...LAST, to: 5 },
      { ...LAST, question: null },
      { ...LAST, apps: null },
      { ...LAST, apps: [1] },
    ]
    for (const value of bad) expect(lastFrom(value)).toBeNull()
  })
})

describe('файл с ответом', () => {
  it('UTF-8; не разобрался — windows-1251; метка порядка байт — не текст ответа', () => {
    expect(decodeFile(new TextEncoder().encode('﻿Итог'))).toEqual({ ok: true, text: 'Итог' })
    expect(decodeFile(new Uint8Array([0xc8, 0xf2, 0xee, 0xe3]))).toEqual({ ok: true, text: 'Итог' })
  })

  it('нулевой знак — не текст; пустой — назван пустым', () => {
    expect(decodeFile(new Uint8Array([0x41, 0, 0x42]))).toEqual({ ok: false, reason: 'Это не текст' })
    expect(decodeFile(new Uint8Array()).ok).toBe(false)
  })

  it('слишком большой виден по размеру; самый длинный из возможных ответов — проходит', () => {
    expect(new TextEncoder().encode('—'.repeat(ANSWER_MAX)).length).toBe(ANSWER_MAX_BYTES)
    expect(fileTooBig(ANSWER_MAX_BYTES)).toBe('')
    expect(fileTooBig(ANSWER_MAX_BYTES + 1)).not.toBe('')
  })
})

describe('список', () => {
  it('начало — первая непустая строка без знаков разметки', () => {
    expect(startOf('\n\n## **Мой 2026** — итог\nдальше')).toBe('Мой 2026 — итог')
    expect(startOf('---\n```\n> - `Сон` и [записи](https://example.org/)')).toBe('Сон и записи')
    expect(startOf('| Месяц | Книг |\n|---|---|')).toBe('Месяц Книг')
  })

  it('знаки, которые не разметка, на месте', () => {
    expect(startOf('-5 °C, 5 * 3 и snake_case')).toBe('-5 °C, 5 * 3 и snake_case')
    expect(startOf('<b>жирный</b>')).toBe('<b>жирный</b>')
    expect(startOf('***')).toBe('***')
    expect(startOf('')).toBe('')
  })

  it('длинное обрезано до предела, смайлик не разорван', () => {
    const start = startOf('🙂'.repeat(START_LENGTH + 1))
    expect([...start]).toHaveLength(START_LENGTH)
    expect(start).toBe(`${'🙂'.repeat(START_LENGTH - 1)}…`)
    expect(startOf('я'.repeat(START_LENGTH))).toBe('я'.repeat(START_LENGTH))
  })

  it('свежие сверху: по дню, при равном — по времени записи', () => {
    const one = (id: string, day: string, updatedAt: string): Answer => ({ ...INPUT, id, day, updatedAt })
    const list = [one('a', '2026-12-01', '2026-12-20T10:00:00.000Z'), one('b', TODAY, '2026-12-26T08:00:00.000Z'), one('c', TODAY, '2026-12-26T09:00:00.000Z')]
    expect(byFresh(list).map((each) => each.id)).toEqual(['c', 'b', 'a'])
  })

  it('период — коротко; битая дата не роняет', () => {
    expect(periodText({ from: '2026-11-27', to: '2026-12-26' })).toBe('27.11–26.12.2026')
    expect(periodText({ from: '2025-12-27', to: '2026-01-26' })).toBe('27.12.2025–26.01.2026')
    expect(periodText({ from: TODAY, to: TODAY })).toBe('26.12.2026')
    expect(periodText({ from: 'никогда', to: TODAY })).toBe('никогда–26.12.2026')
  })
})

describe('запись и удаление', () => {
  beforeEach(async () => {
    await db.close().catch(() => {})
    globalThis.indexedDB = new IDBFactory()
  })

  afterEach(async () => {
    await db.close().catch(() => {})
  })

  const all = () => db.getAll('answers', { includeDeleted: true })

  it('id — отпечаток текста; в базе ровно то, что проверено', async () => {
    const { kind, answer } = await saveAnswer(INPUT)
    expect(kind).toBe('saved')
    expect(answer).toEqual({ id: await blobSha(INPUT.text), updatedAt: answer.updatedAt, ...INPUT })
    expect(await db.get('answers', answer.id)).toEqual(answer)
    expect(savedOn(answer)).toBe(toDateStr(new Date(answer.updatedAt)).split('-').reverse().join('.'))
  })

  it('повтор с другим вопросом — ничего не пишется, прежний цел', async () => {
    const first = await saveAnswer(INPUT)
    const again = await saveAnswer({ ...INPUT, question: 'Другой', day: '2026-12-01' })
    expect(again).toEqual({ kind: 'same', answer: first.answer })
    expect(await all()).toEqual([first.answer])
  })

  it('два сохранения разом — одна запись', async () => {
    const kinds = (await Promise.all([saveAnswer(INPUT), saveAnswer(INPUT)])).map((each) => each.kind)
    expect(kinds.sort()).toEqual(['same', 'saved'])
    expect(await all()).toHaveLength(1)
  })

  it('удаление стирает текст, вопрос и приложения, дни остаются', async () => {
    const { answer } = await saveAnswer(INPUT)
    await dropAnswer(answer.id)
    const [grave] = await all()
    expect(grave).toMatchObject({ deleted: true, text: '', question: '', apps: null, day: INPUT.day, from: INPUT.from, to: INPUT.to })
    expect(JSON.stringify(grave)).not.toContain('Читал чаще')
    expect(await db.getAll('answers')).toEqual([])
  })

  it('удалённый и вставленный снова — жив, время позже надгробия', async () => {
    const { answer } = await saveAnswer(INPUT)
    await dropAnswer(answer.id)
    const grave = (await all())[0]
    const back = await saveAnswer({ ...INPUT, question: 'Снова' })
    expect(back.kind).toBe('saved')
    const lying = await all()
    expect(lying).toHaveLength(1)
    expect(lying[0]?.deleted).toBeUndefined()
    expect(lying[0]).toMatchObject({ id: answer.id, text: INPUT.text, question: 'Снова' })
    expect((lying[0]?.updatedAt ?? '') > (grave?.updatedAt ?? '')).toBe(true)
  })
})
