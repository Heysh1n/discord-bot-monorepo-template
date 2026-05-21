import fs from "fs";
import path from "path";
import YAML from "yaml";

/**
 * @param filePath 
 * @param defaults
 * @param header
 * @returns
 */
export function generateYamlFile(
  filePath: string,
  defaults: Record<string, unknown>,
  header?: string,
  comments: Record<string, string> = {}
): boolean {
  if (fs.existsSync(filePath)) {
    return false;
  }

  // Создаём директорию если не существует
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Подготавливаем объект для YAML (убираем не-сериализуемые значения)
  const sanitized = sanitizeForYaml(defaults);

  // Генерируем YAML строку
  let yamlContent = YAML.stringify(sanitized, {
    indent: 2,
    lineWidth: 120,
    defaultStringType: "QUOTE_DOUBLE",
    defaultKeyType: "PLAIN",
    nullStr: "",
    trueStr: "true",
    falseStr: "false",
  });

  yamlContent = addSectionComments(yamlContent, comments);

  // Собираем финальный контент
  const lines: string[] = [];

  if (header) {
    lines.push(formatYamlHeader(header));
    lines.push("");
  }

  lines.push(yamlContent);

  fs.writeFileSync(filePath, lines.join("\n"), "utf-8");
  return true;
}

/**
 * Принудительно перезаписывает YAML файл
 */
export function forceRegenerateYamlFile(
  filePath: string,
  defaults: Record<string, unknown>,
  header?: string,
  comments: Record<string, string> = {}
): void {
  // Бэкап старого файла
  if (fs.existsSync(filePath)) {
    const backupPath = filePath + ".backup." + Date.now();
    fs.copyFileSync(filePath, backupPath);
    console.log(`[ConfigGen] 📦 Бэкап создан: ${path.basename(backupPath)}`);
  }

  // Удаляем и генерируем заново
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  generateYamlFile(filePath, defaults, header, comments);
}

// САНИТИЗАЦИЯ ДЛЯ YAML

export function sanitizeForYaml(
  obj: unknown,
  seen: WeakSet<object> = new WeakSet()
): unknown {
  if (obj === null || obj === undefined) return null;
  if (typeof obj === "function" || typeof obj === "symbol") return undefined;

  if (typeof obj === "number") {
    if (Number.isNaN(obj) || !Number.isFinite(obj)) return null;
    return obj;
  }

  if (typeof obj === "string" || typeof obj === "boolean") return obj;
  if (obj instanceof Date) return obj.toISOString();
  if (obj instanceof RegExp) return obj.source;
  if (typeof obj !== "object") return String(obj);


  if (seen.has(obj)) return "[Circular]";
  seen.add(obj);

  let result: unknown;

  if (Array.isArray(obj)) {
    result = obj
      .map((item) => sanitizeForYaml(item, seen))
      .filter((item) => item !== undefined);
  } else {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const sanitized = sanitizeForYaml(value, seen);
      if (sanitized !== undefined) out[key] = sanitized;
    }
    result = out;
  }

  // Убираем из seen — разрешаем повторные ссылки на этот объект
  seen.delete(obj);

  return result;
}

function formatYamlHeader(title: string): string {
  const maxLen = Math.max(title.length + 4, 60);
  const border = "#" + "═".repeat(maxLen) + "#";
  const padding = maxLen - title.length - 2;
  const left = Math.floor(padding / 2);
  const right = padding - left;

  return [
    border,
    `# ${" ".repeat(left)}${title}${" ".repeat(right)} #`,
    `# ${"─".repeat(maxLen - 2)} #`,
    `# ${" ".repeat(left)}AUTO-GENERATED FROM DEFAULTS${" ".repeat(Math.max(0, maxLen - 2 - left - 29))} #`,
    `# ${" ".repeat(left)}Edit values below as needed${" ".repeat(Math.max(0, maxLen - 2 - left - 28))} #`,
    border,
  ].join("\n");
}

export function addSectionComments(
  yamlContent: string,
  comments: Record<string, string>
): string {
  if (Object.keys(comments).length === 0) return yamlContent;

  const lines = yamlContent.split("\n");
  const result: string[] = [];
  const stack: Array<{ indent: number; key: string }> = [];
  const inserted = new Set<string>();

  for (const line of lines) {
    const match = /^(\s*)([A-Za-z0-9_-]+):(?:\s|$)/.exec(line);

    if (match) {
      const indent = match[1].length;
      const key = match[2];

      while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
        stack.pop();
      }

      const keyPath = [...stack.map((entry) => entry.key), key].join(".");
      const comment = comments[keyPath];

      if (comment && !inserted.has(keyPath)) {
        result.push(...formatCommentLines(comment, indent));
        inserted.add(keyPath);
      }

      stack.push({ indent, key });
    }

    result.push(line);
  }

  return result.join("\n");
}

function formatCommentLines(comment: string, indent: number): string[] {
  const pad = " ".repeat(indent);
  return comment.split("\n").map((line) => (line.trim() ? `${pad}# ${line}` : `${pad}#`));
}
