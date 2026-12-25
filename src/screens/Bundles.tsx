import { useRef, useState, type RefObject } from 'react'
import { nextOrder } from '../app/apps.ts'
import { checkBundle, rowId, takenRows } from '../app/bundles.ts'
import { db } from '../app/core.ts'
import type { App, Bundle } from '../app/model.ts'
import type { AppState } from '../reading/refresh.ts'
import { nowIso } from '../shared/core/dates.ts'
import { ulid } from '../shared/core/id.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { notSaved, useOnce } from '../shared/ui/once.ts'
import { replaceForm, useUnsavedForm } from '../ui/useUnsavedForm.ts'
import { bundleBrief, formOptions, type ArchiveLabels, type OwnRow, type RowOption } from '../view/bundles.ts'
import { FAMILY_TAB, LINE_TAB } from './tabs.ts'

type Shared = {
  apps: readonly App[]
  states: ReadonlyMap<string, AppState>
  archive: ArchiveLabels
}

/**
 * «Семья» → «Связки» (Р-21): связки — записи человека, правятся здесь.
 * `target` — связка, к которой пришли ссылкой с «Экрана периода»: её форма открыта.
 */
export function BundlesSection({
  bundles,
  target,
  onTargetDone,
  apps,
  states,
  archive,
}: Shared & { bundles: readonly Bundle[]; target: string | null; onTargetDone: () => void }) {
  // null — формы нет; 'new' — новая связка; иначе — id правки.
  const [editing, setEditing] = useState<string | null>(null)
  const [note, setNote] = useState('')
  /** Связка, которую убрать не вышло, — и почему. */
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null)
  const { busy, once } = useOnce()
  const current = editing ?? (target && bundles.some((bundle) => bundle.id === target) ? target : null)

  async function drop(bundle: Bundle) {
    if (!window.confirm(`Убрать связку «${bundle.name}»? Строки останутся у своих приложений.`)) return
    setFailed(null)
    try {
      await once(async () => {
        await db.remove('bundles', bundle.id)
        setNote(`Связка «${bundle.name}» убрана`)
      })
    } catch (failure) {
      setFailed({ id: bundle.id, text: notSaved(failure) })
    }
  }

  /** Набрано ли в открытой форме связки: соседняя её закроет (Р-57). */
  const typed = useRef(false)

  function start(target: string) {
    replaceForm(typed, () => {
      setEditing(target)
      setNote('')
      setFailed(null)
    })
  }

  function done(text: string) {
    setEditing(null)
    setNote(text)
    onTargetDone()
  }

  const summary = bundles.length === 0 ? 'нет' : bundles.map((bundle) => bundle.name).join(', ')
  return (
    <Fold id="family:bundles" title="Связки" summary={summary} reveal={current !== null}>
      <p className="muted">
        Связка ставит рядом строки разных приложений про одно и то же. Видна она на экране недели или месяца: нажми на
        них во вкладке «{LINE_TAB.name}». Ничего не складывает и не сравнивает: каждая строка — как её посчитало своё
        приложение, со своим основанием и датой.
      </p>

      {bundles.map((bundle) => {
        const open = current === bundle.id
        return (
          <Fold
            key={bundle.id}
            id={`family:bundle:${bundle.id}`}
            title={bundle.name}
            summary={bundleBrief(bundle, apps)}
            reveal={open}
            sub
          >
            {open ? (
              <BundleForm bundle={bundle} bundles={bundles} apps={apps} states={states} archive={archive} typed={typed} onDone={done} />
            ) : (
              <div className="family__app">
                <BundleRows bundle={bundle} apps={apps} states={states} archive={archive} />
                <div className="row row--wrap">
                  <button type="button" className="btn" onClick={() => start(bundle.id)}>
                    Поправить
                  </button>
                  <button type="button" className="btn btn--danger" disabled={busy} onClick={() => void drop(bundle)}>
                    Убрать
                  </button>
                </div>
                {failed?.id === bundle.id && <div className="error">{failed.text}</div>}
              </div>
            )}
          </Fold>
        )
      })}

      {current === 'new' ? (
        <BundleForm key="new" bundle={null} bundles={bundles} apps={apps} states={states} archive={archive} typed={typed} onDone={done} />
      ) : (
        <div className="row">
          <button type="button" className="btn btn--primary" onClick={() => start('new')}>
            Новая связка
          </button>
        </div>
      )}
      {note && <p className="muted">{note}</p>}
    </Fold>
  )
}

