import type { MigrationInterface } from 'typeorm';
import { InitialSchema1794761284457 } from './1794761284457-InitialSchema.js';
import { IntegrityRules1794761284458 } from './1794761284458-IntegrityRules.js';

/**
 * Migrations are registered explicitly (not by glob) so the same list works
 * unchanged in the compiled production build. Append new migrations here.
 */
export const MIGRATIONS: (new () => MigrationInterface)[] = [
  InitialSchema1794761284457,
  IntegrityRules1794761284458,
];
