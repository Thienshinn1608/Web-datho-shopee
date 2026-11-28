import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { CommerceError } from '../commerce/types.ts';
import { environmentSiteSettings, settingsVersion, validateSiteSettings, type PublicSiteSettings, type SettingsAudit, type SettingsResponse, type SiteSettings } from '../admin/site-settings.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresIso, postgresNumber, postgresUuid } from './postgres-values.ts';

export function createPostgresSettingsStore(pool: Pool, environment: Readonly<Record<string, string | undefined>> = process.env) {
  function dto(row: QueryResultRow): SiteSettings {
    const values: PublicSiteSettings = row.configured ? {
      controllerName: row.controller_name, supportEmail: row.support_email, discordUrl: row.discord_url,
      telegramUrl: row.telegram_url, supportHours: row.support_hours,
    } : environmentSiteSettings(environment);
    return { ...values, configured: Boolean(row.configured), version: postgresNumber(row.version), updatedAt: row.updated_at ? postgresIso(row.updated_at) : null };
  }
  async function authorize(client: PoolClient, actor: string) {
    await client.query('SELECT pg_catalog.pg_advisory_xact_lock_shared($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || $2::text))', [1_414_021_717, ':staff-configuration']);
    if (actor === 'bootstrap') return;
    if (!postgresUuid.test(actor) || !(await client.query("SELECT s.id FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.id=$1 AND s.status='active' AND r.status='active' AND r.permissions @> $2::jsonb", [actor, JSON.stringify(['settings.write'])])).rowCount) throw new CommerceError('Không có quyền thay đổi cài đặt.', 403);
  }
  async function read(client: Pool | PoolClient): Promise<SettingsResponse> {
    const row = (await client.query("SELECT * FROM site_settings WHERE id='storefront'")).rows[0];
    if (!row) throw new Error('Site settings migration missing');
    const events = (await client.query('SELECT id,actor,version,created_at FROM site_settings_audit ORDER BY sequence DESC LIMIT 30')).rows;
    return { settings: dto(row), audit: events.map((event): SettingsAudit => ({ id: event.id, actor: event.actor, version: postgresNumber(event.version), createdAt: postgresIso(event.created_at) })) };
  }
  return {
    async readSettings(): Promise<SettingsResponse> {
      return withPostgresTransaction(pool, async client => { await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'); return read(client); });
    },
    async getPublicSettings(): Promise<PublicSiteSettings> {
      const row = (await pool.query("SELECT * FROM site_settings WHERE id='storefront'")).rows[0];
      if (!row) throw new Error('Site settings migration missing');
      const { controllerName, supportEmail, discordUrl, telegramUrl, supportHours } = dto(row);
      return { controllerName, supportEmail, discordUrl, telegramUrl, supportHours };
    },
    async saveSettings(input: unknown, expected: unknown, actor: string): Promise<SettingsResponse> {
      const value = validateSiteSettings(input), version = settingsVersion(expected);
      return withPostgresTransaction(pool, async client => {
        await authorize(client, actor);
        const row = (await client.query("SELECT version FROM site_settings WHERE id='storefront' FOR UPDATE")).rows[0];
        if (!row || Number(row.version) !== version) throw new CommerceError('Cài đặt đã được thay đổi. Bản đang soạn được giữ lại; hãy tải phiên bản mới để đối chiếu.', 409);
        await client.query("UPDATE site_settings SET controller_name=$1,support_email=$2,discord_url=$3,telegram_url=$4,support_hours=$5,configured=true,version=version+1,updated_at=clock_timestamp() WHERE id='storefront'", [value.controllerName, value.supportEmail, value.discordUrl, value.telegramUrl, value.supportHours]);
        await client.query('INSERT INTO site_settings_audit(id,actor,version,snapshot) VALUES($1,$2,$3,$4)', [randomUUID(), actor, version + 1, JSON.stringify(value)]);
        return read(client);
      });
    },
  };
}
export type PostgresSettingsStore = ReturnType<typeof createPostgresSettingsStore>;
