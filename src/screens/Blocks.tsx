import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import type { App, Bundle } from '../app/model.ts'
import { brief, isCalm, stateLine, type AppState } from '../reading/refresh.ts'
import type { DateStr } from '../shared/core/dates.ts'
import type { Grain, NameList } from '../shared/core/summary.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { foldSummary } from '../ui/reading.tsx'
import { splitRows, type Block, type BlockRow } from '../view/block.ts'
import { bundleBrief, bundleView, type ArchiveLabels } from '../view/bundles.ts'
import { ASLEEP_TITLE, EMPTY_TITLE, NO_SLICE_TITLE, placedName, type Placed } from '../view/division.ts'
import { HOLE, pastHref } from '../view/past.ts'
import type { ScreenPeriod } from '../view/periods.ts'
import type { Picture } from '../view/picture.ts'
import { FAMILY_TAB } from './tabs.ts'

/** Приложений нет — та же заглушка на «Линии» и на «Экране периода». */
export function NoApps() {
  return (
    <section className="block">
      <p className="stub">
        Приложений пока нет. Добавь их во вкладке <Link to={FAMILY_TAB.to}>«{FAMILY_TAB.name}»</Link> — здесь
        появятся их неделя и месяц, как их посчитали сами приложения, и кто из них зовёт.
      </p>
    </section>
  )
}

/**
 * Всё, что показано за отрезок: связки (Р-19), живые приложения — блоками,
 * не прочитанные, пустые и спящие — свёрнутыми группами (Р-45). Низ «Экрана
 * периода» (Р-54): что показать, решает `Picture`. Свёрнутость — по приложению
 * и связке, а не по отрезку; ключи `summary:` — прежней «Сводки»: по ним
 * устройство помнит, что свёрнуто.
 */
