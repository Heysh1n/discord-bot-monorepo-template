import kleur from "kleur";
import moment from "moment-timezone";
import {
  getLogRuntimeConfig,
  writeToLog,
  type LogLevel,
} from "./logSave.function.js";

const LevelPriority: Record<LogLevel, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
  SILENT: 99,
};

function getTimestamp(): string {
  const { timezone, dateFormat } = getLogRuntimeConfig();
  return moment().tz(timezone).format(dateFormat);
}

function formatLogLine(
  tag: string,
  message: string,
  color: (text: string) => string,
  tagColor?: (text: string) => string,
): string {
  const ts = getTimestamp();
  const prefix = kleur.bgWhite().black(" BOT ");
  const separator = kleur.gray(" | ");
  const tagPart = tagColor ? tagColor(`[${tag}]`) : color(`[${tag}]`);
  return `${prefix}${separator}${kleur.yellow(ts)}${separator}${tagPart}${color(` - ${message}`)}`;
}

export function isCategoryEnabled(category: string): boolean {
  return getLogRuntimeConfig().categories[category] ?? true;
}

export function isLevelEnabled(level: LogLevel): boolean {
  const { minLevel } = getLogRuntimeConfig();
  return LevelPriority[level] >= LevelPriority[minLevel];
}

export function logInfo(tag: string, message: string, category?: string): void {
  if (!isLevelEnabled("INFO")) return;
  if (category && !isCategoryEnabled(category)) return;
  console.log(formatLogLine(tag, message, (text) => kleur.white(text), (text) => kleur.cyan(text)));
  writeToLog("INFO", tag, message);
}

export function logError(tag: string, message: string, category?: string): void {
  if (!isLevelEnabled("ERROR")) return;
  if (category && !isCategoryEnabled(category)) return;
  console.error(formatLogLine(tag, message, (text) => kleur.red(text)));
  writeToLog("ERROR", tag, message);
}

export function logWarn(tag: string, message: string, category?: string): void {
  if (!isLevelEnabled("WARN")) return;
  if (category && !isCategoryEnabled(category)) return;
  console.warn(formatLogLine(tag, message, (text) => kleur.yellow(text)));
  writeToLog("WARN", tag, message);
}

export function logSuccess(tag: string, message: string, category?: string): void {
  if (!isLevelEnabled("INFO")) return;
  if (category && !isCategoryEnabled(category)) return;
  console.log(formatLogLine(tag, message, (text) => kleur.green(text)));
  writeToLog("SUCCESS", tag, message);
}

export function logDebug(tag: string, message: string, category?: string): void {
  if (!isLevelEnabled("DEBUG")) return;
  if (category && !isCategoryEnabled(category)) return;
  console.log(formatLogLine(tag, message, (text) => kleur.magenta(text)));
  writeToLog("DEBUG", tag, message);
}

export function logLoaded(
  tag: string,
  items: string[],
  showNames: boolean = false,
  category?: string,
): void {
  if (items.length === 0) return;
  let message = `Загружено: ${items.length}`;
  if (showNames && items.length <= 10) message += ` (${items.join(", ")})`;
  logInfo(tag, message, category);
}

export const log = logInfo;
