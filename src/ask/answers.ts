/**
 * «Итоги ИИ» (Р-61): ответ, который человек вставил сам, — проверка формы,
 * начало для списка, запись и удаление. Без React.
 *
 * Внутри здоровье и деньги: ни ответ, ни вопрос не идут ни в текст ошибки,
 * ни в бота, ни на «Линию».
 */

import { db } from '../app/core.ts'
import type { Answer } from '../app/model.ts'
import { formatDateLoose, isDateStr, nowIso, plural, toDateStr, type DateStr } from '../shared/core/dates.ts'
import { blobSha } from '../shared/core/github.ts'
import { shortDate } from '../view/values.ts'

/** Предел ответа, знаков: у ядра предела на запись нет, его ставит форма. */
export const ANSWER_MAX = 300_000

/** Файл больше этого ответом не станет: знак в UTF-8 — не больше трёх байт. Проверяется до чтения. */
export const ANSWER_MAX_BYTES = ANSWER_MAX * 3

/** Сколько знаков ответа видно в списке. */
export const START_LENGTH = 140

// ─── Последний отданный файл ───────────────────────────────────────────────

/** Ключ в `settings` устройства. */
export const LAST_KEY = 'askLast'

/** Что было в последнем отданном файле «Спросить ИИ»; самого файла здесь нет. */
export type AskLast = Pick<Answer, 'day' | 'from' | 'to' | 'question'> & { apps: string[] }

/** Из базы: кривое или пустое — как будто файлов не отдавали. */
export function lastFrom(value: unknown): AskLast | null {
  if (typeof value !== 'object' || value === null) return null
  const { day, from, to, question, apps } = value as Record<string, unknown>
  if (!isDay(day) || !isDay(from) || !isDay(to) || from > to) return null
  if (typeof question !== 'string') return null
  if (!Array.isArray(apps) || !apps.every((id) => typeof id === 'string')) return null
  return { day, from, to, question, apps }
}

function isDay(value: unknown): value is DateStr {
  return typeof value === 'string' && isDateStr(value)
}

// ─── Форма ─────────────────────────────────────────────────────────────────

/** Поля формы, кроме самого ответа. */
export type AnswerDates = Pick<Answer, 'day' | 'from' | 'to' | 'question'>

export type AnswerInput = AnswerDates & Pick<Answer, 'text' | 'apps'>

/** Причина — у того поля, к которому относится. */
export type AnswerProblems = Partial<Record<'text' | 'day' | 'from' | 'to', string>>

export type AnswerChecked = { ok: true; fields: AnswerInput } | { ok: false; problems: AnswerProblems }

/** Ответ, каким он запишется: переводы строк — `\n`, края обрезаны. */
export function readyText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim()
}

const NOT_A_DAY = 'Такой даты нет'

export function checkAnswer(input: AnswerInput, today: DateStr): AnswerChecked {
  const problems: AnswerProblems = {}

  const text = readyText(input.text)
  if (text === '') problems.text = 'Ответ не вставлен'
  else if (text.length > ANSWER_MAX) problems.text = `Ответ слишком длинный: ${signs(text.length)}, а можно не больше ${amount(ANSWER_MAX)}`

  if (!isDateStr(input.day)) problems.day = NOT_A_DAY
  else if (input.day > today) problems.day = 'Этот день ещё не наступил'
  if (!isDateStr(input.from)) problems.from = NOT_A_DAY
  if (!isDateStr(input.to)) problems.to = NOT_A_DAY
  if (!problems.from && !problems.to && input.from > input.to) problems.from = 'Начало позже конца'

  if (Object.keys(problems).length > 0) return { ok: false, problems }
  const { day, from, to, apps } = input
  return { ok: true, fields: { day, from, to, question: input.question.trim(), text, apps } }
}

const amount = (n: number) => n.toLocaleString('ru-RU')
const signs = (n: number) => `${amount(n)} ${plural(n, ['знак', 'знака', 'знаков'])}`

// ─── Файл с ответом ────────────────────────────────────────────────────────

export type AnswerFile = { ok: true; text: string } | { ok: false; reason: string }

/** Слишком большой — отвергается, не читая. */
export function fileTooBig(bytes: number): string {
  if (bytes <= ANSWER_MAX_BYTES) return ''
  return `Файл слишком большой: в ответе — не больше ${signs(ANSWER_MAX)}`
}

