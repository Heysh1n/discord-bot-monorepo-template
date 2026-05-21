import { Events } from "discord.js";
import { Event } from "@core/structure/event.structure";
import { logSuccess } from "@core/functions/logger";
import { EventReadyService } from "@services/ready.service";
import { initShutdown, registerShutdown } from "@services/shutdown.service";
import { shutdown as flushLogs } from "@core/functions/logSave.function";
import { ActivityManager } from "@modules/activity/activity.manager";
import { initPermissions, setLevelLabels } from "@core/decorators/permissions.decorator.js";
import {
  getAccessLevels,
  getHierarchyOrder,
  getSeniorLevels,
  getAllAccessGroups,
  getDeveloperIds,
} from "@config/config.js";

export default Event({
  name: Events.ClientReady,
  once: true,

  async run(client) {
    const ready = new EventReadyService(client);

    ready.setupErrorHandler();
    ready.setupActivityManager();

    await Promise.all([
      ready.registerCommands(),
      ready.allGuilds(),
    ]);
    initPermissions({
      getAccessLevels: () => getAccessLevels(),
      getHierarchyOrder: () => getHierarchyOrder(),
      getSeniorLevels: () => getSeniorLevels(),
      getDeveloperIds: () => getDeveloperIds(),
      getAccessGroups: () => getAllAccessGroups(),
    });

    setLevelLabels({
      owner: "владельцам",
      management: "менеджерам",
      representative: "представителям",
      staff: "сотрудникам",
      workers: "работникам",
    });

    ready.setBotStatus();

    initShutdown(client);
    registerShutdown("Activity Manager", () => {
      try { ActivityManager.getInstance().stop(); } catch {}
    }, 1);
    registerShutdown("Flush Logs", () => flushLogs(), 2);

    ready.startRadio();

    logSuccess("READY", `Бот ${client.user?.tag} полностью инициализирован!`);
  },
});
