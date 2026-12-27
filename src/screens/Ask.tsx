import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { config } from '../app/config.ts'
import { carriedApps, memoryOf, pastAnswer, pastChoice, pastLine, pickAfterApp, type PastPick } from '../ask/answers.ts'
import { familyText, packLine, type AskApp } from '../ask/pack.ts'
import { ANSWERS_PATH, FAMILY_SPANS, familyPeriod, familyQuestions, spanFrom, spanLabel, type FamilySpan } from '../ask/span.ts'
import { askFileName, OWN_QUESTION, questionText, sizeText } from '../shared/core/ask.ts'
import { formatPeriod } from '../shared/core/dates.ts'
import { canShareFiles, copyText, deliver } from '../shared/ui/deliver.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { useReading } from '../ui/reading.tsx'
import { rememberAsk, useAnswers } from '../ui/useAnswers.ts'
import { useAskApps, type AskRow } from '../ui/useAskApps.ts'
import { useToken } from '../ui/useToken.ts'
import { NoToken } from './NoToken.tsx'
import { FAMILY_TAB } from './tabs.ts'

/** Длиннее — многие ИИ файл целиком не примут: сказано рядом с размером, но не запрещено. */
const BIG_TEXT = 500_000

/**
 * «Спросить ИИ» обо всей семье (Р-41): записи приложений за период одним
 * файлом вместе с вопросом. Вид и слова — как у «Спросить ИИ» приложений
 * (Я-50); экран свой: год и приложения чипами ядро не знает.
 *
 * Итогов приложение не считает — только сколько записей в файле и за какие
 * месяцы. Прошлый итог идёт в файл сам, памятью или началом (Р-62). Текст
 * собран заранее, а не по кнопке: «Поделиться» и буфер в Safari работают
 * только прямо из нажатия. Сам экран никуда ничего не шлёт.
 */
