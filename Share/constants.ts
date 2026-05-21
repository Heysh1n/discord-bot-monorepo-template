import path from "path";

export const PROJECT_ROOT = process.cwd();
export let SYS_TAG = "SYSTEM";

// ─── Определяем базовую директорию ───────────────────────
// Dev:  process.argv[1] = ".../Publicator/src/index.ts"  → base = PROJECT_ROOT
// Prod: process.argv[1] = ".../dist/Publicator/src/index.js" → base = PROJECT_ROOT/dist
function detectBaseDir(): string {
  const mainScript = path.resolve(process.argv[1] || "");
  const distDir = path.join(PROJECT_ROOT, "dist");

  // Если запущенный скрипт лежит внутри dist/ — работаем из dist/
  if (mainScript.startsWith(distDir + path.sep)) {
    return distDir;
  }
  return PROJECT_ROOT;
}

/** Базовая директория, от которой строятся пути бота */
export const BASE_DIR = detectBaseDir();

export function getToken(envKey: string): string {
  if (typeof envKey !== "string" || !envKey.trim()) {
    throw new Error(`❌ Передан пустой/undefined ключ для токена!`);
  }

  const token = process.env[envKey];
  if (!token) throw new Error(`Токен ${envKey} отсутствует в .env`);
  return token;
}

/**
 * Общие пути — только для Share модулей.
 * НЕ для данных ботов!
 */
export const SharedPaths = {
  root: PROJECT_ROOT,
  share: path.join(BASE_DIR, "Share"),
} as const;

/**
 * Пути конкретного бота.
 *
 * Dev:  BASE_DIR = PROJECT_ROOT        → Publicator/data/...
 * Prod: BASE_DIR = PROJECT_ROOT/dist   → dist/Publicator/data/...
 *
 * Структура:
 *   BotName/
 *   ├── data/
 *   │   ├── configs/
 *   │   ├── logs/
 *   │   │   ├── archive/
 *   │   │   └── crashes/
 *   │   ├── cache/
 *   │   ├── database/
 *   │   └── activity/
 *   └── src/
 */
export class BotPaths {
  readonly root: string;
  readonly data: string;
  readonly configs: string;
  readonly logs: string;
  readonly archive: string;
  readonly crashes: string;
  readonly cache: string;
  readonly localDB: string;
  readonly activity: string;
  readonly src: string;

  constructor(botDirName: string) {
    // ✅ Ключевое изменение: BASE_DIR вместо PROJECT_ROOT
    this.root = path.join(BASE_DIR, botDirName);
    this.data = path.join(this.root, "data");
    this.configs = path.join(this.data, "configs");
    this.logs = path.join(this.data, "logs");
    this.archive = path.join(this.data, "logs", "archive");
    this.crashes = path.join(this.data, "logs", "crashes");
    this.cache = path.join(this.data, "cache");
    this.localDB = path.join(this.data, "database");
    this.activity = path.join(this.data, "activity");
    this.src = path.join(this.root, "src");
  }
}

// ─── Singleton текущего бота ──────────────────────────────

let _currentPaths: BotPaths | null = null;

export function initBotPaths(botDirName: string): BotPaths {
  SYS_TAG = botDirName.toUpperCase();
  _currentPaths = new BotPaths(botDirName);
  return _currentPaths;
}

export function getBotPaths(): BotPaths {
  if (!_currentPaths) {
    throw new Error(
      "[Paths] Не инициализировано! Вызови initBotPaths() в index.ts бота."
    );
  }
  return _currentPaths;
}

export const defaultColours = {
  defaultEmbed: 0xffffff,
  errorEmbed: 0xff6b6b,
  successEmbed: 0x57f287,
  warnEmbed: 0xffaa00,
  infoEmbed: 0x5865f2,
};

export const emojis = {
  success: "✅",
  error: "❌",
  warning: "⚠️",
  info: "ℹ️",
};

export const timeUnits = {
  second: 1000,
  minute: 60 * 1000,
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
};
export const timeUnitNames = {
  second: "second",
  minute: "minute",
  hour: "hour",
  day: "day",
};
export const timeUnitNamesPlural = {
  second: "Seconds",
  minute: "Minutes",
  hour: "Hours",
  day: "Days",
};
export const timeUnitNamesPluralMany = {
  second: "seconds",
  minute: "minutes",
  hour: "hours",
  day: "days",
};