export function PeriodBlocks({
  picture,
  screen,
  apps,
  bundles,
  labels,
}: {
  picture: Picture
  screen: ScreenPeriod
  apps: readonly App[]
  bundles: readonly Bundle[] | null
  labels: ArchiveLabels
}) {
  const { states, division, nothingLive, noSlice } = picture
  return (
    <>
      {bundles?.map((bundle) => (
        <BundleBlock key={bundle.id} bundle={bundle} screen={screen} apps={apps} states={states} archive={labels} />
      ))}

      {nothingLive && <p className="muted period">{nothingLive}</p>}
      {division.live.map(({ app, block, beside }) => (
        <AppBlock key={app.id} app={app} state={states.get(app.id)} block={block} grain={screen.grain} today={screen.today} beside={beside} />
      ))}
      {division.unseen.map((app) => (
        <AppBlock key={app.id} app={app} state={states.get(app.id)} block={null} grain={screen.grain} today={screen.today} />
      ))}
      <QuietGroup id="summary:empty" title={EMPTY_TITLE} placed={division.empty} states={states} grain={screen.grain} today={screen.today} />
      <QuietGroup id="summary:asleep" title={ASLEEP_TITLE} placed={division.asleep} states={states} grain={screen.grain} today={screen.today} />
      {noSlice.length > 0 && (
        <Fold id="summary:noslice" title={NO_SLICE_TITLE} summary={noSlice.map((app) => app.name).join(', ')} folded>
          <ul className="plain">
            {noSlice.map((app) => (
              <li key={app.id}>
                {app.name} <span className="muted">— {HOLE[screen.grain].one}</span>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </>
  )
}

/** Адрес связки в «Семье»: там её форма открыта (Р-21). */
function bundleLink(bundle: Bundle): string {
  return `${FAMILY_TAB.to}?bundle=${encodeURIComponent(bundle.id)}`
}

/**
 * Связка на отрезке (Р-19): по приложениям со своей свежестью, строки —
 * в порядке хозяина, с основанием. Только раскладка — между строками ничего
 * не считается (Я-15).
 */
function BundleBlock({
  bundle,
  screen,
  apps,
  states,
  archive,
}: {
  bundle: Bundle
  screen: ScreenPeriod
  apps: readonly App[]
  states: ReadonlyMap<string, AppState>
  archive: ArchiveLabels
}) {
  const views = bundleView(bundle, apps, states, screen, archive)
  return (
    <Fold id={`summary:bundle:${bundle.id}`} title={bundle.name} summary={bundleBrief(bundle, apps)}>
      {views.length === 0 && <p className="muted">В связке нет строк приложений из «{FAMILY_TAB.name}».</p>}
      {views.map((view) => (
        <div key={view.app.id} className="bundle__app">
          <h3 className="unit__name">{view.app.name}</h3>
          {view.fresh && <p className="muted">{view.fresh}</p>}
          {view.going && <p className="muted">{view.going}</p>}
          {view.notes.map((note) => (
            <p key={note.text} className={note.calm ? 'muted' : 'error'}>
              {note.text}
            </p>
          ))}
          {view.rows.length > 0 && (
            <ul className="plain metrics">
              {view.rows.map((row) =>
                row.kind === 'value' ? (
                  <li key={row.key} className="metric">
                    <div className="metric__row">
                      <span>{row.label}</span>
                      <span className={row.value.muted ? 'metric__value muted' : 'metric__value'}>{row.value.text}</span>
                    </div>
                    <div className="basis">{row.basis}</div>
                  </li>
                ) : (
                  <li key={row.key} className="metric muted">
                    {row.text}
                    {row.fix && (
                      <>
                        {' — '}
                        <Link to={bundleLink(bundle)}>поправь связку</Link>
                      </>
                    )}
                  </li>
                ),
              )}
            </ul>
          )}
        </div>
      ))}
      <div className="row">
        <Link to={bundleLink(bundle)}>поправить</Link>
      </div>
    </Fold>
  )
}

/**
 * Пустые или спящие приложения (Р-45) — одним свёрнутым блоком: у заголовка
 * имена, внутри — прежние блоки целиком. Чей срез не прочитался, видно
 * и у свёрнутого: причина — в блоке приложения.
 */
function QuietGroup({
  id,
  title,
  placed,
  states,
  grain,
  today,
}: {
  id: string
  title: string
  placed: readonly Placed[]
  states: ReadonlyMap<string, AppState>
  grain: Grain
  today: DateStr
}) {
  if (placed.length === 0) return null
  const names = placed.map((each, index) => {
    const said = brief(states.get(each.app.id), today)
    return (
      <Fragment key={each.app.id}>
        {index > 0 && ', '}
        {placedName(each)}
        {said?.error && <span className="error"> ({said.text})</span>}
      </Fragment>
    )
  })
  return (
    <Fold id={id} title={title} summary={names} folded>
      {placed.map(({ app, block }) => (
        <AppBlock key={app.id} app={app} state={states.get(app.id)} block={block} grain={grain} today={today} grouped />
      ))}
    </Fold>
  )
}

/**
 * Блок приложения: свежесть, состояние чтения, отрезок, строки и списки хозяина.
 * Среза ещё не видели — `block` пуст. `beside` — дни болезни от другого
 * приложения, над строками (Р-47). `grouped` — внутри группы пустых или
 * спящих: подгруппой, и строки там все на своих местах.
 */
function AppBlock({
  app,
  state,
  block,
  grain,
  today,
  beside = '',
  grouped = false,
}: {
  app: App
  state: AppState | undefined
  block: Block | null
  grain: Grain
  today: DateStr
  beside?: string
  grouped?: boolean
}) {
  const line = state ? stateLine(state, today) : ''
  const body = block?.body
  const { shown, rest } =
    body?.kind !== 'rows' ? { shown: [], rest: null } : grouped ? { shown: body.rows, rest: null } : splitRows(body.rows)
  return (
    <Fold id={`summary:app:${app.id}`} title={app.name} summary={foldSummary(state, today)} sub={grouped}>
      {block && <p className="muted">{block.freshness}</p>}
      {line && <p className={state && isCalm(state) ? 'muted' : 'error'}>{line}</p>}
      {!state && <p className="muted">…</p>}

      {body?.kind === 'missing' && <p className="muted">{body.text}</p>}
      {body && body.kind !== 'missing' && (
        <>
          {body.going && <p className="muted">{body.going}</p>}
          {beside && <p className="muted">{beside}</p>}
          {body.kind === 'unknown' ? (
            <p className="muted">{body.text}</p>
          ) : (
            <Rows rows={shown} app={app.id} grain={grain} />
          )}
          {rest && (
            <Fold id={`summary:app:${app.id}:rest`} title={rest.title} folded sub>
              <Rows rows={rest.rows} app={app.id} grain={grain} />
            </Fold>
          )}
        </>
      )}
      {block && block.lists.length > 0 && <NameLists lists={block.lists} />}
    </Fold>
  )
}

/**
 * Строки хозяина: подпись и значение, под значением — прошлый отрезок (Р-45),
 * полоса, основание. Строка целиком — ссылка на её же ряд, «Как было» (Р-51).
 */
function Rows({ rows, app, grain }: { rows: readonly BlockRow[]; app: string; grain: Grain }) {
  return (
    <ul className="plain metrics">
      {rows.map((row) => (
        <li key={row.key} className="metric metric--open">
          <Link className="metric__link" to={pastHref(app, grain, row.key)}>
            <div className="metric__row">
              <span>{row.label}</span>
              <span className={row.value.muted ? 'metric__value muted' : 'metric__value'}>{row.value.text}</span>
            </div>
            {row.past && <div className="metric__past">{row.past}</div>}
            {row.bar !== null && (
              <div className="bar" aria-hidden="true">
                <div className="bar__fill" style={{ width: `${row.bar * 100}%` }} />
              </div>
            )}
            <div className="basis">{row.basis}</div>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/**
 * Списки названий после строк (Р-31): подпись, названия столбиком в порядке
 * хозяина, основание мелко. Пустой список — подпись и основание.
 */
function NameLists({ lists }: { lists: readonly NameList[] }) {
  return (
    <ul className="plain metrics">
      {lists.map((list) => (
        <li key={list.key} className="metric">
          <div>{list.label}</div>
          {list.names.length > 0 && (
            <ul className="plain names">
              {list.names.map((name, index) => (
                <li key={index}>{name}</li>
              ))}
            </ul>
          )}
          <div className="basis">{list.basis}</div>
        </li>
      ))}
    </ul>
  )
}
