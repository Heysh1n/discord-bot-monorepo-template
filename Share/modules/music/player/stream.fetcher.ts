import fs from "fs";
import { createAudioResource, type AudioResource, type StreamType as DiscordStreamType } from "@discordjs/voice";
import play from "play-dl";
import { logError, logWarn } from "../../../core/functions/logger.js";

export class StreamFetcher {
  private constructor() {}

  static getLocalResource(filePath: string): AudioResource<null> | null {
    try {
      if (!fs.existsSync(filePath)) {
        logWarn("MUSIC", `Локальный аудиофайл не найден: ${filePath}`);
        return null;
      }

      return createAudioResource(filePath);
    } catch (err) {
      logError("MUSIC", `Не удалось создать локальный audio resource: ${this.formatError(err)}`);
      return null;
    }
  }

  static async getYoutubeResource(url: string): Promise<AudioResource<null> | null> {
    try {
      const stream = await play.stream(url);
      return createAudioResource(stream.stream, {
        inputType: stream.type as DiscordStreamType,
      });
    } catch (err) {
      logError("MUSIC", `Не удалось получить YouTube stream: ${this.formatError(err)}`);
      return null;
    }
  }

  private static formatError(err: unknown): string {
    if (err instanceof Error) return err.stack ?? err.message;
    return String(err);
  }
}
