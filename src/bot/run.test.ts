import { describe, expect, it } from 'vitest'
import type { App } from '../app/model.ts'
import { fakeGitHub, type FakeRepo } from '../reading/fakeGitHub.ts'
import { errorsFile } from '../shared/core/errors.ts'
import { blobSha } from '../shared/core/github.ts'
import { buildSummary, summaryFile } from '../shared/core/summary.ts'
import { shelfSummary } from '../shared/testing/shelf.ts'
import { DEFAULT_TITLE } from '../ui/title.ts'
import { botList, listText } from './list.ts'
import { expiryDay, NOT_PRIVATE, runBot, type RunInput } from './run.ts'
import { BotError, createTelegram } from './telegram.ts'

/** Всё выдуманное (Р-01): приложения, репозитории, токены, чат. 28.09.2026 — понедельник. */
const TODAY = '2026-09-28'
const TOKEN = 'fake-read-token'
const BOT_TOKEN = 'fake-bot-token'
const CHAT = '1001'
const SHELF: App = { id: 'A1', updatedAt: '', name: 'Полка', dataRepo: 'someone/shelf-data', site: 'https://example.org/shelf/', order: 1 }
const POND: App = { id: 'A2', updatedAt: '', name: 'Пруд', dataRepo: 'someone/pond-data', site: 'https://example.org/pond/', order: 2 }
const LIST = listText(botList([SHELF, POND], 'Мой учёт', 'https://example.org/meta/'))

const SESSIONS = [{ id: 's1', updatedAt: '2026-09-26T08:00:00.000Z', date: '2026-09-26', bookId: 'b', minutes: 90 }]
const SLICE = summaryFile(buildSummary(shelfSummary({ sessions: SESSIONS, books: [] }, '2026-09-27'), {}, '2026-09-27'))
const WITH_SLICE: FakeRepo = { files: { [SLICE.path]: SLICE.content } }

type Sent = { method: string; body: Record<string, unknown> }

/** Подставной Телеграм: тип чата, код ответа; что пришло — по порядку. */
function fakeTelegram(options: { type?: string; status?: number; offline?: boolean } = {}) {
  const sent: Sent[] = []
  const urls: string[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (options.offline) throw new TypeError('fetch failed')
    const url = String(input)
    urls.push(url)
    const method = url.slice(url.lastIndexOf('/') + 1)
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    sent.push({ method, body })
    if (options.status) return new Response(JSON.stringify({ ok: false, description: `эхо: ${String(body.text)}` }), { status: options.status })
    const result = method === 'getChat' ? { id: Number(CHAT), type: options.type ?? 'private' } : { message_id: sent.length }
    return new Response(JSON.stringify({ ok: true, result }), { status: 200 })
  }
  return { telegram: createTelegram({ token: BOT_TOKEN, fetch }), sent, urls }
}

/** GitHub, который ещё и сообщает день истечения токена. */
function withExpiry(fetch: typeof globalThis.fetch, header: string): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await fetch(input, init)
    const headers = new Headers(response.headers)
    headers.set('github-authentication-token-expiration', header)
    return new Response(await response.text(), { status: response.status, headers })
  }
}

function input(telegram: RunInput['telegram'], over: Partial<RunInput> = {}): RunInput {
  return {
    listText: LIST,
    readToken: TOKEN,
    chat: CHAT,
    period: 'lastWeek',
    today: TODAY,
    telegram,
    fetch: fakeGitHub({ [SHELF.dataRepo]: WITH_SLICE, [POND.dataRepo]: { files: {} } }).fetch,
    ...over,
  }
}

function messages(sent: Sent[]): Sent[] {
  return sent.filter((item) => item.method === 'sendMessage')
}

