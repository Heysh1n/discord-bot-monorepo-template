import moment from "moment-timezone";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import zlib from "zlib";
import { pipeline } from "stream/promises";
import { getBotPaths } from "@share/constants.js";

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR" | "SILENT";

export interface LogSaveConfig {
  botName?: string;
  timezone?: string;
  dateFormat?: string;
  fileDateFormat?: string;
  logsDir?: string;
  archiveDir?: string;
  maxFileSizeMB?: number;
  keepArchiveDays?: number;
  flushIntervalMs?: number;
  maxBufferSize?: number;
  compressionLevel?: number;
  interceptConsole?: boolean;
  includeStackTrace?: boolean;
  jsonMaxDepth?: number;
  minLevel?: LogLevel;
  mode?: string;
  categories?: Record<string, boolean>;
  enabledLevels?: {
    info: boolean;
    error: boolean;
    warn: boolean;
  };
}

const LevelPriority: Record<LogLevel, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
  SILENT: 99,
};

let config = {
  botName: process.env.INSCRIPTION || "BOT",
  timezone: "Europe/Moscow",
  dateFormat: "DD.MM.YYYY HH:mm:ss",
  fileDateFormat: "YYYY-MM-DD_HH-mm-ss",
  logsDir: "",
  archiveDir: "",
  maxFileSizeMB: 10,
  keepArchiveDays: 10,
  flushIntervalMs: 5000,
  maxBufferSize: 50,
  compressionLevel: 6,
  interceptConsole: true,
  includeStackTrace: true,
  jsonMaxDepth: 3,
  minLevel: "INFO" as LogLevel,
  mode: "production",
  categories: {} as Record<string, boolean>,
  enabledLevels: { info: true, error: true, warn: true },
};

let latestLogPath = "";
let fileLoggingEnabled = false;
let isInitialized = false;
let flushInterval: NodeJS.Timeout | null = null;
let flushErrorCount = 0;

const logBuffer = { lines: [] as string[], size: 0 };

export function getLogRuntimeConfig() {
  return {
    botName: config.botName,
    timezone: config.timezone,
    dateFormat: config.dateFormat,
    minLevel: config.minLevel,
    categories: config.categories,
  };
}

export async function initLogSave(customConfig?: Partial<LogSaveConfig> | any): Promise<void> {
  if (isInitialized) return;

  if (customConfig) {
    const c = customConfig;
    config = {
      ...config,
      botName: c.botName ?? config.botName,
      timezone: c.timezone ?? config.timezone,
      dateFormat: c.dateFormat ?? config.dateFormat,
      fileDateFormat: c.fileDateFormat ?? config.fileDateFormat,
      logsDir: c.logsDir ?? config.logsDir,
      archiveDir: c.archiveDir ?? config.archiveDir,
      maxFileSizeMB: c.maxFileSizeMB ?? config.maxFileSizeMB,
      keepArchiveDays: c.keepArchiveDays ?? config.keepArchiveDays,
      flushIntervalMs: c.flushIntervalMs ?? config.flushIntervalMs,
      maxBufferSize: c.maxBufferSize ?? config.maxBufferSize,
      compressionLevel: c.compressionLevel ?? config.compressionLevel,
      interceptConsole: c.interceptConsole ?? config.interceptConsole,
      includeStackTrace: c.includeStackTrace ?? config.includeStackTrace,
      jsonMaxDepth: c.jsonMaxDepth ?? config.jsonMaxDepth,
      minLevel: normalizeLogLevel(c.minLevel ?? config.minLevel),
      mode: c.mode ?? config.mode,
      categories: c.categories
        ? { ...config.categories, ...readCategories(c.categories) }
        : config.categories,
      enabledLevels: c.enabledLevels
        ? { ...config.enabledLevels, ...c.enabledLevels }
        : config.enabledLevels,
    };
  }

  if (!config.logsDir) {
    try {
      const paths = getBotPaths();
      config.logsDir = paths.logs;
      config.archiveDir = paths.archive;
    } catch {
      isInitialized = true;
      return;
    }
  }

  if (!config.archiveDir && config.logsDir) {
    config.archiveDir = path.join(config.logsDir, "archive");
  }

  try {
    await fsp.mkdir(config.logsDir, { recursive: true });
    if (config.archiveDir) await fsp.mkdir(config.archiveDir, { recursive: true });
  } catch {
    isInitialized = true;
    return;
  }

  await archivePreviousLatest();

  try {
    await createLatestLog();
    fileLoggingEnabled = true;
  } catch {
    isInitialized = true;
    return;
  }

  startFlushInterval();
  cleanupOldArchives().catch(() => {});

  isInitialized = true;
}

function readCategories(cats: any): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  try {
    for (const key of Object.keys(cats)) result[key] = !!cats[key];
  } catch {
    // Proxy configs may not support Object.keys.
  }
  return result;
}

function normalizeLogLevel(level: unknown): LogLevel {
  const normalized = String(level ?? "INFO").toUpperCase();
  return normalized in LevelPriority ? (normalized as LogLevel) : "INFO";
}

export function writeToLog(level: string, tag: string, message: string): void {
  addToBuffer(level, tag, stripAnsi(message));
}

