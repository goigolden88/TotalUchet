import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import type { Answer } from '../app/model.ts'
import {
  checkAnswer,
  decodeFile,
  dropAnswer,
  fileTooBig,
  oddYears,
  periodText,
  saveAnswer,
  savedOn,
  startOf,
  type AnswerDates,
  type AnswerProblems,
  type AnswerSaved,
  type AskLast,
  type OddYear,
} from '../ask/answers.ts'
import { ANSWERS_PATH, answerHref } from '../ask/span.ts'
import { askPeriod } from '../shared/core/ask.ts'
import { formatDateLoose } from '../shared/core/dates.ts'
import { copyText } from '../shared/ui/deliver.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { notSaved, useOnce } from '../shared/ui/once.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { useAnswers, useAskLast } from '../ui/useAnswers.ts'
import { usePlace } from '../ui/usePlace.ts'

/** Откуда открыли ответ: из списка — после удаления возвращаемся в него же, а не кладём второй. */
type FromList = { list: true }

/**
 * «Итоги ИИ» (Р-61): ответы, которые человек вставил сам, — сохранить, найти,
 * открыть, удалить. Адрес с `?id=` — один ответ. Ни токен, ни приложения,
 * ни сеть не нужны. Сохранённое не правится.
 *
 * Внутри здоровье и деньги: ни ответ, ни вопрос не идут дальше этого экрана,
 * синхронизации и обеих копий.
 */
export function Answers() {
  const [params] = useSearchParams()
  const id = params.get('id')
  const answers = useAnswers()
  const last = useAskLast()

  if (answers === null || last === undefined) return null
  if (id === null) return <AnswerList answers={answers} last={last} />
  return <AnswerView key={id} answer={answers.find((each) => each.id === id)} />
}

