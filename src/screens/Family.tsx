import { useEffect, useRef, useState, type RefObject } from 'react'
import { useSearchParams } from 'react-router-dom'
import { checkApp, nextOrder, withOpened, type AppInput } from '../app/apps.ts'
import { config } from '../app/config.ts'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import { isCalm, stateLine, type AppState } from '../reading/refresh.ts'
import { repoStatus, repoStatusText } from '../reading/repos.ts'
import { nowIso, type DateStr } from '../shared/core/dates.ts'
import type { Edited } from '../shared/core/edited.ts'
import { ulid } from '../shared/core/id.ts'
import type { FieldNames } from '../shared/ui/edited.ts'
import { EditedNote } from '../shared/ui/EditedNote.tsx'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { notSaved, useOnce } from '../shared/ui/once.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { foldSummary, useReadOnOpen } from '../ui/reading.tsx'
import { useArchiveLabels, useBundles } from '../ui/useBundles.ts'
import { useTitle } from '../ui/useTitle.ts'
import { replaceForm, useUnsavedForm } from '../ui/useUnsavedForm.ts'
import { freshness } from '../view/periods.ts'
import { BundlesSection } from './Bundles.tsx'
import { Head } from './Head.tsx'
import { NoToken } from './NoToken.tsx'
import { FAMILY_TAB, LINE_TAB } from './tabs.ts'

/**
 * «Семья» — приложения семьи (Р-07). Список — записи человека, не код
 * (Я-16, Я-22): добавить, поправить, убрать; порядок — числом в той же
 * форме (Р-10).
 *
 * У каждого приложения — состояние среза теми же словами, что на «Линии»;
 * чтение с ней общее и идёт при открытии экрана (Р-13) и при возвращении
 * в приложение (Р-40). Приложение — блоком,
 * который сворачивается; у свёрнутого — итог. «Как установить» — один блок
 * со ссылкой на сайт каждого: поставить соседа отсюда браузер не даёт,
 * отметки «установлено» нет (Р-07).
 *
 * У каждого — сверка имени его репозитория в общей базе устройства со
 * списком (Р-34): занятое другим именем переписывает только человек.
 *
 * Ниже приложений — связки (Р-21): с «Экрана периода» сюда ведёт ссылка
 * `?bundle=<id>`, и форма этой связки открыта.
 */
