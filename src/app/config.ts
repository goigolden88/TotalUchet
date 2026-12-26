/**
 * Конфиг «Тотального Учёта» для ядра (Р-02, Я-23).
 *
 * Источник истины — docs/02-Архитектура.md, «Конфиг» и «Раскладка на
 * будущее». `dbName`, `v1Stores`, `indexes` и `places` заморожены после
 * первого релиза (Я-08, Я-09): правка — только шагом миграции.
 */

import type { AppConfig } from '../shared/core/model.ts'
import { DEFAULT_TITLE } from '../ui/title.ts'
import { MIGRATIONS, SCHEMA_VERSION, STORES, V1_STORES, type StoreRecord } from './model.ts'

export const config: AppConfig<StoreRecord> = {
  name: DEFAULT_TITLE,
  // Вписан в договор семьи, «Устройство и origin» (Я-23).
  dbName: 'totaluchet',
  schemaVersion: SCHEMA_VERSION,
  migrations: MIGRATIONS,
  stores: STORES,
  v1Stores: V1_STORES,
  indexes: {
    apps: [],
    // Последний увиденный срез приложения — по его записям.
    seen: ['app'],
    bundles: [],
    answers: [],
  },
  // Места выбраны сразу, до синхронизации: она добавилась без миграции
  // (Р-02, Р-08, Р-33).
  places: {
    apps: { split: 'none', path: 'apps.json' },
    seen: { split: 'month', dir: 'seen', dateOf: (record) => record.computedOn },
    // Связки ссылаются на id приложений — едут вместе с ними (Р-18).
    bundles: { split: 'none', path: 'bundles.json' },
    // По месяцам: ответы длинные, и новый не переписывает прежние (Р-61).
    answers: { split: 'month', dir: 'answers', dateOf: (record) => record.day },
  },
  storeNotes: {
    apps: 'приложения семьи: имя, репозиторий данных, сайт, порядок',
    seen: 'увиденные срезы итогов приложений — по месяцам дня расчёта',
    bundles: 'связки: строки разных приложений рядом — имя, порядок, приложение и ключ строки',
    answers: 'ответы ИИ, которые вставил человек, — по месяцам дня файла: период, вопрос, текст',
  },
  // Импорта нет — заглушки (Я-23); createImporting не вызывается.
  importFormat: '',
  promptRules: [],
  about: {
    data: 'список приложений семьи, увиденные срезы их итогов, связки строк и сохранённые ответы ИИ',
    privacy: 'внутри итоги недель и месяцев и ближайшие планы из приложений семьи, а в ответах ИИ — здоровье и деньги',
    sources: '',
  },
  // Своего среза метаприложение не отдаёт.
}
