import dotenv from 'dotenv';
dotenv.config();

import '@share/base';
import { Client, GatewayIntentBits, Partials, Collection } from 'discord.js';
import { REST, Routes } from 'discord.js';
import moment from 'moment-timezone';
import { getToken, initBotPaths, SYS_TAG } from '@share/constants.js';
import { initLogSave } from '@core/functions/logSave.function.js';
import { logInfo, logError, logWarn } from '@core/functions/logger.js';
import { setupGlobalErrorHandler } from '@core/functions/antiError.function.js';
import { disconnectPg } from '@core/database/postgres/connection.pg.js';

import EventCollector from './events/collectors/event.collector.js';
import InteractionCollector from './events/collectors/interaction.collector.js';
import {
  ErrorHandlerCfg,
  getConfigManagerInstance,
  getErrorChannelId,
  getIgnorePatterns,
  GuildData,
  logsSettings,
} from './config/config.js';

initBotPaths('_Template');

export const token = getToken('TOKEN_TEST');

let client: Client;

async function bootstrap(): Promise<void> {
  try {
    const status = getConfigManagerInstance().getStatus();
    logInfo(SYS_TAG, `Статус бота ${status}`);

    await initLogSave(logsSettings);
    moment.tz.setDefault(logsSettings.timezone);

    setupGlobalErrorHandler(() => ({
      ...ErrorHandlerCfg,
      botName: logsSettings.botName,
      errorChannelId: getErrorChannelId(),
      ignorePatterns: getIgnorePatterns(),
    }));

    client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildPresences,
      ],
      partials: [Partials.Message, Partials.Channel, Partials.Reaction],
    });

    client.commands = new Collection();
    client.components = new Collection();
    client.prefixCommands = new Collection();
    client.subscribes = new Collection();
    client.voiceUsers = new Collection();

    logInfo(SYS_TAG, 'Загрузка событий...');
    const eventCollector = new EventCollector(client);
    await eventCollector.collect();

    const interactionCollector = new InteractionCollector(client);
    await interactionCollector.collect();

    logInfo(SYS_TAG, '🔐 Подключение к Discord...');
    await client.login(token);

    // ─── АВТОМАТИЧЕСКИЙ ДЕПЛОЙ КОМАНД ────────────────────────
    try {
      if (!client.user) throw new Error('Объект client.user не инициализирован');

      logInfo(SYS_TAG, `Начинаю синхронизацию слеш-команд для ${client.user.tag}...`);

      const globalCommandsData: any[] = [];
      const guildCommandsData: any[] = [];

      client.commands.forEach((command: any) => {
        const jsonCmd = command.data.toJSON();
        if (command.data.name === 'author') {
          globalCommandsData.push(jsonCmd);
        } else {
          guildCommandsData.push(jsonCmd);
        }
      });

      if (globalCommandsData.length === 0 && guildCommandsData.length === 0) {
        logWarn(SYS_TAG, '⚠️ Список команд пуст. Пропускаю деплой.');
      } else {
        const rest = new REST({ version: '10' }).setToken(token);
        const targetGuildId = GuildData.id;
        const clientId = client.user.id;

        if (globalCommandsData.length > 0) {
          logInfo('COMMANDS', `Синхронизация ${globalCommandsData.length} глобальных команд...`);
          await rest.put(Routes.applicationCommands(clientId), { body: globalCommandsData });
        }

        try {
          if (guildCommandsData.length > 0) {
            if (!targetGuildId || targetGuildId === 'INSERT_GUILD_ID_HERE') {
              throw new Error('guildId не указан');
            }

            logInfo('COMMANDS', `Синхронизация ${guildCommandsData.length} серверных команд...`);
            await rest.put(Routes.applicationGuildCommands(clientId, targetGuildId), { body: guildCommandsData });
          }
        } catch (error: any) {
          logError('COMMANDS', `Ошибка синхронизации серверных команд: ${error.message}`);
        }

        logInfo('COMMANDS', 'Синхронизация команд успешно завершена.');
      }
    } catch (deployErr: any) {
      logError(SYS_TAG, `❌ Не удалось деплоить команды: ${deployErr.message || deployErr}`);
    }
  } catch (err: any) {
    logError(SYS_TAG, `❌ Фатальная ошибка запуска: ${err.name}: ${err.message || err}`);

    if (err instanceof AggregateError) {
      const details = err.errors
        .map((e, i) => `[${i + 1}] ${e instanceof Error ? e.message : String(e)}`)
        .join(' | ');
      logError(SYS_TAG, `AggregateError details: ${details}`);
    }

    process.exit(1);
  }
}

async function shutdown(signal: string): Promise<void> {
  logWarn(SYS_TAG, `🛑 Получен ${signal}, завершение...`);

  try {
    client.destroy();
  } catch {}

  try {
    await disconnectPg();
  } catch {}

  logInfo(SYS_TAG, '👋 Завершено');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => logError(SYS_TAG, `Unhandled rejection: ${err}`));
process.on('uncaughtException', (err) => {
  logError(SYS_TAG, `Uncaught exception: ${err}`);
  shutdown('uncaughtException');
});

bootstrap();
