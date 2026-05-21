// ═══════════════════════════════════════════════════════════
//  Model: Guild Config (single row, id=1)
// ═══════════════════════════════════════════════════════════

import { PostgresModel } from "../database/postgres/database.pg.js";

export interface GuildConfigRow {
    [key: string]: unknown;
    id: number;
    guildId: string;
    quarantineRoleId: string | null;
    logChannelId: string | null;
    pingUsers: string[];
    botRoles: string[];
    protectedRoles: string[];
    vanityCode: string | null;
    linkToken: string | null;
    boostLevel: number;
    settings: Record<string, unknown>;
    updatedAt: Date;
}

class GuildConfigModel extends PostgresModel<GuildConfigRow> {
    constructor() {
        super("GUILD_CFG", "guild_config", "id");
    }

    protected fromRow(row: Record<string, unknown>): GuildConfigRow {
        return {
            id: row.id as number,
            guildId: row.guild_id as string,
            quarantineRoleId: row.quarantine_role_id as string | null,
            logChannelId: row.log_channel_id as string | null,
            pingUsers: (row.ping_users as string[]) ?? [],
            botRoles: (row.bot_roles as string[]) ?? [],
            protectedRoles: (row.protected_roles as string[]) ?? [],
            vanityCode: row.vanity_code as string | null,
            linkToken: row.link_token as string | null,
            boostLevel: (row.boost_level as number) ?? 0,
            settings: (row.settings as Record<string, unknown>) ?? {},
            updatedAt: new Date(row.updated_at as string),
        };
    }

    protected toRow(data: Partial<GuildConfigRow>): Record<string, unknown> {
        const row: Record<string, unknown> = {};
        if (data.guildId !== undefined)          row.guild_id = data.guildId;
        if (data.quarantineRoleId !== undefined) row.quarantine_role_id = data.quarantineRoleId;
        if (data.logChannelId !== undefined)     row.log_channel_id = data.logChannelId;
        if (data.pingUsers !== undefined)        row.ping_users = data.pingUsers;
        if (data.botRoles !== undefined)         row.bot_roles = data.botRoles;
        if (data.protectedRoles !== undefined)   row.protected_roles = data.protectedRoles;
        if (data.vanityCode !== undefined)       row.vanity_code = data.vanityCode;
        if (data.linkToken !== undefined)        row.link_token = data.linkToken;
        if (data.boostLevel !== undefined)       row.boost_level = data.boostLevel;
        if (data.settings !== undefined)         row.settings = data.settings;
        return row;
    }

    /** Получить конфиг (всегда одна запись) */
    async get(): Promise<GuildConfigRow | null> {
        return this.findById(1);
    }

    /** Инициализировать конфиг при первом запуске */
    async init(guildId: string): Promise<GuildConfigRow> {
        const existing = await this.get();
        if (existing) return existing;

        return this.insert({
            guildId,
            pingUsers: [],
            botRoles: [],
            protectedRoles: [],
            boostLevel: 0,
            settings: {},
        } as Partial<GuildConfigRow>);
    }

    /** Обновить конфиг */
    async set(data: Partial<GuildConfigRow>): Promise<GuildConfigRow | null> {
        return this.update(1, data);
    }
}

export const guildConfigModel = new GuildConfigModel();
