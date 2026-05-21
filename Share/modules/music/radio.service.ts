import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { AudioPlayerStatus } from "@discordjs/voice";
import type { Client, Guild } from "discord.js";
import { logError, logInfo, logWarn } from "../../core/functions/logger.js";
import { StreamFetcher } from "./player/stream.fetcher.js";
import { VoiceManager } from "./voice.manager.js";

interface MusicScheduleConfig {
  enabled: boolean;
  startTime: string;
  endTime: string;
}

interface MusicRuntimeConfig {
  musicDir: string;
  supportedFormats: string[];
  schedule: MusicScheduleConfig;
}

interface ServerRuntimeConfig {
  guild: {
    id: string;
  };
  voiceSettings: {
    VoiceOn: boolean;
    connectionVoiceChannel: string;
  };
}

interface MusicConfigModule {
  MusicCfg?: MusicRuntimeConfig;
  ServerData?: ServerRuntimeConfig;
}

interface RuntimeConfig {
  music: MusicRuntimeConfig;
  server: ServerRuntimeConfig;
}

export class RadioService {
  private static files: string[] = [];
  private static currentTrack: string | null = null;
  private static configModule: MusicConfigModule | null = null;
  private static timer: ReturnType<typeof setInterval> | null = null;
  private static isStarting = false;
  private static idleBoundGuilds = new Set<string>();

  private constructor() {}

  static start(client: Client): void {

    
    if (this.timer) return;

    void this.bootstrap(client);
  }

  private static async bootstrap(client: Client): Promise<void> {
    try {
      const config = await this.getRuntimeConfig();
      if (!config) return;

      this.files = this.readMusicFiles(config.music);
      if (this.files.length === 0) {
        logWarn("MUSIC", `Локальное радио не запущено: нет файлов в ${config.music.musicDir}`);
        return;
      }

      this.timer = setInterval(() => {
        void this.tick(client);
      }, 60_000);
      this.timer.unref?.();

      logInfo("MUSIC", `Локальное радио запущено: ${this.files.length} треков`);
      await this.tick(client);
    } catch (err) {
      logError("MUSIC", `Ошибка запуска локального радио: ${this.formatError(err)}`);
    }
  }

  private static async tick(client: Client): Promise<void> {
    try {
      const config = await this.getRuntimeConfig();
      if (!config) return;

      const guildId = config.server.guild.id;
      if (!config.server.voiceSettings.VoiceOn || !this.isWithinSchedule(config.music.schedule)) {
        this.stopGuild(guildId);
        return;
      }

      await this.play(client);
    } catch (err) {
      logError("MUSIC", `Ошибка scheduler локального радио: ${this.formatError(err)}`);
    }
  }

  private static async play(client: Client): Promise<void> {
    if (this.isStarting) return;

    this.isStarting = true;
    try {
      const config = await this.getRuntimeConfig();
      if (!config) return;

      const guildId = config.server.guild.id;
      const channelId = config.server.voiceSettings.connectionVoiceChannel;
      if (!guildId || !channelId || channelId === "INSERT_VOICE_CHANNEL_ID") {
        logWarn("MUSIC", "Локальное радио не может стартовать: guildId или voice channel не задан");
        return;
      }

      const player = VoiceManager.getPlayer(guildId);
      if (
        player.state.status === AudioPlayerStatus.Playing ||
        player.state.status === AudioPlayerStatus.Buffering
      ) {
        return;
      }

      const guild = await this.resolveGuild(client, guildId);
      if (!guild) {
        this.stopGuild(guildId);
        return;
      }

      const channelAvailable = await this.isVoiceChannelAvailable(client, channelId);
      if (!channelAvailable) {
        this.stopGuild(guildId);
        return;
      }

      const connection = await VoiceManager.connect(guildId, channelId, guild.voiceAdapterCreator);
      if (!connection) return;

      const track = this.getRandomTrack();
      if (!track) return;

      const resource = StreamFetcher.getLocalResource(track);
      if (!resource) return;

      this.bindIdleHandler(client, guildId);
      connection.subscribe(player);
      player.play(resource);
      this.currentTrack = track;

      logInfo("MUSIC", `Сейчас играет: ${path.basename(track)}`);
    } catch (err) {
      logError("MUSIC", `Ошибка воспроизведения локального радио: ${this.formatError(err)}`);
    } finally {
      this.isStarting = false;
    }
  }

  private static bindIdleHandler(client: Client, guildId: string): void {
    if (this.idleBoundGuilds.has(guildId)) return;
    this.idleBoundGuilds.add(guildId);

    const player = VoiceManager.getPlayer(guildId);
    player.on(AudioPlayerStatus.Idle, () => {
      this.currentTrack = null;
      void this.play(client);
    });
  }

