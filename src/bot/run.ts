/**
 * Один запуск бота: список → слать ли сегодня → чат → срезы → сообщение →
 * отправка (Р-23…Р-29, Р-44).
 *
 * При ежедневном расписании (`auto`) сначала — день: не сегодня — ни одного
 * запроса ни к GitHub, ни к Телеграму. Дальше — личный ли чат (Я-33, Р-25):
 * нет — ничего не читается и не шлётся. Список не читается — об этом сообщение
 * в Телеграм (Р-29). Срезы читаются параллельно тем же `readSummary`, что
 * у «Сводки», один раз на все сообщения дня; ошибка одного приложения остальных
 * не трогает. Архива у бота нет — отпечаток не сверяется.
 *
 * Сеть и Телеграм приходят параметрами: тесты — на подставных (Р-01).
 * В лог отсюда не уходит ничего: итог — число отправленных частей или строка
 * тихого дня своими словами.
 */

import { isDateStr, type DateStr } from '../shared/core/dates.ts'
import { readSummary } from '../reading/read.ts'
import { titleOf } from '../ui/title.ts'
import { parseBotList, type ParsedList } from './list.ts'
import { botMessage, listProblemMessage, type AppRead, type MessagePart } from './message.ts'
import { planToday, type BotPeriod, type Today } from './schedule.ts'
import { BotError, type Telegram } from './telegram.ts'

/** Заголовок GitHub с днём истечения fine-grained токена. */
const EXPIRY_HEADER = 'github-authentication-token-expiration'

/** Бот пишет только в личный чат (Я-33). */
export const NOT_PRIVATE = 'чат не личный — бот пишет только в личный чат'

export type RunInput = {
  /** Текст `bot.json`; `null` — файла нет. */
  listText: string | null
  readToken: string
  chat: string
  /** Отрезок — слать сразу его; `auto` — решить по дню (Р-44). */
  period: BotPeriod
  today: DateStr
  telegram: Telegram
  /** Сеть к GitHub; подменяется в тестах. */
  fetch?: typeof globalThis.fetch
}

/** «2027-09-09 12:00:00 +0300» → «2027-09-09»; не дата — `null`. */
export function expiryDay(header: string | null): DateStr | null {
  const day = header?.slice(0, 10) ?? ''
  return isDateStr(day) ? day : null
}

async function send(input: RunInput, parts: readonly MessagePart[]): Promise<number> {
  for (const part of parts) await input.telegram.send(input.chat, part)
  return parts.length
}

/** Что слать: по дню или сразу заданный отрезок — тогда день не смотрится. */
function planOf(period: BotPeriod, parsed: ParsedList, today: DateStr): Today {
  if (period === 'auto') return planToday(parsed, today)
  return parsed.ok ? { kind: 'send', list: parsed.list, choices: [period] } : { kind: 'problem', problem: parsed.problem }
}

/** Итог запуска: отправленные части или тихий день со строкой для лога. */
export type RunResult = { kind: 'sent'; parts: number } | { kind: 'quiet'; log: string }

/** Запуск. Телеграм недоступен — `BotError`. */
export async function runBot(input: RunInput): Promise<RunResult> {
  const parsed: ParsedList = input.listText === null ? { ok: false, problem: 'файла нет' } : parseBotList(input.listText)
  const plan = planOf(input.period, parsed, input.today)
  if (plan.kind === 'quiet') return plan

  if ((await input.telegram.chatType(input.chat)) !== 'private') throw new BotError(NOT_PRIVATE)
  if (plan.kind === 'problem') return { kind: 'sent', parts: await send(input, listProblemMessage(titleOf(null), plan.problem)) }
  const { list } = plan

  const network = input.fetch ?? globalThis.fetch
  let tokenExpires: DateStr | null = null
  const fetch: typeof globalThis.fetch = async (request, init) => {
    const response = await network(request, init)
    tokenExpires = expiryDay(response.headers.get(EXPIRY_HEADER)) ?? tokenExpires
    return response
  }

  const reads = await Promise.all(
    list.apps.map(async (app): Promise<AppRead> => {
      const result = await readSummary({ dataRepo: app.dataRepo, token: input.readToken, lastSha: null, fetch })
      switch (result.kind) {
        case 'new':
          return { app, kind: 'read', summary: result.summary }
        case 'same':
          // Без отпечатка «тот же» не бывает.
          return { app, kind: 'failed', text: 'срез не прочитан', badToken: false, notGiven: false }
        case 'none':
        case 'broken':
          return { app, kind: 'failed', text: result.text, badToken: false, notGiven: result.kind === 'none' }
        case 'failed':
          return { app, kind: 'failed', text: result.text, badToken: result.failure === 'badToken', notGiven: false }
      }
    }),
  )

  let parts = 0
  for (const choice of plan.choices) {
    parts += await send(input, botMessage({ title: list.title, summaryUrl: list.summaryUrl, choice, today: input.today, reads, tokenExpires }))
  }
  return { kind: 'sent', parts }
}
