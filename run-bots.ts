#!/usr/bin/env node
import { spawn } from "child_process";
import { existsSync, readdirSync, statSync } from "fs";
import path from "path";

const [,, action = "dev", botName] = process.argv;

const rootDir = process.cwd();
const availableBots = readdirSync(rootDir).filter(dir => {
  const fullPath = path.join(rootDir, dir);
  return statSync(fullPath).isDirectory() 
      && !['node_modules', 'Share', '.git', 'dist', 'RSB-DIST'].includes(dir)
      && existsSync(path.join(fullPath, 'tsconfig.json'));
});

if (!botName || !availableBots.includes(botName)) {
  console.error("\x1b[31m✖ Укажи правильного бота!\x1b[0m");
  console.log("\x1b[33mПример: npm run watch _Template\x1b[0m");
  console.log(`\n\x1b[36mДоступные боты:\x1b[0m ${availableBots.length > 0 ? availableBots.join(", ") : "Не найдено ни одной валидной папки бота"}`);
  process.exit(1);
}

const botDir = path.join(rootDir, botName);
const botTsconfig = path.join(botDir, "tsconfig.json");
const botSrc = existsSync(path.join(botDir, "src", "index.ts")) 
    ? path.join(botDir, "src", "index.ts") 
    : path.join(botDir, "index.ts");

if (!existsSync(botSrc)) {
  console.error(`\x1b[31m✖ Точка входа (index.ts) не найдена для "${botName}"!\x1b[0m`);
  process.exit(1);
}

console.log(`\x1b[36m🚀 Запуск режима [${action}] для бота: ${botName}\x1b[0m\n`);

let command = "npx";
let args: string[] = [];
let extraEnv: Record<string, string> = {};

switch (action) {
  case "dev":
    args = ["tsx", botSrc];
    break;

  case "watch":
    args = ["tsx", "watch", botSrc];
    break;

  // ── BUILD: tsc + tsc-alias ──
  case "build": {
    // Указываем просто RSB-DIST. TS сам разложит папки ботов и Share внутри.
    const distPath = path.join(rootDir, "RSB-DIST");
    
    console.log(`\x1b[36m🔄 Компиляция TypeScript в ${distPath}...\x1b[0m`);
    const child = spawn("npx", ["tsc", "-p", botTsconfig, "--outDir", distPath], {
      stdio: "inherit",
      shell: true,
    });

    child.on("exit", (code) => {
      if (code !== 0) {
        console.error("\x1b[31m✖ tsc завершился с ошибкой\x1b[0m");
        process.exit(code ?? 1);
      }

      console.log("\x1b[36m🔄 Перезапись path-алиасов (tsc-alias)...\x1b[0m");
      const alias = spawn("npx", ["tsc-alias", "-p", botTsconfig, "--dir", distPath], {
        stdio: "inherit",
        shell: true,
      });

      alias.on("exit", (aliasCode) => {
        if (aliasCode === 0) {
          console.log("\x1b[32m✔ Сборка завершена успешно\x1b[0m");
        } else {
          console.error("\x1b[31m✖ tsc-alias завершился с ошибкой\x1b[0m");
        }
        process.exit(aliasCode ?? 0);
      });
    });
    break;
  }

  // ── PROD: node с tsconfig-paths ──
  case "start":
  case "prod": {
    command = "node";
    // Путь теперь прямой и красивый, без дублирования имени бота
    const entryJs = path.join(rootDir, "RSB-DIST", botName, "src", "index.js");

    if (!existsSync(entryJs)) {
      console.error(`\x1b[31m✖ Скомпилированный файл не найден: ${entryJs}\x1b[0m`);
      console.log("\x1b[33mСначала выполни: npm run build " + botName + "\x1b[0m");
      process.exit(1);
    }

    args = [
      "-r", "tsconfig-paths/register",
      entryJs,
    ];

    extraEnv = {
      TS_NODE_PROJECT: botTsconfig,
    };
    break;
  }

  default:
    console.error(`\x1b[31m✖ Неизвестная команда: ${action}\x1b[0m`);
    process.exit(1);
}

// ── ЗАПУСК ПРОЦЕССА (КРОМЕ БИЛДА) ──
if (action !== "build") {
  console.log(`\x1b[90m[DEBUG] Выполняем команду: ${command} ${args.join(" ")}\x1b[0m`);
  
  const child = spawn(command, args, {
    stdio: "inherit",
    shell: true,
    env: {
      ...process.env,
      ...extraEnv,
      NODE_ENV: action === "dev" || action === "watch" ? "development" : "production",
    },
  });

  child.on("error", (err) => {
    console.error(`\x1b[31m✖ Ошибка вызова дочернего процесса:\x1b[0m`, err);
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    if (code !== 0) {
      console.log(`\x1b[33m[DEBUG] Процесс завершился с кодом ${code} (сигнал: ${signal})\x1b[0m`);
    }
    process.exit(code ?? 0);
  });
}