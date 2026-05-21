import { Client, Guild, REST, Routes, ActivityType } from "discord.js";
import {
  logInfo, logError, logWarn,
} from "@core/functions/logger";
import {
  setErrorHandlerClient
} from "@core/functions/antiError.function";
import {
  initPermissions,
  setLevelLabels,
} from "@core/decorators/permissions.decorator";
import { ActivityManager } from "@modules/activity/activity.manager";
import { RadioService } from "@modules/music/radio.service.js";
import {token} from "@src/index";
import { 
  StatusData, 
  ServerData,
  getAccessLevels, 
  getHierarchyOrder,
  getDeveloperIds,
  ErrorHandlerCfg,
  GuildData,
} from "@config/config";

import InteractionCollector from "../collectors/interaction.collector";
import { getBotPaths } from "@share/constants";

export class EventReadyService {
  private readonly interactionCollector: InteractionCollector;

  constructor(private client: Client) {
    this.interactionCollector = new InteractionCollector(client);
  }

  // ERROR HANDLER
  public setupErrorHandler(): void {
    try {
      if (!ErrorHandlerCfg.enabled) {
        logWarn("ANTI-ERROR", "Error handler отключён в конфиге");
        return;
      }

      setErrorHandlerClient(this.client);
      logInfo("ANTI-ERROR", "Error handler привязан к клиенту");
    } catch (error: any) {
      logError("ANTI-ERROR", `Ошибка: ${error.message}`);
    }
  }

  // СИСТЕМА ПРАВ
  public setupPermissions(): void {
    try {
      initPermissions({
        getAccessLevels,
        getHierarchyOrder,
        getDeveloperIds,
      });

      setLevelLabels({
        owner: "владельцам",
        management: "менеджерам",
        representative: "представителям",
        staff: "сотрудникам",
        workers: "работникам",
      });
      logInfo("PERMS", "Система прав инициализирована");
    } catch (error: any) {
      logError("PERMS", `Ошибка: ${error.message}`);
    }
  }

  // ACTIVITY MANAGER
  public setupActivityManager(): void {
    try {
      ActivityManager.init({
        ignoreBots: true,
        messageCooldownMs: 5000,
        minSessionSec: 60,
        countSelfDeaf: false,
        ignoreAfkChannel: true,
        ignoredChannels: [],
        dataDir: getBotPaths().activity,
        saveIntervalMs: 60000,
      });

      ActivityManager.getInstance().start();
    } catch (error: any) {
      logWarn("ACTIVITY", `Не удалось запустить: ${error.message}`);
    }
  }

  // РЕГИСТРАЦИЯ КОМАНД
  public async registerCommands(): Promise<void> {
    try {
      await this.interactionCollector.collect();

      const globalCommandsData: any[] = [];
      const guildCommandsData: any[] = [];

      this.client.commands.forEach((command: any) => {
        const jsonCmd = command.data.toJSON();
        if (command.data.name === "author") {
          globalCommandsData.push(jsonCmd);
        } else {
          guildCommandsData.push(jsonCmd);
        }
      });

      if (globalCommandsData.length === 0 && guildCommandsData.length === 0) {
        logWarn("CMD", "Нет команд для регистрации");
        return;
      }

      const rest = new REST().setToken(token);
      const clientId = this.client.user?.id || "";
      const guildId = GuildData.id;

      if (globalCommandsData.length > 0) {
        logInfo("COMMANDS", `Синхронизация ${globalCommandsData.length} глобальных команд...`);
        await rest.put(Routes.applicationCommands(clientId), { body: globalCommandsData });
      }

      try {
        if (guildCommandsData.length > 0) {
          if (!guildId || guildId === "INSERT_GUILD_ID_HERE") {
            throw new Error("guildId не указан");
          }

          logInfo("COMMANDS", `Синхронизация ${guildCommandsData.length} серверных команд...`);
          await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: guildCommandsData });
        }
      } catch (error: any) {
        logError("COMMANDS", `Ошибка синхронизации серверных команд: ${error.message}`);
      }

      logInfo("COMMANDS", "Синхронизация команд успешно завершена.");
    } catch (error: any) {
      logError("COMMANDS", `Ошибка синхронизации команд: ${error.message}`);
    }
  }
  
  // СТАТУС БОТА
  public setBotStatus(): void {
    try {
      if (StatusData.typeActivity !== undefined) {
        this.client.user?.setPresence({
          activities: [{
            name: StatusData.textActivity,
            type: StatusData.typeActivity as unknown as Exclude<ActivityType, ActivityType.Custom>,
          }],
          status: StatusData.typeStatus,
        });
        logInfo("STATUS", StatusData.textActivity);
      }
    } catch (error: any) {
      logError("STATUS", error.message);
    }
  }

  // СБОР ПОЛЬЗОВАТЕЛЕЙ
  public async allGuilds(): Promise<void> {
    let totalUsers = 0;

    for (const [, guild] of this.client.guilds.cache) {
      totalUsers += await this.collectGuildUsers(guild);
    }
    logInfo("GUILDS", `Собрано: ${totalUsers} пользователей`);
  }

  // МУЗЫКАЛЬНЫЙ МОДУЛЬ
  public startRadio(): void {
    try {
      if (!ServerData.voiceSettings.VoiceOn) {
        logInfo("RADIO", "Музыкальный модуль отключен в конфиге (VoiceOn: false). Скипаем.");
        return;
      }

      // Запускаем асинхронный старт без блокировки потока
      RadioService.start(this.client);
      logInfo("RADIO", "Инициализация локального радио...");
    } catch (error: any) {
      logError("RADIO", `Ошибка инициализации радио: ${error.message}`);
    }
  }

  private async collectGuildUsers(guild: Guild): Promise<number> {
    try {
      const members = await guild.members.fetch();
      members.forEach((member) => {
        this.client.voiceUsers?.set(member.id, member as any);
      });
      return members.size;
    } catch (error: any) {
      logError("GUILDS", `${guild.name}: ${error.message}`);
      return 0;
    }
  }
}