function AnswerList({ answers, last }: { answers: readonly Answer[]; last: AskLast | null }) {
  usePlace(true)
  const from: FromList = { list: true }

  return (
    <div className="answers">
      <header className="screen-head">
        <h1>Итоги ИИ</h1>
        <p className="muted">Ответы ИИ, которые ты сохранил. Открываются и без сети.</p>
      </header>

      <Fold id="answers:new" title="Сохранить ответ ИИ">
        <AnswerForm last={last} />
      </Fold>

      <section className="block">
        <h2>Сохранённые</h2>
        {answers.length === 0 ? (
          <p className="stub">
            Пока ни одного. Отдай ИИ файл из «Спросить ИИ», скопируй его ответ, вернись сюда и вставь выше.
          </p>
        ) : (
          <ul className="answers__list">
            {answers.map((answer) => (
              <li key={answer.id}>
                <Link className="answers__item" to={answerHref(answer.id)} state={from}>
                  <span className="answers__when">
                    <strong>{formatDateLoose(answer.day)}</strong> <span className="muted">за {periodText(answer)}</span>
                  </span>
                  {answer.question && <span className="answers__question">{answer.question}</span>}
                  <span className="muted">{startOf(answer.text)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/**
 * Форма нового ответа. Период, вопрос и приложения — из последнего файла,
 * отданного на этом устройстве; `edits` — только то, что человек поправил сам:
 * подставленное набранным не считается (Р-57).
 */
function AnswerForm({ last }: { last: AskLast | null }) {
  const day = useToday()
  const [text, setText] = useState('')
  const [edits, setEdits] = useState<Partial<AnswerDates>>({})
  /** «Это ответ на другой файл»: подставленного нет. */
  const [isOther, setIsOther] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [problems, setProblems] = useState<AnswerProblems>({})
  const [error, setError] = useState('')
  /** Годы, о которых спрашиваем до записи (Р-63); пусто — вопроса нет. */
  const [odd, setOdd] = useState<readonly OddYear[]>([])
  const [done, setDone] = useState<AnswerSaved | null>(null)
  const { busy, once } = useOnce()
  const file = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const question = useRef<HTMLDivElement>(null)

  const source = isOther ? null : last
  const base: AnswerDates = source
    ? { day: source.day, from: source.from, to: source.to, question: source.question }
    : { day, ...askPeriod('month', day), question: '' }
  const fields = { ...base, ...edits }
  // Такой ответ уже лежит — терять в форме нечего.
  useUnsaved(done?.kind !== 'same' && (differs('', text) || differs(base, fields)))

  function changed() {
    setProblems({})
    setError('')
    setOdd([])
    setDone(null)
  }

  // На узком телефоне вопрос встаёт ниже края экрана: «Сохранить» молчало бы.
  useEffect(() => {
    if (odd.length > 0) question.current?.scrollIntoView({ block: 'nearest' })
  }, [odd])

  /** «Исправить» — к первому странному году; запись ничего не записала. */
  function fix() {
    const [first] = odd
    setOdd([])
    if (first) form.current?.querySelector<HTMLInputElement>(`[name=answer-${first.field}]`)?.focus()
  }

  /** `asIs` — человек ответил, что годы верны. */
  async function save(asIs = false) {
    changed()
    const checked = checkAnswer({ ...fields, text, apps: source?.apps ?? null }, day)
    if (!checked.ok) {
      setProblems(checked.problems)
      // Причина у поля, а поля свёрнуты в одну строку — раскрыть.
      if (checked.problems.day || checked.problems.from || checked.problems.to) setIsOpen(true)
      return
    }
    const strange = asIs ? [] : oddYears(checked.fields, day)
    if (strange.length > 0) {
      setOdd(strange)
      setIsOpen(true)
      return
    }
    try {
      await once(async () => {
        const saved = await saveAnswer(checked.fields)
        setDone(saved)
        if (saved.kind === 'same') return
        setText('')
        setEdits({})
        setIsOther(false)
        setIsOpen(false)
      })
    } catch (failure) {
      setError(notSaved(failure))
    }
  }

  async function pick(chosen: File) {
    changed()
    const tooBig = fileTooBig(chosen.size)
    if (tooBig) {
      setProblems({ text: tooBig })
      return
    }
    try {
      await once(async () => {
        const read = decodeFile(new Uint8Array(await chosen.arrayBuffer()))
        if (!read.ok) setProblems({ text: read.reason })
        else if (text.trim() === '' || window.confirm('В поле уже есть текст. Заменить его текстом из файла?')) setText(read.text)
      })
    } catch {
      setProblems({ text: 'Файл не прочитался — попробуй выбрать его ещё раз' })
    }
  }

  function field(key: keyof AnswerDates) {
    return {
      name: `answer-${key}`,
      value: fields[key],
      disabled: busy,
      onChange: (event: { target: { value: string } }) => {
        changed()
        const { value } = event.target
        setEdits((before) => ({ ...before, [key]: value }))
      },
    }
  }

  return (
    <form
      ref={form}
      className="form"
      // Причину у поля пишем сами: своё окошко браузер показал бы вместо неё.
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Field label="Ответ ИИ" problem={problems.text}>
        <textarea
          name="answer-text"
          rows={8}
          value={text}
          readOnly={busy}
          placeholder="Вставь сюда ответ целиком"
          onChange={(event) => {
            changed()
            setText(event.target.value)
          }}
        />
      </Field>

      {source && (
        <>
          <p className="muted answers__source">
            К файлу от {formatDateLoose(source.day)}: {periodText(source)}, «{startOf(source.question)}»
          </p>
          <div className="row row--wrap">
            {!isOpen && (
              <button type="button" className="btn" disabled={busy} onClick={() => setIsOpen(true)}>
                Поправить
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                changed()
                setIsOther(true)
              }}
            >
              Это ответ на другой файл
            </button>
          </div>
        </>
      )}

      {(isOpen || !source) && (
        <>
          <div className="answers__dates">
            <Field label="Собран" problem={problems.day}>
              <input type="date" max={day} {...field('day')} />
            </Field>
            <Field label="С" problem={problems.from}>
              <input type="date" {...field('from')} />
            </Field>
            <Field label="По" problem={problems.to}>
              <input type="date" {...field('to')} />
            </Field>
          </div>
          <Field label="Вопрос">
            <textarea rows={2} placeholder="Можно не писать" {...field('question')} />
          </Field>
        </>
      )}

      <div className="row row--wrap">
        <button type="submit" className="btn btn--primary" disabled={busy || text.trim() === ''}>
          Сохранить
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()}>
          Выбрать файл
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept=".txt,.md,text/plain,text/markdown"
        hidden
        onChange={(event) => {
          const chosen = event.target.files?.[0]
          if (chosen) void pick(chosen)
          // Тот же файл должен выбираться повторно — без сброса второй выбор не даёт события.
          event.target.value = ''
        }}
      />

      {odd.length > 0 && (
        <div ref={question} role="alert">
          <p>Проверь год: {odd.map(({ text }) => text).join(', ')}. Сохранённое потом не поправить.</p>
          <div className="row row--wrap">
            <button type="button" className="btn btn--primary" disabled={busy} onClick={fix}>
              Исправить
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void save(true)}>
              Сохранить как есть
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <div className="row row--wrap" role="status">
          <span>{done.kind === 'same' ? `Этот ответ уже сохранён ${savedOn(done.answer)}` : 'Ответ сохранён'}</span>
          <Link className="btn" to={answerHref(done.answer.id)} state={{ list: true } satisfies FromList}>
            Открыть его
          </Link>
        </div>
      )}
    </form>
  )
}

function Field({ label, problem, children }: { label: string; problem?: string | undefined; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {problem && (
        <span className="error" role="alert">
          {problem}
        </span>
      )}
    </label>
  )
}

/** Один ответ. Текст — текстом: разметка видна буквами, ссылки не нажимаются. */
function AnswerView({ answer }: { answer: Answer | undefined }) {
  usePlace(true)
  const navigate = useNavigate()
  const isFromList = (useLocation().state as Partial<FromList> | null)?.list === true
  const { busy, once } = useOnce()
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  if (!answer) {
    return (
      <div className="answers">
        <header className="screen-head">
          <h1>Итоги ИИ</h1>
        </header>
        <p>Этого итога здесь нет: его удалили или он ещё не приехал с другого устройства.</p>
        <Link className="btn" to={ANSWERS_PATH} replace>
          Все итоги ИИ
        </Link>
      </div>
    )
  }

  const { id, day, question, text } = answer

  async function copy() {
    setError('')
    setNote((await copyText(text)) ? 'Скопировано' : 'Скопировать не вышло — выдели текст вручную.')
  }

  async function drop() {
    if (!window.confirm(`Удалить итог от ${formatDateLoose(day)}? Он пропадёт на всех твоих устройствах. Вернуть нельзя.`)) return
    setNote('')
    setError('')
    try {
      await once(async () => {
        await dropAnswer(id)
        if (isFromList) navigate(-1)
        else navigate(ANSWERS_PATH, { replace: true })
      })
    } catch (failure) {
      setError(notSaved(failure))
    }
  }

  return (
    <div className="answers">
      <header className="screen-head">
        <h1>Итог от {formatDateLoose(day)}</h1>
        <p className="muted">За {periodText(answer)}</p>
        {question && <p className="answers__asked">{question}</p>}
      </header>
      <div className="row row--wrap">
        <button type="button" className="btn" onClick={() => void copy()}>
          Скопировать
        </button>
        <button type="button" className="btn btn--danger" disabled={busy} onClick={() => void drop()}>
          Удалить
        </button>
      </div>
      {note && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="answers__text">{text}</div>
    </div>
  )
}