export function Family() {
  const { apps, token, states, repos, writeRepo } = useReadOnOpen()
  const day = useToday()
  const bundles = useBundles()
  const archive = useArchiveLabels(bundles)
  const [params, setParams] = useSearchParams()
  // null — формы нет; 'new' — новое приложение; иначе — правка этого.
  const [editing, setEditing] = useState<App | 'new' | null>(null)
  const [note, setNote] = useState('')
  /** Приложение, которое убрать не вышло, — и почему. */
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null)
  const { busy, once } = useOnce()
  /** Набрано ли в открытой форме приложения: соседняя её закроет (Р-57). */
  const typed = useRef(false)
  /** То же — в форме связки: с набранным «Связки» не уходят и вслед за последним приложением (Р-60). */
  const bundleTyped = useRef(false)
  /** Чья форма открыта. Убрали в другом окне — блок остаётся, пока форма не закроется (Р-60). */
  const opened = editing === 'new' ? null : editing
  const shown = apps && withOpened(apps, opened)

  async function drop(app: App) {
    if (!window.confirm(`Убрать «${app.name}» из семьи? Увиденные срезы останутся в архиве.`)) return
    setFailed(null)
    try {
      await once(async () => {
        await db.remove('apps', app.id)
        setNote(`«${app.name}» убрано`)
      })
    } catch (failure) {
      setFailed({ id: app.id, text: notSaved(failure) })
    }
  }

  return (
    <>
      <Head title={FAMILY_TAB.name} />

      {token === null && apps && apps.length > 0 && <NoToken />}

      {shown?.map((app) => {
        // Правка — на месте, в блоке приложения: форма внизу списка уехала бы с экрана.
        const open = opened?.id === app.id
        return (
          <Fold
            key={app.id}
            id={`family:app:${app.id}`}
            title={app.name}
            summary={foldSummary(states.get(app.id), day)}
            reveal={open}
          >
            {open ? (
              <AppForm app={app} gone={!apps?.includes(app)} order={app.order} typed={typed} onDone={done} />
            ) : (
              <div className="family__app">
                <AppLine state={states.get(app.id)} day={day} />
                <div className="muted">{app.dataRepo}</div>
                <RepoLine app={app} dbName={states.get(app.id)?.dbName} repos={repos} onWrite={writeRepo} />

                <a href={app.site} target="_blank" rel="noopener">
                  {app.site}
                </a>
                <div className="row row--wrap">
                  <button type="button" className="btn" onClick={() => start(app)}>
                    Поправить
                  </button>
                  <button type="button" className="btn btn--danger" disabled={busy} onClick={() => void drop(app)}>
                    Убрать
                  </button>
                </div>
                {failed?.id === app.id && <div className="error">{failed.text}</div>}
              </div>
            )}
          </Fold>
        )
      })}

      <section className="block">
        {apps && apps.length === 0 && editing === null && (
          <p className="muted">
            Приложений пока нет. Добавь те, чьи итоги хочешь видеть во вкладке «{LINE_TAB.name}»: имя,
            репозиторий данных, из которого читать срез, и адрес сайта.
          </p>
        )}

        {editing === 'new' ? (
          <AppForm key="new" app={null} gone={false} order={nextOrder(apps ?? [])} typed={typed} onDone={done} />
        ) : (
          apps && (
            <div className="row">
              <button type="button" className="btn btn--primary" onClick={() => start('new')}>
                Добавить приложение
              </button>
            </div>
          )
        )}

        {note && <p className="muted">{note}</p>}
      </section>

      {apps && (apps.length > 0 || bundleTyped.current) && bundles && (
        <BundlesSection
          bundles={bundles}
          typed={bundleTyped}
          target={params.get('bundle')}
          onTargetDone={() => setParams({}, { replace: true })}
          apps={apps}
          states={states}
          archive={archive}
        />
      )}

      {apps && apps.length > 0 && <Install apps={apps} />}
    </>
  )

  function start(target: App | 'new') {
    replaceForm(typed, () => {
      setEditing(target)
      setNote('')
      setFailed(null)
    })
  }

  function done(text: string) {
    setEditing(null)
    setNote(text)
  }
}

/**
 * Состояние среза приложения — теми же словами, что на «Линии» (Р-13):
 * прочитан — свежесть; нет — строка состояния чтения.
 */
function AppLine({ state, day }: { state: AppState | undefined; day: DateStr }) {
  if (!state) return null
  const line = stateLine(state, day)
  return (
    <>
      {state.seen && <div className="muted">{freshness(state.seen.summary, day)}</div>}
      {line && <div className={isCalm(state) ? 'muted' : 'error'}>{line}</div>}
    </>
  )
}

/**
 * Имя приложения в общей базе устройства против имени в списке (Р-34):
 * по нему соседняя синхронизация знает свой репозиторий. Пустое место
 * заполняет проход чтения; занятое другим — только эта кнопка (Я-37).
 */
function RepoLine({
  app,
  dbName,
  repos,
  onWrite,
}: {
  app: App
  dbName: string | null | undefined
  repos: Readonly<Record<string, string>> | undefined
  onWrite: (dbName: string, repo: string) => Promise<void>
}) {
  const title = useTitle()
  const [error, setError] = useState('')
  if (repos === undefined) return null
  const status = repoStatus(dbName, app.dataRepo, repos, config.dbName)
  const text = repoStatusText(status, title)
  if (text === '') return null

  async function write(name: string) {
    setError('')
    try {
      await onWrite(name, app.dataRepo)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'не записалось')
    }
  }

  return (
    <>
      <div className="muted">{text}</div>
      {status.kind === 'other' && dbName && (
        <div className="row row--wrap">
          <button type="button" className="btn" onClick={() => void write(dbName)}>
            Записать имя из списка
          </button>
        </div>
      )}
      {error && <div className="error">{error}</div>}
    </>
  )
}

/**
 * «Как установить» (Р-07, Р-13). Поставить соседа отсюда браузер не даёт:
 * каждое приложение ставится со своего сайта, своей кнопкой. Поэтому —
 * объяснение и ссылка на сайт каждого: какое ставить, человек выбирает сам.
 */
