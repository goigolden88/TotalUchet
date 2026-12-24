import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useToday } from '../shared/ui/useToday.ts'
import { useReading } from '../ui/reading.tsx'
import { useHistory } from '../ui/useHistory.ts'
import { usePlace } from '../ui/usePlace.ts'
import { useSeen } from '../ui/useSeen.ts'
import { GRAINS, grainFrom, pastHref, pastView, type PastRow } from '../view/past.ts'
import type { FromPast } from './Period.tsx'
import { FAMILY_TAB, LINE_TAB } from './tabs.ts'

/**
 * «Как было» (Р-51): строка приложения по неделям или месяцам — числами,
 * которые тогда отдало само приложение. Ряд — из архива устройства; чего
 * в нём нет, дочитывается из истории и ложится туда же (Р-52). Без токена —
 * только архив. Приложение, зерно и ключ — в адресе.
 */
export function Past() {
  const day = useToday()
  const { apps, token } = useReading()
  const [params, setParams] = useSearchParams()
  const id = params.get('app') ?? ''
  const key = params.get('key') ?? ''
  const grain = grainFrom(params.get('grain'))
  const app = apps?.find((each) => each.id === id)
  const seen = useSeen(id)
  const history = useHistory(app, token, day)
  const view = useMemo(() => (seen ? pastView(seen, key, grain, day) : null), [seen, key, grain, day])

  // На «Экране периода» строку нажимают где угодно, а ряд читают с начала; «Назад»
  // с «Экрана периода» — к той же неделе (Р-54).
  usePlace(apps !== null && seen !== null)

  if (!apps || !seen) return null

  if (!app || !view) {
    return (
      <div className="past">
        <header className="screen-head">
          <h1>Как было</h1>
        </header>
        <p className="stub">
          Строка не нашлась: ссылка старая, приложение убрано во вкладке «{FAMILY_TAB.name}» или его срезов на этом
          устройстве ещё нет. Вернись на вкладку <Link to={LINE_TAB.to}>«{LINE_TAB.name}»</Link>, открой там неделю или
          месяц и нажми на строку приложения.
        </p>
      </div>
    )
  }

  return (
    <div className="past">
      <header className="screen-head">
        <h1>{view.label}</h1>
        <p className="muted">{app.name} — как было</p>
      </header>

      <div className="switch" role="group" aria-label="Отрезки">
        {GRAINS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === grain ? 'switch__btn switch__btn--on' : 'switch__btn'}
            aria-pressed={item.id === grain}
            onClick={() => setParams({ app: id, grain: item.id, key }, { replace: true })}
          >
            {item.label}
          </button>
        ))}
      </div>
      {history.reading && (
        <p className="muted" role="status">
          Дочитываю прежние недели…
        </p>
      )}
      {history.failed && (
        <p className={history.failed.failure === 'offline' ? 'past__failed muted' : 'past__failed error'}>
          Прежние недели не дочитаны: {history.failed.text}
        </p>
      )}
      <p className="muted">Числа — как их посчитало приложение тогда. Правки задним числом сюда не попадают.</p>

      <ul className="plain metrics">
        {view.rows.map((row) => (
          <PastItem key={row.from} row={row} past={pastHref(id, grain, key)} />
        ))}
      </ul>
    </div>
  )
}

/**
 * Отрезок ряда — тем же видом, что строка в блоке приложения; вместо подписи — даты.
 * Строка целиком — ссылка на «Экран периода» (Р-54); дыра из нескольких
 * отрезков — нет. `past` — адрес этого ряда.
 */
function PastItem({ row, past }: { row: PastRow; past: string }) {
  const inside = (
    <>
      <div className="metric__row">
        <span>{row.dates}</span>
        <span className={row.value.muted ? 'metric__value muted' : 'metric__value'}>{row.value.text}</span>
      </div>
      {row.note && <div className="metric__past">{row.note}</div>}
      {row.bar !== null && (
        <div className="bar" aria-hidden="true">
          <div className="bar__fill" style={{ width: `${row.bar * 100}%` }} />
        </div>
      )}
      {row.basis && <div className="basis">{row.basis}</div>}
    </>
  )
  if (row.href === null) return <li className="metric">{inside}</li>
  const from: FromPast = { past }
  return (
    <li className="metric metric--open">
      <Link className="metric__link" to={row.href} state={from}>
        {inside}
      </Link>
    </li>
  )
}
