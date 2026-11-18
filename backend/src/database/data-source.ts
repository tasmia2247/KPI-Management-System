import { DataSource, type DataSourceOptions } from 'typeorm';
import { env } from '../config/env.js';
import { ALL_ENTITIES, SnakeNamingStrategy } from '../entities/index.js';
import { MIGRATIONS } from './migrations/index.js';

/**
 * Single source of database configuration, shared by the API and the
 * migration/seed CLI. Schema changes go through migrations only —
 * `synchronize` is never enabled.
 */
export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: env.db.host,
  port: env.db.port,
  username: env.db.user,
  password: env.db.password,
  database: env.db.name,
  ssl: env.db.ssl ? { rejectUnauthorized: false } : false,
  entities: ALL_ENTITIES,
  migrations: MIGRATIONS,
  migrationsTableName: 'schema_migrations',
  migrationsRun: env.db.migrationsRun,
  synchronize: false,
  namingStrategy: new SnakeNamingStrategy(),
  // gen_random_uuid() is built into PostgreSQL 13+: no extension to install.
  uuidExtension: 'pgcrypto',
  installExtensions: false,
  logging: ['error', 'warn', 'migration'],
  extra: { max: env.db.poolSize },
};

export const AppDataSource = new DataSource(dataSourceOptions);