function Install({ apps }: { apps: readonly App[] }) {
  return (
    <Fold id="family:install" title="Как установить" summary="каждое — со своего сайта" folded>
      <p className="muted">
        Отсюда приложение не поставить — браузер разрешает установку только с сайта самого приложения. Открой
        нужное и нажми в нём «Установить» или в меню браузера — «Установить приложение» или «Добавить на главный
        экран». Что уже стоит, отсюда не видно.
      </p>
      <ul className="plain install">
        {apps.map((app) => (
          <li key={app.id} className="install__app">
            <span>{app.name}</span>
            <a href={app.site} target="_blank" rel="noopener">
              открыть сайт
            </a>
          </li>
        ))}
      </ul>
    </Fold>
  )
}

/** Как поля формы назвать в ответе на «Сохранить» (Я-68 ядра). */
const APP_FIELDS: FieldNames<App> = { name: 'имя', dataRepo: 'репозиторий данных', site: 'сайт', order: 'порядок' }

/**
 * Правка пишет поверх свежей записи только изменённое (Р-60): `opened` — запись
 * на минуту открытия, а не живой `app`. `gone` — её убрали, пока форма открыта:
 * не набрано ничего — форма закрывается, набрано — спросит на «Сохранить».
 */
function AppForm({
  app,
  gone,
  order,
  typed,
  onDone,
}: {
  app: App | null
  gone: boolean
  order: number
  typed: RefObject<boolean>
  onDone: (note: string) => void
}) {
  const [opened, setOpened] = useState(app)
  const [input, setInput] = useState<AppInput>(
    app
      ? { name: app.name, dataRepo: app.dataRepo, site: app.site, order: String(app.order) }
      : { name: '', dataRepo: '', site: '', order: String(order) },
  )
  const [problems, setProblems] = useState<string[]>([])
  const [result, setResult] = useState<Edited<App> | null>(null)
  const { busy, once } = useOnce()
  const [start, setStart] = useState(input)
  const dirty = differs(start, input)
  useUnsavedForm(dirty, typed)

  // Только в миг, когда запись убрали: стёртое позже само форму не закроет.
  useEffect(() => {
    if (gone && !dirty && result?.kind !== 'gone') onDone('')
  }, [gone])

  function field(key: keyof AppInput) {
    return {
      name: key,
      value: input[key],
      onChange: (event: { target: { value: string } }) => {
        setInput({ ...input, [key]: event.target.value })
        setProblems([])
      },
    }
  }

  async function save(revive = false) {
    setResult(null)
    const checked = checkApp(input)
    if (!checked.ok) {
      setProblems(checked.problems)
      return
    }
    setProblems([])
    try {
      await once(async () => {
        if (!opened) {
          await db.put('apps', { id: ulid(), updatedAt: nowIso(), ...checked.fields })
          onDone(`«${checked.fields.name}» добавлено`)
          return
        }
        const clean = checkApp(start)
        const saved = await db.putEdited('apps', opened, { ...opened, ...checked.fields }, {
          untouched: clean.ok ? { ...opened, ...clean.fields } : undefined,
          revive,
        })
        if (saved.kind === 'saved') {
          onDone(`«${saved.record.name}» поправлено`)
          return
        }
        if (saved.kind === 'over') {
          setOpened(saved.opened)
          setStart(input)
        }
        setResult(saved)
      })
    } catch (failure) {
      setProblems([notSaved(failure)])
    }
  }

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <label className="field">
        <span>Имя — как подписывать на экранах</span>
        <input {...field('name')} autoComplete="off" />
      </label>
      <label className="field">
        <span>Репозиторий данных — «владелец/имя» или ссылка на него</span>
        <input {...field('dataRepo')} autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </label>
      <label className="field">
        <span>Сайт приложения — адрес любого его экрана</span>
        <input {...field('site')} inputMode="url"autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </label>
      <label className="field">
        <span>Порядок — меньше стоит выше</span>
        <input {...field('order')} inputMode="decimal" autoComplete="off" />
      </label>
      {problems.length > 0 && (
        <ul className="error">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <EditedNote
        result={result}
        names={APP_FIELDS}
        onRevive={() => void save(true)}
        onClose={() => (result?.kind === 'over' && dirty ? setResult(null) : onDone(''))}
      />
      <div className="form__actions">
        <button type="button" className="btn" onClick={() => onDone('')}>
          Отмена
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          Сохранить
        </button>
      </div>
    </form>
  )
}
