// ═══════════════════════════════════════════════════════════
//  Model: Access Users — ИСПРАВЛЕНО
// ═══════════════════════════════════════════════════════════

import { PostgresModel } from "../database/postgres/database.pg.js";

export type AccessLevel = 1 | 2 | 3;

export interface AccessConfigProvider {
    getAccessUsers(): Record<string, AccessLevel>;
}

export interface AccessUserRow {
    [key: string]: unknown;
    userId: string;
    level: AccessLevel;
    addedBy: string | null;
    addedAt: Date;
}

class AccessModel extends PostgresModel<AccessUserRow>{
    private configProvider: AccessConfigProvider = {
        getAccessUsers: () => ({}),
    };

    constructor() {
        super("ACCESS", "access_users", "user_id");
    }

    configure(configProvider: AccessConfigProvider): void {
        this.configProvider = configProvider;
    }

    protected fromRow(row: Record<string, unknown>): AccessUserRow {
        return {
            userId: row.user_id as string,
            level: (row.level as AccessLevel) ?? 1,
            addedBy: row.added_by as string | null,
            addedAt: new Date(row.added_at as string),
        };
    }

    protected toRow(data: Partial<AccessUserRow>): Record<string, unknown> {
        const row: Record<string, unknown> = {};
        if (data.userId !== undefined)  row.user_id = data.userId;
        if (data.level !== undefined)   row.level = data.level;
        if (data.addedBy !== undefined) row.added_by = data.addedBy;
        return row;
    }

    async getLevel(userId: string): Promise<AccessLevel | null> {
        if (shouldUseLocalAccess()) {
            return this.configProvider.getAccessUsers()[userId] ?? null;
        }

        const user = await this.findById(userId);
        return user?.level ?? null;
    }

    async hasAccess(userId: string, minLevel: AccessLevel = 1): Promise<boolean> {
        const level = await this.getLevel(userId);
        return level !== null && level >= minLevel;
    }

    async grant(userId: string, level: AccessLevel, addedBy: string): Promise<AccessUserRow> {
        if (shouldUseLocalAccess()) {
            return {
                userId,
                level,
                addedBy,
                addedAt: new Date(),
            };
        }

        return this.upsert({
            userId,
            level,
            addedBy,
        } as Partial<AccessUserRow>, "user_id");
    }

    async revoke(userId: string): Promise<boolean> {
        if (shouldUseLocalAccess()) {
            return Object.prototype.hasOwnProperty.call(this.configProvider.getAccessUsers(), userId);
        }

        return this.deleteById(userId);
    }

    async getAllAccess(): Promise<AccessUserRow[]> {
        if (shouldUseLocalAccess()) {
            return Object.entries(this.configProvider.getAccessUsers()).map(([userId, level]) => ({
                userId,
                level,
                addedBy: "config",
                addedAt: new Date(0),
            }));
        }

        return this.findAll("TRUE ORDER BY level DESC, added_at ASC");
    }

    async syncFromConfig(accessUsers: Record<string, AccessLevel>): Promise<void> {
        if (shouldUseLocalAccess()) return;

        for (const [userId, level] of Object.entries(accessUsers)) {
            const existing = await this.findById(userId);
            if (!existing) {
                await this.insert({
                    userId,
                    level,
                    addedBy: "config",
                } as Partial<AccessUserRow>);
            } else if (existing.level < level) {
                await this.update(userId, { level });
            }
        }
    }
}

export const accessModel = new AccessModel();

function shouldUseLocalAccess(): boolean {
    const useLocal = process.env.DB_STATUS !== 'true' || process.env.DB_TYPE === 'local';
    return useLocal;
}
