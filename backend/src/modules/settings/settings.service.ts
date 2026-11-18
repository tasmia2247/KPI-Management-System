import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import { SystemSetting } from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';

/**
 * Technical settings owned by the Super Admin. HR scoring policy is NOT here —
 * it lives in versioned scoring policies owned by HR (AC-16).
 */
export const SETTING_DEFAULTS = {
  'security.maxFailedLogins': 5,
  'security.lockoutMinutes': 15,
  'security.sessionIdleMinutes': 30,
  'security.passwordMinLength': 10,
  'upload.maxFileSizeMb': 10,
  'upload.allowedExtensions': [
    'pdf', 'png', 'jpg', 'jpeg', 'docx', 'xlsx', 'pptx', 'csv', 'txt',
  ],
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
type SettingValue<K extends SettingKey> =
  (typeof SETTING_DEFAULTS)[K] extends number ? number : string[];

const NUMBER_LIMITS: Partial<Record<SettingKey, [number, number]>> = {
  'security.maxFailedLogins': [3, 20],
  'security.lockoutMinutes': [1, 1440],
  'security.sessionIdleMinutes': [5, 720],
  'security.passwordMinLength': [8, 64],
  'upload.maxFileSizeMb': [1, 50],
};

@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(SystemSetting)
    private readonly repo: Repository<SystemSetting>,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  async all(): Promise<Record<SettingKey, unknown>> {
    return this.cache.wrap(`${CACHE.settings.ns}:all`, CACHE.settings.ttl, async () => {
      const rows = await this.repo.find();
      const merged: Record<string, unknown> = { ...SETTING_DEFAULTS };
      for (const row of rows) {
        if (row.key in SETTING_DEFAULTS) merged[row.key] = row.value;
      }
      return merged as Record<SettingKey, unknown>;
    });
  }

  async get<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
    return (await this.all())[key] as SettingValue<K>;
  }

  async update(
    actor: AuthUser,
    changes: Record<string, unknown>,
  ): Promise<Record<SettingKey, unknown>> {
    const current = await this.all();
    for (const [key, value] of Object.entries(changes)) {
      if (!(key in SETTING_DEFAULTS)) {
        throw new BadRequestException(`Unknown setting "${key}"`);
      }
      const k = key as SettingKey;
      const limits = NUMBER_LIMITS[k];
      if (limits) {
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < limits[0] ||
          value > limits[1]
        ) {
          throw new BadRequestException(
            `${key} must be a whole number between ${limits[0]} and ${limits[1]}`,
          );
        }
      } else if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.some((v) => typeof v !== 'string' || !/^[a-z0-9]{1,10}$/.test(v))
      ) {
        throw new BadRequestException(
          `${key} must be a non-empty list of lower-case file extensions`,
        );
      }
      if (JSON.stringify(current[k]) === JSON.stringify(value)) continue;
      await this.repo.save({
        key,
        value,
        updatedAt: new Date(),
        updatedBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'SETTING_UPDATED',
        entityType: 'SystemSetting',
        entityId: key,
        oldValue: current[k],
        newValue: value,
      });
    }
    this.cache.invalidate(CACHE.settings.ns);
    return this.all();
  }
}
