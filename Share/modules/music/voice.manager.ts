import {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  VoiceConnectionStatus,
  createAudioPlayer,
  entersState,
  joinVoiceChannel,
  type AudioPlayer,
  type DiscordGatewayAdapterCreator,
  type VoiceConnection,
} from "@discordjs/voice";
import { logError, logInfo, logWarn } from "../../core/functions/logger.js";

export class VoiceManager {
  private static players = new Map<string, AudioPlayer>();
  private static connections = new Map<string, VoiceConnection>();
  private static reconnecting = new Set<string>();

  private constructor() {}

  static async connect(
    guildId: string,
    channelId: string,
    adapterCreator: DiscordGatewayAdapterCreator,
  ): Promise<VoiceConnection | null> {
    try {
      const cached = this.connections.get(guildId);
      if (
        cached &&
        cached.state.status !== VoiceConnectionStatus.Destroyed &&
        cached.joinConfig.channelId === channelId
      ) {
        if (cached.state.status === VoiceConnectionStatus.Ready) return cached;
      }

      const connection = joinVoiceChannel({
        guildId,
        channelId,
        adapterCreator,
        selfDeaf: true,
        selfMute: false,
      });

      this.connections.set(guildId, connection);
      this.bindConnection(guildId, connection);

      try {
        await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
        return connection;
      } catch (err) {
        this.destroyConnection(guildId, connection);
        logWarn("MUSIC", "Таймаут подключения, скипаем");
        return null;
      }
    } catch (err) {
      logError("MUSIC", `Ошибка подключения к voice channel: ${this.formatError(err)}`);
      return null;
    }
  }

  static getPlayer(guildId: string): AudioPlayer {
    const cached = this.players.get(guildId);
    if (cached) return cached;

    const player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause,
      },
    });

    player.on("error", (err) => {
      logError("MUSIC", `Ошибка audio player в guild ${guildId}: ${this.formatError(err)}`);
      try {
        player.stop(true);
      } catch (stopErr) {
        logWarn("MUSIC", `Не удалось остановить player после ошибки: ${this.formatError(stopErr)}`);
      }
    });

    this.players.set(guildId, player);
    return player;
  }

  static disconnect(guildId: string): void {
    try {
      const player = this.players.get(guildId);
      if (player && player.state.status !== AudioPlayerStatus.Idle) {
        player.stop(true);
      }

      const connection = this.connections.get(guildId);
      if (connection) {
        this.destroyConnection(guildId, connection);
      }
    } catch (err) {
      logError("MUSIC", `Ошибка disconnect voice connection: ${this.formatError(err)}`);
    }
  }

  private static bindConnection(guildId: string, connection: VoiceConnection): void {
    connection.on("error", (err) => {
      logError("MUSIC", `Voice connection error в guild ${guildId}: ${this.formatError(err)}`);
    });

    connection.on(VoiceConnectionStatus.Ready, () => {
      this.reconnecting.delete(guildId);
      logInfo("MUSIC", `Voice connection ready: ${guildId}`);
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      this.reconnecting.delete(guildId);
      if (this.connections.get(guildId) === connection) {
        this.connections.delete(guildId);
      }
    });

    connection.on(VoiceConnectionStatus.Disconnected, () => {
      void this.reconnectOnce(guildId, connection);
    });
  }

  private static async reconnectOnce(guildId: string, connection: VoiceConnection): Promise<void> {
    if (this.reconnecting.has(guildId)) return;
    this.reconnecting.add(guildId);

    try {
      await this.delay(5_000);
      if (connection.state.status === VoiceConnectionStatus.Destroyed) return;

      const rejoinQueued = connection.rejoin();
      if (!rejoinQueued) {
        this.destroyConnection(guildId, connection);
        return;
      }

      await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    } catch (err) {
      logWarn("MUSIC", `Не удалось переподключиться к voice в guild ${guildId}: ${this.formatError(err)}`);
      this.destroyConnection(guildId, connection);
    } finally {
      this.reconnecting.delete(guildId);
    }
  }

  private static destroyConnection(guildId: string, connection: VoiceConnection): void {
    try {
      if (connection.state.status !== VoiceConnectionStatus.Destroyed) {
        connection.destroy();
      }
    } catch (err) {
      logWarn("MUSIC", `Не удалось уничтожить voice connection: ${this.formatError(err)}`);
    } finally {
      if (this.connections.get(guildId) === connection) {
        this.connections.delete(guildId);
      }
      this.reconnecting.delete(guildId);
    }
  }

  private static delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
    });
  }

  private static formatError(err: unknown): string {
    if (err instanceof Error) return err.stack ?? err.message;
    return String(err);
  }
}