/** Строки связки словами: приложение и подпись; пропавшие и убранные — с пометкой (Р-20). */
function BundleRows({ bundle, apps, states, archive }: Shared & { bundle: Bundle }) {
  const form = formOptions(bundle.rows, apps, states, archive, new Map())
  const own = new Set(bundle.rows.map(rowId))
  const lines = form.apps.flatMap((group) =>
    group.options
      .filter((option) => own.has(rowId(option.row)))
      .map((option) => ({ id: rowId(option.row), text: `${group.app.name} — ${option.label}`, mark: option.missing ? MISSING : '' })),
  )
  for (const option of form.removed) lines.push({ id: rowId(option.row), text: option.label, mark: REMOVED })
  return (
    <ul className="plain">
      {lines.map((line) => (
        <li key={line.id}>
          {line.text}
          {line.mark && <span className="muted"> · {line.mark}</span>}
        </li>
      ))}
    </ul>
  )
}

const MISSING = 'нет в последнем срезе'
const REMOVED = 'приложение убрано'

function BundleForm({
  bundle,
  bundles,
  apps,
  states,
  archive,
  typed,
  onDone,
}: Shared & {
  bundle: Bundle | null
  bundles: readonly Bundle[]
  typed: RefObject<boolean>
  onDone: (note: string) => void
}) {
  const [name, setName] = useState(bundle?.name ?? '')
  const [order, setOrder] = useState(String(bundle?.order ?? nextOrder(bundles)))
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set((bundle?.rows ?? []).map(rowId)))
  // Всё, что было отмечено, пока форма открыта: новый срез или убранное приложение строку не уносят (Р-59).
  const [kept, setKept] = useState<readonly OwnRow[]>(bundle?.rows ?? [])
  const [problems, setProblems] = useState<string[]>([])
  const { busy, once } = useOnce()

  // Строки — списком по порядку: флажок сняли и вернули — это не правка (Р-57).
  const draft = { name, order, rows: [...chosen].sort() }
  const [begin] = useState(draft)
  useUnsavedForm(differs(begin, draft), typed)

  const taken = takenRows(bundles, bundle?.id ?? null)
  const form = formOptions([...(bundle?.rows ?? []), ...kept], apps, states, archive, taken)
  const all: RowOption[] = [...form.apps.flatMap((group) => group.options), ...form.removed]

  function toggle({ row, label }: RowOption) {
    const next = new Set(chosen)
    const id = rowId(row)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setChosen(next)
    if (!kept.some((each) => rowId(each) === id)) setKept([...kept, { ...row, label }])
    setProblems([])
  }

  async function save() {
    const rows = all.filter((option) => chosen.has(rowId(option.row))).map((option) => option.row)
    const checked = checkBundle({ name, order, rows }, taken)
    if (!checked.ok) {
      setProblems(checked.problems)
      return
    }
    setProblems([])
    try {
      await once(async () => {
        await db.put('bundles', bundle ? { ...bundle, ...checked.fields } : { id: ulid(), updatedAt: nowIso(), ...checked.fields })
        onDone(bundle ? `Связка «${checked.fields.name}» поправлена` : `Связка «${checked.fields.name}» заведена`)
      })
    } catch (failure) {
      setProblems([notSaved(failure)])
    }
  }

  const box = (option: RowOption, mark: string) => (
    <label key={rowId(option.row)} className="check">
      <input
        type="checkbox"
        checked={chosen.has(rowId(option.row))}
        // Отмеченную, которую тем временем заняла другая связка, снять можно: иначе форму не сохранить.
        disabled={option.taken !== null && !chosen.has(rowId(option.row))}
        onChange={() => toggle(option)}
      />
      <span>
        {option.label}
        {option.taken !== null && <span className="muted"> · в связке «{option.taken}»</span>}
        {mark && <span className="muted"> · {mark}</span>}
      </span>
    </label>
  )

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <label className="field">
        <span>Имя связки</span>
        <input name="bundleName" value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
      </label>
      <label className="field">
        <span>Порядок — меньше стоит выше</span>
        <input name="bundleOrder" value={order} onChange={(event) => setOrder(event.target.value)} inputMode="decimal" autoComplete="off" />
      </label>

      {form.apps.map((group) => (
        <fieldset key={group.app.id} className="bundle__pick">
          <legend className="unit__name">{group.app.name}</legend>
          {group.note && <p className="muted">{group.note}</p>}
          {group.options.map((option) => box(option, option.missing ? MISSING : ''))}
        </fieldset>
      ))}
      {form.removed.length > 0 && (
        <fieldset className="bundle__pick">
          <legend className="unit__name">Убранные из «{FAMILY_TAB.name}»</legend>
          {form.removed.map((option) => box(option, REMOVED))}
        </fieldset>
      )}

      {problems.length > 0 && (
        <ul className="error">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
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