/** Текст файла: UTF-8, а не разобрался — windows-1251. */
export function decodeFile(bytes: Uint8Array): AnswerFile {
  const text = decode(bytes)
  if (text.includes('\0')) return { ok: false, reason: 'Это не текст' }
  if (text.trim() === '') return { ok: false, reason: 'Файл пустой' }
  return { ok: true, text }
}

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1251').decode(bytes)
  }
}

// ─── Список ────────────────────────────────────────────────────────────────

/** Свежие сверху: по дню файла, при равном — по времени записи. */
export function byFresh(answers: readonly Answer[]): Answer[] {
  const compare = (a: string, b: string) => (a === b ? 0 : a > b ? -1 : 1)
  return [...answers].sort((a, b) => compare(a.day, b.day) || compare(a.updatedAt, b.updatedAt) || compare(a.id, b.id))
}

/** «27.11–26.12.2026»; годы разные — с обоими. Битая дата — как есть. */
export function periodText({ from, to }: Pick<Answer, 'from' | 'to'>): string {
  if (from === to) return formatDateLoose(from)
  const isShort = isDateStr(from) && isDateStr(to) && from.slice(0, 4) === to.slice(0, 4)
  return `${isShort ? shortDate(from) : formatDateLoose(from)}–${formatDateLoose(to)}`
}

/** Первая непустая строка ответа без знаков разметки. */
export function startOf(text: string): string {
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  for (const line of lines) {
    const plain = isMarkupOnly(line) ? '' : withoutMarkup(line)
    if (plain !== '') return cut(plain, START_LENGTH)
  }
  return cut(lines[0]?.trim() ?? '', START_LENGTH)
}

/** Черта, ограда кода, разделитель таблицы: слов в них нет. */
function isMarkupOnly(line: string): boolean {
  return /^\s*(```|~~~)/.test(line) || /^[\s\-*_=#>|:`~+]+$/.test(line)
}

/**
 * Разметка узнаётся по виду, а не разбирается: здесь только начало строки.
 * Длиннее `LINE_LOOK` не смотрим — до списка оно всё равно не дойдёт.
 */
function withoutMarkup(line: string): string {
  return line
    .slice(0, LINE_LOOK)
    .replace(/^\s*(?:(?:#{1,6}|[-*+•])\s+|>+\s*)+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*{1,3}|_{2,3}|~~|`+)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const LINE_LOOK = 1000

function cut(text: string, max: number): string {
  // По знакам, а не по половинам: смайлик не режется пополам.
  const all = [...text.slice(0, LINE_LOOK)]
  return all.length <= max ? all.join('') : `${all.slice(0, max - 1).join('').trimEnd()}…`
}

// ─── Запись ────────────────────────────────────────────────────────────────

/** `same` — ровно такой ответ уже лежит, и ничего не записано. */
export type AnswerSaved = { kind: 'saved' | 'same'; answer: Answer }

/**
 * Записать проверенный ответ. Есть ли такой уже, решает транзакция базы, а не
 * список на экране; удалённый с тем же текстом возвращается.
 */
export async function saveAnswer(fields: AnswerInput): Promise<AnswerSaved> {
  const id = await blobSha(fields.text)
  let same: Answer | undefined
  const [saved] = await db.updateMany('answers', (living) => {
    same = living.find((each) => each.id === id)
    return same ? [] : [{ id, updatedAt: nowIso(), ...fields }]
  })
  if (saved) return { kind: 'saved', answer: saved }
  if (same) return { kind: 'same', answer: same }
  throw new Error('ответ не записан')
}

/**
 * Удалить вместе с текстом: `db.remove` оставил бы его в надгробии. Дни
 * остаются — по ним запись знает свой файл.
 */
export async function dropAnswer(id: string): Promise<void> {
  await db.update('answers', id, (fresh) => ({ ...fresh, deleted: true, text: '', question: '', apps: null }))
}

/** Когда ответ сохранили: сохранённое не правится, и время записи — это оно. */
export function savedOn(answer: Answer): string {
  const at = new Date(answer.updatedAt)
  return formatDateLoose(Number.isNaN(at.getTime()) ? answer.day : toDateStr(at))
}