  private static stopGuild(guildId: string): void {
    try {
      this.currentTrack = null;
      VoiceManager.disconnect(guildId);
    } catch (err) {
      logError("MUSIC", `Ошибка остановки локального радио: ${this.formatError(err)}`);
    }
  }

  private static readMusicFiles(config: MusicRuntimeConfig): string[] {
    try {
      if (!fs.existsSync(config.musicDir)) {
        logWarn("MUSIC", `Папка музыки не найдена: ${config.musicDir}`);
        return [];
      }

      const supported = new Set(config.supportedFormats.map((format) => format.toLowerCase()));
      return fs
        .readdirSync(config.musicDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(config.musicDir, entry.name))
        .filter((filePath) => supported.has(path.extname(filePath).toLowerCase()));
    } catch (err) {
      logError("MUSIC", `Не удалось прочитать папку музыки: ${this.formatError(err)}`);
      return [];
    }
  }

  private static getRandomTrack(): string | null {
    try {
      if (this.files.length === 0) return null;
      const index = Math.floor(Math.random() * this.files.length);
      return this.files[index] ?? null;
    } catch (err) {
      logError("MUSIC", `Не удалось выбрать трек: ${this.formatError(err)}`);
      return null;
    }
  }

  private static async resolveGuild(client: Client, guildId: string): Promise<Guild | null> {
    try {
      return client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId);
    } catch (err) {
      logWarn("MUSIC", `Guild недоступен для радио: ${this.formatError(err)}`);
      return null;
    }
  }

  private static async isVoiceChannelAvailable(client: Client, channelId: string): Promise<boolean> {
    try {
      const channel = await client.channels.fetch(channelId);
      const isVoiceBased = typeof channel?.isVoiceBased === "function" && channel.isVoiceBased();
      if (!isVoiceBased) {
        logWarn("MUSIC", `Voice channel недоступен для радио: ${channelId}`);
        return false;
      }

      return true;
    } catch (err) {
      logWarn("MUSIC", `Не удалось получить voice channel: ${this.formatError(err)}`);
      return false;
    }
  }

  private static isWithinSchedule(schedule: MusicScheduleConfig): boolean {
    try {
      if (!schedule.enabled) return true;

      const start = this.parseTime(schedule.startTime);
      const end = this.parseTime(schedule.endTime);
      if (start === null || end === null) {
        logWarn("MUSIC", "Некорректное расписание радио, включаю graceful режим 24/7");
        return true;
      }

      if (start === end) return true;

      const now = new Date();
      const current = now.getHours() * 60 + now.getMinutes();
      return start < end
        ? current >= start && current < end
        : current >= start || current < end;
    } catch (err) {
      logError("MUSIC", `Ошибка проверки расписания радио: ${this.formatError(err)}`);
      return false;
    }
  }

  private static parseTime(value: string): number | null {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return null;

    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

    return hours * 60 + minutes;
  }

  private static async getRuntimeConfig(): Promise<RuntimeConfig | null> {
    try {
      const config = await this.loadConfigModule();
      if (!config.MusicCfg || !config.ServerData) {
        logWarn("MUSIC", "Музыкальный конфиг недоступен для этого бота");
        return null;
      }

      return {
        music: config.MusicCfg,
        server: config.ServerData,
      };
    } catch (err) {
      logError("MUSIC", `Не удалось загрузить конфиг музыки: ${this.formatError(err)}`);
      return null;
    }
  }

  private static async loadConfigModule(): Promise<MusicConfigModule> {
    if (this.configModule) return this.configModule;

    try {
      const configPath = this.resolveConfigPath();
      if (!configPath) return {};

      const module = await import(pathToFileURL(configPath).href) as unknown as MusicConfigModule;
      this.configModule = module;
      return module;
    } catch (err) {
      logError("MUSIC", `Не удалось импортировать config module: ${this.formatError(err)}`);
      return {};
    }
  }

  private static resolveConfigPath(): string | null {
    try {
      const entry = process.argv[1];
      if (!entry) return null;

      const srcDir = path.dirname(entry);
      const extension = path.extname(entry) || ".js";
      return path.join(srcDir, "config", `config${extension}`);
    } catch (err) {
      logError("MUSIC", `Не удалось определить путь конфига музыки: ${this.formatError(err)}`);
      return null;
    }
  }

  private static formatError(err: unknown): string {
    if (err instanceof Error) return err.stack ?? err.message;
    return String(err);
  }
}