describe('запуск бота (Р-23…Р-29)', () => {
  it('личный чат: читает оба приложения, шлёт одно сообщение HTML без превью', async () => {
    const { telegram, sent } = fakeTelegram()
    const github = fakeGitHub({ [SHELF.dataRepo]: WITH_SLICE, [POND.dataRepo]: { files: {} } })
    expect(await runBot(input(telegram, { fetch: github.fetch }))).toEqual({ kind: 'sent', parts: 1 })
    expect(sent[0]).toEqual({ method: 'getChat', body: { chat_id: CHAT } })
    const [message] = messages(sent)
    expect(message?.body).toMatchObject({ chat_id: CHAT, parse_mode: 'HTML', disable_notification: false, link_preview_options: { is_disabled: true } })
    expect(message?.body.text).toContain('<b>Полка</b>\nпосчитано 27.09')
    expect(message?.body.text).toContain('<b>Пруд</b>\nсрез не отдаёт')
    // Только summary.json и только токеном чтения (Я-11, Я-34).
    expect(github.paths.filter((path) => path.includes('/git/blobs/'))).toHaveLength(1)
    expect(new Set(github.auth)).toEqual(new Set([`Bearer ${TOKEN}`]))
  })

  it('ошибки приложений бот не запрашивает и не шлёт (Р-58)', async () => {
    const { telegram, sent } = fakeTelegram()
    const at = '2026-09-26T10:00:00.000Z'
    const errors = errorsFile('phone', { device: 'phone', built: at, errors: [{ at, first: at, count: 1, message: 'TypeError: полка пуста', where: '#/', built: at }] })
    const files = { [SLICE.path]: SLICE.content, [errors.path]: errors.content }
    const github = fakeGitHub({ [SHELF.dataRepo]: { files }, [POND.dataRepo]: { files: { [errors.path]: errors.content } } })
    await runBot(input(telegram, { fetch: github.fetch }))
    expect(github.paths.filter((path) => path.includes('/git/blobs/'))).toEqual([`${SHELF.dataRepo}/git/blobs/${await blobSha(SLICE.content)}`])
    expect(JSON.stringify(sent)).not.toContain('полка пуста')
  })

  it('живых нет — одно сообщение без звука, а не молчание (Р-45)', async () => {
    const { telegram, sent } = fakeTelegram()
    const old = summaryFile(buildSummary(shelfSummary({ sessions: [], books: [] }, '2026-07-20'), {}, '2026-07-20'))
    const github = fakeGitHub({ [SHELF.dataRepo]: { files: { [old.path]: old.content } }, [POND.dataRepo]: { files: {} } })
    expect(await runBot(input(telegram, { fetch: github.fetch }))).toEqual({ kind: 'sent', parts: 1 })
    expect(messages(sent)[0]?.body).toMatchObject({ disable_notification: true, text: expect.stringContaining('<b>Давно не открывали</b>: Полка — с 20.07') })
  })

  it('живых нет: токен не видит одно — со звуком, срез битый — тоже, «срез не отдаёт» — без (Р-48)', async () => {
    const old = summaryFile(buildSummary(shelfSummary({ sessions: [], books: [] }, '2026-07-20'), {}, '2026-07-20'))
    const quiet: FakeRepo = { files: { [old.path]: old.content } }
    const cases: { pond: FakeRepo; silent: boolean; words: string }[] = [
      { pond: { status: 404 }, silent: false, words: '<b>Пруд</b>\nтокен не видит репозиторий' },
      { pond: { files: { [old.path]: '{' } }, silent: false, words: '<b>Пруд</b>\n' },
      { pond: { files: {} }, silent: true, words: '<b>Пруд</b>\nсрез не отдаёт' },
    ]
    for (const { pond, silent, words } of cases) {
      const { telegram, sent } = fakeTelegram()
      const github = fakeGitHub({ [SHELF.dataRepo]: quiet, [POND.dataRepo]: pond })
      await runBot(input(telegram, { fetch: github.fetch }))
      expect(messages(sent)).toHaveLength(1)
      expect(messages(sent)[0]?.body).toMatchObject({ disable_notification: silent, text: expect.stringContaining(words) })
    }
  })

  it('чат не личный — ничего не читается и не шлётся (Я-33, Р-25)', async () => {
    const { telegram, sent } = fakeTelegram({ type: 'group' })
    const github = fakeGitHub({ [SHELF.dataRepo]: WITH_SLICE })
    await expect(runBot(input(telegram, { fetch: github.fetch }))).rejects.toThrow(new BotError(NOT_PRIVATE))
    expect(messages(sent)).toHaveLength(0)
    expect(github.paths).toHaveLength(0)
  })

  it('401 у всех — одна строка про токен бота', async () => {
    const { telegram, sent } = fakeTelegram()
    const github = fakeGitHub({ [SHELF.dataRepo]: { status: 401 }, [POND.dataRepo]: { status: 401 } })
    await runBot(input(telegram, { fetch: github.fetch }))
    expect(messages(sent)[0]?.body.text).toContain('Токен бота не принят')
  })

  it('день истечения — из заголовка GitHub; скоро — строка в шапке', async () => {
    const { telegram, sent } = fakeTelegram()
    const github = fakeGitHub({ [SHELF.dataRepo]: WITH_SLICE, [POND.dataRepo]: WITH_SLICE })
    await runBot(input(telegram, { fetch: withExpiry(github.fetch, '2026-10-10 12:00:00 +0500') }))
    expect(messages(sent)[0]?.body.text).toContain('Токен бота истекает 10.10')
  })

  it('bot.json нет или он битый — сообщение об этом, не сводка', async () => {
    const missing = fakeTelegram()
    await runBot(input(missing.telegram, { listText: null }))
    expect(messages(missing.sent)[0]?.body.text).toBe(`<b>${DEFAULT_TITLE}</b>\nСписок приложений для бота не читается: файла нет.`)

    const broken = fakeTelegram()
    await runBot(input(broken.telegram, { listText: '{' }))
    expect(messages(broken.sent)[0]?.body.text).toContain('не читается: файл — не JSON.')
  })
})

