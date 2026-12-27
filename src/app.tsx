import { HashRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import { config } from './app/config.ts'
import { db, sync } from './app/core.ts'
import { today } from './shared/core/dates.ts'
import type { Sync } from './shared/core/sync.ts'
import { CoreProvider } from './shared/ui/core.tsx'
import { Layout } from './shared/ui/Layout.tsx'
import { ANSWERS_PATH, ASK_PATH } from './ask/span.ts'
import { Answers } from './screens/Answers.tsx'
import { Ask } from './screens/Ask.tsx'
import { Family } from './screens/Family.tsx'
import { Help } from './screens/Help.tsx'
import { Line } from './screens/Line.tsx'
import { Past } from './screens/Past.tsx'
import { Period } from './screens/Period.tsx'
import { Settings } from './screens/Settings.tsx'
import { TABS } from './screens/tabs.ts'
import { ReadingProvider } from './ui/reading.tsx'
import { reloadToken } from './ui/useToken.ts'
import { PAST_PATH } from './view/past.ts'
import { oldBookmark, PERIOD_PATH } from './view/periods.ts'

/**
 * Синхронизация для «Настроек»: токен «семья», вписанный или забытый здесь,
 * чтение срезов видит сразу — без возврата на вкладку (Р-33).
 */
const shared: Sync = {
  ...sync,
  async saveConfig(patch) {
    await sync.saveConfig(patch)
    if (patch.token !== undefined) await reloadToken()
  },
  async forgetToken() {
    await sync.forgetToken()
    await reloadToken()
  },
}

/** Главный — «Линия»; старая закладка на отрезок, `/?period=…`, — на «Экран периода» (Р-55). */
function Home() {
  const [params] = useSearchParams()
  const period = oldBookmark(params.get('period'), today())
  return period === null ? <Line /> : <Navigate to={period} replace />
}

/**
 * Роутинг через хеш: на GitHub Pages обычные пути дают 404 при обновлении
 * страницы — сервер ищет файл, которого нет. Всё после # до сервера не доходит.
 *
 * Общий интерфейс ядра — нижняя панель, «Что нового», отчёт об ошибке —
 * берёт базу и синхронизацию из `CoreProvider` (Р-33).
 * Чтение срезов — одно на «Линию» и «Семью»: `ReadingProvider` (Р-13).
 */
export function App() {
  return (
    <CoreProvider value={{ config, db, sync: shared }}>
      <ReadingProvider>
        <HashRouter>
          <Routes>
            <Route path="/" element={<Layout tabs={TABS} />}>
              <Route index element={<Home />} />
              <Route path="family" element={<Family />} />
              <Route path="settings" element={<Settings />} />
              <Route path="help" element={<Help />} />
              <Route path={ASK_PATH} element={<Ask />} />
              <Route path={ANSWERS_PATH} element={<Answers />} />
              <Route path={PAST_PATH} element={<Past />} />
              <Route path={PERIOD_PATH} element={<Period />} />
              {/* Незнакомый адрес — на главный, а не в пустоту. */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </HashRouter>
      </ReadingProvider>
    </CoreProvider>
  )
}