function addToBuffer(level: string, tag: string, message: string): void {
  if (!fileLoggingEnabled) return;

  const timestamp = moment().tz(config.timezone).format(config.dateFormat);
  const line = `[${timestamp}] [${level}] [${tag}] ${stripAnsi(message)}\n`;

  logBuffer.lines.push(line);
  logBuffer.size++;

  if (logBuffer.size >= config.maxBufferSize) flushBuffer();
}

function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "");
}

function flushBuffer(): void {
  if (logBuffer.lines.length === 0 || !latestLogPath) return;
  if (!fileLoggingEnabled) {
    logBuffer.lines = [];
    logBuffer.size = 0;
    return;
  }

  const content = logBuffer.lines.join("");
  logBuffer.lines = [];
  logBuffer.size = 0;

  fsp.appendFile(latestLogPath, content, "utf-8")
    .then(() => {
      flushErrorCount = 0;
      return checkFileSize();
    })
    .catch(() => {
      flushErrorCount++;
      if (flushErrorCount >= 3) fileLoggingEnabled = false;
    });
}

function startFlushInterval(): void {
  if (flushInterval) clearInterval(flushInterval);
  flushInterval = setInterval(() => flushBuffer(), config.flushIntervalMs);
  flushInterval.unref();
}

async function archivePreviousLatest(): Promise<void> {
  latestLogPath = path.join(config.logsDir, "latest.log");

  try {
    const stats = await fsp.stat(latestLogPath);
    if (stats.size === 0) {
      await fsp.unlink(latestLogPath).catch(() => {});
      return;
    }

    const fileDate = moment(stats.mtime).tz(config.timezone);
    const archiveName = `${config.botName}_${fileDate.format(config.fileDateFormat)}.log.gz`;
    let archivePath = path.join(config.archiveDir, archiveName);

    try {
      await fsp.stat(archivePath);
      archivePath = path.join(
        config.archiveDir,
        archiveName.replace(".log.gz", `_${process.pid}.log.gz`),
      );
    } catch {
      // Archive name is free.
    }

    const source = fs.createReadStream(latestLogPath);
    const destination = fs.createWriteStream(archivePath);
    const gzip = zlib.createGzip({ level: config.compressionLevel });

    await pipeline(source, gzip, destination);
    await fsp.unlink(latestLogPath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return;
    await fsp.unlink(latestLogPath).catch(() => {});
  }
}

async function createLatestLog(): Promise<void> {
  latestLogPath = path.join(config.logsDir, "latest.log");
  const now = moment().tz(config.timezone);
  const header = [
    "═".repeat(60),
    `📋 ${config.botName.toUpperCase()} LOG`,
    `📅 Started: ${now.format(config.dateFormat)}`,
    `🖥️  PID: ${process.pid}`,
    `📍 Node: ${process.version}`,
    `⚙️  MaxSize: ${config.maxFileSizeMB}MB | KeepArchive: ${config.keepArchiveDays}d`,
    "═".repeat(60),
    "",
  ].join("\n");

  await fsp.writeFile(latestLogPath, header, "utf-8");
}

async function checkFileSize(): Promise<void> {
  if (!latestLogPath) return;
  try {
    const stats = await fsp.stat(latestLogPath);
    if (stats.size / (1024 * 1024) >= config.maxFileSizeMB) {
      await rotateLatestLog();
    }
  } catch {
    // Ignore size check errors.
  }
}

async function rotateLatestLog(): Promise<void> {
  const timestamp = moment().tz(config.timezone).format(config.fileDateFormat);
  const archiveName = `${config.botName}_${timestamp}.log.gz`;
  const archivePath = path.join(config.archiveDir, archiveName);

  try {
    const source = fs.createReadStream(latestLogPath);
    const destination = fs.createWriteStream(archivePath);
    const gzip = zlib.createGzip({ level: config.compressionLevel });
    await pipeline(source, gzip, destination);

    const header = [
      "═".repeat(60),
      `📋 ${config.botName.toUpperCase()} LOG (continued)`,
      `📅 Continued: ${moment().tz(config.timezone).format(config.dateFormat)}`,
      `📄 Previous: ${archiveName}`,
      "═".repeat(60),
      "",
    ].join("\n");
    await fsp.writeFile(latestLogPath, header, "utf-8");
  } catch {
    // Rotation failures should not crash bots.
  }
}

async function cleanupOldArchives(): Promise<void> {
  try {
    const files = await fsp.readdir(config.archiveDir);
    const now = Date.now();
    const maxAgeMs = config.keepArchiveDays * 24 * 60 * 60 * 1000;

    await Promise.allSettled(
      files.filter((file) => file.endsWith(".gz")).map(async (file) => {
        const filePath = path.join(config.archiveDir, file);
        const stats = await fsp.stat(filePath);
        if (now - stats.mtimeMs > maxAgeMs) await fsp.unlink(filePath);
      }),
    );
  } catch {
    // Ignore archive cleanup errors.
  }
}

export function flush(): void {
  flushBuffer();
}

export async function shutdown(): Promise<void> {
  if (flushInterval) {
    clearInterval(flushInterval);
    flushInterval = null;
  }
  flushBuffer();
  await new Promise((resolve) => setTimeout(resolve, 100));
}

export function getLatestLogPath(): string {
  return latestLogPath;
}

export function isReady(): boolean {
  return isInitialized;
}

process.on("beforeExit", flush);
