import type { MigrationInterface } from 'typeorm';
import { InitialSchema1794761284457 } from './1794761284457-InitialSchema.js';
import { IntegrityRules1794761284458 } from './1794761284458-IntegrityRules.js';
import { RbacTables1794995000000 } from './1794995000000-RbacTables.js';
import { OtherTasks1795100000000 } from './1795100000000-OtherTasks.js';

/**
 * Migrations are registered explicitly (not by glob) so the same list works
 * unchanged in the compiled production build. Append new migrations here.
 */
export const MIGRATIONS: (new () => MigrationInterface)[] = [
  InitialSchema1794761284457,
  IntegrityRules1794761284458,
  RbacTables1794995000000,
  OtherTasks1795100000000,
];