export function Ask() {
  const day = useToday()
  const token = useToken()
  const { apps, states } = useReading()
  const [params, setParams] = useSearchParams()
  const span = spanFrom(params.get('span'))
  const period = useMemo(() => familyPeriod(span, day), [span, day])
  const { rows, own: ownIds, reading, pick } = useAskApps(apps, token, period, states)
  const answers = useAnswers()

  // Прошлый итог (Р-62): последний, а что из него идёт — память или начало.
  const past = useMemo(() => {
    const answer = pastAnswer(answers ?? [], period)
    return answer && { answer, memory: memoryOf(answer.text) }
  }, [answers, period])
  const [pastPick, setPastPick] = useState<PastPick>(null)
  const pastState =
    past && pastChoice(past.answer, rows.map(({ app, picked }) => ({ id: app.id, name: app.name, picked })), ownIds, pastPick)
  const pastGiven = pastState?.isOn ? past : null

  const questions = familyQuestions(span, day)
  // null — не выбирали: первый вопрос периода. «Итог года» вне года не показывается — тоже первый.
  const [wanted, setWanted] = useState<string | null>(null)
  const chosen =
    wanted === OWN_QUESTION || questions.some((each) => each.id === wanted) ? (wanted ?? '') : (questions[0]?.id ?? OWN_QUESTION)
  const [own, setOwn] = useState('')
  /** Свой вопрос, который уже унесли: терять в нём нечего (Р-57). */
  const [given, setGiven] = useState('')
  useUnsaved(differs('', own) && differs(given, own))
  const question = questionText(questions, chosen, own)

  const [sharable] = useState(canShareFiles)
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const picked = rows.filter((row) => row.picked)
  // Итоги ещё читаются — тоже ждём: иначе файл ушёл бы без прошлого молча.
  const blocked = reading || answers === null ? readingLine(picked) : whyNot(picked, question)
  const text =
    blocked || question === null
      ? null
      : familyText({ question, period, day, apps: rows.map(inText), past: pastGiven && { ...pastGiven.answer, memory: pastGiven.memory } })
  const name = askFileName(config.dbName, day)

  function changed() {
    setNote('')
    setError('')
    setManual(false)
  }

  /**
   * Текст ушёл. Отдали с готовым вопросом — свой, набранный раньше, остался здесь.
   * Что было в файле, помнит устройство: подставится к ответу ИИ (Р-61).
   */
  function carried() {
    if (chosen === OWN_QUESTION) setGiven(own)
    rememberAsk({
      day,
      from: period.from,
      to: period.to,
      question: questions.find((each) => each.id === chosen)?.label ?? own.trim(),
      apps: carriedApps(
        picked.filter((row) => row.read && !('failed' in row.read)).map((row) => row.app.id),
        pastGiven && pastGiven.answer,
      ),
    })
  }

  async function send() {
    if (text === null) return
    changed()
    setBusy(true)
    try {
      const sent = await deliver(sharable ? 'share' : 'file', name, text, 'text/plain')
      if (sent) carried()
      if (sent) setNote(sharable ? 'Файл отправлен.' : `Файл ${name} сохранён — приложи его в беседе с ИИ.`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Неизвестная ошибка')
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    if (text === null) return
    changed()
    if (await copyText(text)) {
      carried()
      setNote('Скопировано — вставь в беседу с ИИ.')
    } else {
      setManual(true)
      setNote('Скопировать не вышло — выдели текст ниже вручную.')
    }
  }

  return (
    <div className="ask">
      <header className="screen-head">
        <h1>Спросить ИИ</h1>
        <p className="muted">
          Вопрос и записи всех приложений за период — одним файлом: отдай его Claude или ChatGPT. Само приложение
          никуда ничего не отправляет. В файле — записи как есть, вместе со здоровьем и заметками.
        </p>
      </header>

      {answers && answers.length > 0 && (
        <p className="block">
          <Link className="btn" to={ANSWERS_PATH}>
            Итоги ИИ · {answers.length}
          </Link>
        </p>
      )}

      {token === null && <NoToken />}

      {token && apps?.length === 0 && (
        <section className="block">
          <p className="stub">
            Приложений пока нет. Добавь их во вкладке <Link to={FAMILY_TAB.to}>«{FAMILY_TAB.name}»</Link> — записи
            берутся из их репозиториев данных.
          </p>
        </section>
      )}

      {token && apps && apps.length > 0 && (
        <>
          <section className="block">
            <h2>Период</h2>
            <Chips
              label="Период"
              options={FAMILY_SPANS.map((each) => ({ id: each, label: spanLabel(each, day) }))}
              chosen={span}
              onChoose={(id: FamilySpan) => {
                changed()
                setParams({ span: id }, { replace: true })
              }}
            />
            <p className="muted">{formatPeriod(period)}</p>
          </section>

          <section className="block">
            <h2>Вопрос</h2>
            <Chips
              label="Вопрос"
              options={[...questions, { id: OWN_QUESTION, label: 'Свой вопрос' }]}
              chosen={chosen}
              onChoose={(id) => {
                changed()
                setWanted(id)
              }}
            />
            {chosen === OWN_QUESTION ? (
              <label className="field">
                <span>Свой вопрос</span>
                <textarea
                  name="ai-question"
                  rows={3}
                  value={own}
                  placeholder="Например: как сон связан с тренировками?"
                  onChange={(event) => {
                    changed()
                    setOwn(event.target.value)
                  }}
                />
              </label>
            ) : (
              <p className="muted">{question}</p>
            )}
          </section>

          <section className="block">
            <h2>Приложения</h2>
            <div className="chips" role="group" aria-label="Приложения">
              {rows.map((row) => (
                <button
                  key={row.app.id}
                  type="button"
                  className={row.picked ? 'chip chip--on' : 'chip'}
                  aria-pressed={row.picked}
                  onClick={() => {
                    changed()
                    pick(row.app.id, !row.picked)
                    setPastPick((before) => pickAfterApp(before, !row.picked))
                  }}
                >
                  {row.app.name}
                </button>
              ))}
            </div>
            {rows
              .filter((row) => row.money && !row.picked)
              .map((row) => (
                <p key={row.app.id} className="muted">
                  «{row.app.name}» снято: внутри деньги и остатки. Включи сам, если готов отдать их ИИ.
                </p>
              ))}
            {past && pastState && (
              <>
                <div className="row row--wrap">
                  <button
                    type="button"
                    className={pastState.isOn ? 'chip chip--on' : 'chip'}
                    aria-pressed={pastState.isOn}
                    onClick={() => {
                      changed()
                      setPastPick(pastState.isOn ? 'off' : { on: past.answer.id })
                    }}
                  >
                    Прошлый итог
                  </button>
                  <span className="muted">{pastLine(past.answer, past.memory)}</span>
                </div>
                {pastState.why && <p className="muted ask__why">{pastState.why}</p>}
              </>
            )}
          </section>

          {picked.length > 0 && (
            <Fold id="ask:inside" title="Что войдёт">
              <ul className="plain">
                {picked.map(({ app, read }) => (
                  <li key={app.id}>
                    <strong>{app.name}</strong>
                    {!read ? (
                      <span className="muted"> — читаю…</span>
                    ) : 'failed' in read ? (
                      <span className="error"> — не прочитано: {read.failed}</span>
                    ) : (
                      <span className="muted"> — {packLine(read)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </Fold>
          )}

          <section className="block">
            <p className="muted" role="status">
              {text === null ? blocked : `${sizeText(text)}.`}
              {text !== null && text.length > BIG_TEXT && (
                <> Многие ИИ такой файл целиком не примут: сократи период или сними приложение.</>
              )}
            </p>
            <div className="row row--wrap">
              <button type="button" className="btn btn--primary" onClick={() => void send()} disabled={text === null || busy}>
                {sharable ? 'Поделиться файлом' : 'Сохранить файл'}
              </button>
              <button type="button" className="btn" onClick={() => void copy()} disabled={text === null || busy}>
                Скопировать
              </button>
              <Link className="btn" to={ANSWERS_PATH}>
                Сохранить ответ ИИ
              </Link>
            </div>
            {note && <p className="muted">{note}</p>}
            {error && <p className="error">{error}</p>}
            {/* Что уйдёт — видно целиком до отправки; не дался буфер — выделить руками. */}
            {text !== null &&
              (manual ? (
                <pre className="prompt">{text}</pre>
              ) : (
                <Fold id="ask:text" title="Показать текст" sub folded>
                  <pre className="prompt">{text}</pre>
                </Fold>
              ))}
          </section>
        </>
      )}
    </div>
  )
}

/** Выбор одного: период или вопрос. */
function Chips<Id extends string>({
  label,
  options,
  chosen,
  onChoose,
}: {
  label: string
  options: readonly { id: Id; label: string }[]
  chosen: string
  onChoose: (id: Id) => void
}) {
  return (
    <div className="chips" role="radiogroup" aria-label={label}>
      {options.map((each) => (
        <button
          key={each.id}
          type="button"
          role="radio"
          className={each.id === chosen ? 'chip chip--on' : 'chip'}
          aria-checked={each.id === chosen}
          onClick={() => onChoose(each.id)}
        >
          {each.label}
        </button>
      ))}
    </div>
  )
}

/** Приложение для текста. Причина чтения туда не идёт: в ней — имя репозитория. */
function inText({ app, picked, read }: AskRow): AskApp {
  if (!picked) return { name: app.name, read: 'off' }
  return { name: app.name, read: !read || 'failed' in read ? 'failed' : read }
}

function readingLine(picked: readonly AskRow[]): string {
  return `Читаю: ${picked.filter((row) => row.read).length} из ${picked.length}`
}

/** Почему отдавать нечего; пусто — есть что. */
function whyNot(picked: readonly AskRow[], question: string | null): string {
  if (picked.length === 0) return 'Выбери хотя бы одно приложение.'
  const failed = picked.filter((row) => row.read && 'failed' in row.read).length
  if (failed === picked.length) return 'Ни одно приложение не прочитано — отдавать нечего. Причины — выше.'
  if (!picked.some((row) => row.read && !('failed' in row.read) && row.read.total > 0)) {
    return failed > 0
      ? 'Записей за этот период нет, а часть приложений не прочитана — причины выше.'
      : 'Записей за этот период нет ни в одном из выбранных приложений.'
  }
  return question === null ? 'Напиши вопрос.' : ''
}