describe('ежедневный запуск: слать ли — решает день (Р-44)', () => {
  const SATURDAY = listText(botList([SHELF, POND], 'Мой учёт', 'https://example.org/meta/', 'saturday'))
  /** 27.09.2026 — воскресенье, 01.08.2027 — тоже, и 1-е число. */
  const SUNDAY = '2026-09-27'

  it('не тот день — ни одного запроса ни к GitHub, ни к Телеграму', async () => {
    for (const over of [
      { listText: LIST, today: SUNDAY },
      { listText: SATURDAY, today: TODAY },
      { listText: null, today: SUNDAY },
    ]) {
      const { telegram, urls } = fakeTelegram()
      const github = fakeGitHub({ [SHELF.dataRepo]: WITH_SLICE, [POND.dataRepo]: WITH_SLICE })
      const result = await runBot(input(telegram, { period: 'auto', fetch: github.fetch, ...over }))
      expect(result).toMatchObject({ kind: 'quiet', log: expect.stringContaining('сегодня сводки по расписанию нет') })
      expect(urls).toEqual([])
      expect(github.paths).toEqual([])
    }
  })

  it('в свой день — сводка: воскресенье — «Прошлая неделя», суббота — «Эта неделя»', async () => {
    const sunday = fakeTelegram()
    expect(await runBot(input(sunday.telegram, { period: 'auto' }))).toEqual({ kind: 'sent', parts: 1 })
    expect(messages(sunday.sent)[0]?.body.text).toContain('Прошлая неделя · 21–27 сентября 2026')

    const saturday = fakeTelegram()
    await runBot(input(saturday.telegram, { period: 'auto', listText: SATURDAY, today: SUNDAY }))
    expect(messages(saturday.sent)[0]?.body.text).toContain('Эта неделя · 21–27 сентября 2026')
  })

  it('совпало с 1-м числом — два сообщения, сначала неделя; срезы читаются один раз', async () => {
    const { telegram, sent } = fakeTelegram()
    const github = fakeGitHub({ [SHELF.dataRepo]: WITH_SLICE, [POND.dataRepo]: WITH_SLICE })
    await runBot(input(telegram, { period: 'auto', listText: SATURDAY, today: '2027-08-01', fetch: github.fetch }))
    const texts = messages(sent).map((message) => String(message.body.text))
    expect(texts).toHaveLength(2)
    expect(texts[0]).toContain('Эта неделя · ')
    expect(texts[1]).toContain('Прошлый месяц · ')
    expect(github.paths.filter((path) => path.includes('/git/blobs/'))).toHaveLength(2)
  })

  it('список не читается, понедельник — сообщение об этом', async () => {
    const { telegram, sent } = fakeTelegram()
    await runBot(input(telegram, { period: 'auto', listText: null }))
    expect(messages(sent)[0]?.body.text).toContain('не читается: файла нет.')
  })

  it('отрезок задан — уходит сразу, день и выбор не смотрятся', async () => {
    for (const [period, label] of [
      ['lastWeek', 'Прошлая неделя'],
      ['lastMonth', 'Прошлый месяц'],
      ['thisWeek', 'Эта неделя'],
    ] as const) {
      const { telegram, sent } = fakeTelegram()
      await runBot(input(telegram, { period, listText: SATURDAY, today: '2026-09-23' }))
      expect(messages(sent)).toHaveLength(1)
      expect(messages(sent)[0]?.body.text).toContain(`${label} · `)
    }
  })
})

describe('Телеграм недоступен — свои слова, без тела ответа и адреса (Р-29)', () => {
  it('отказ на отправке: код и метод; ни текста сообщения, ни токена', async () => {
    const { telegram } = fakeTelegram({ status: 400 })
    const error = await runBot(input(telegram)).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(BotError)
    const text = (error as Error).message
    expect(text).toBe('Телеграм ответил 400 на getChat — чат не найден: проверь секрет TELEGRAM_CHAT и напиши боту /start')
    expect(text).not.toContain('эхо')
    expect(text).not.toContain(BOT_TOKEN)
  })

  it('токен бота не принят', async () => {
    const { telegram } = fakeTelegram({ status: 401 })
    await expect(runBot(input(telegram))).rejects.toThrow('токен бота не принят: проверь секрет TELEGRAM_TOKEN')
  })

  it('нет связи', async () => {
    const { telegram } = fakeTelegram({ offline: true })
    await expect(runBot(input(telegram))).rejects.toThrow(new BotError('Телеграм недоступен: нет связи (getChat)'))
  })
})

describe('день истечения токена', () => {
  it('из заголовка GitHub — день; не дата — null', () => {
    expect(expiryDay('2027-09-09 12:00:00 +0300')).toBe('2027-09-09')
    expect(expiryDay(null)).toBeNull()
    expect(expiryDay('никогда')).toBeNull()
  })
})
