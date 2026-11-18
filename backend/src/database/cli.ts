/**
 * Database command line. Run against the compiled build:
 *
 *   node dist/database/cli.js migration:run
 *   node dist/database/cli.js migration:revert
 *   node dist/database/cli.js migration:status
 *   node dist/database/cli.js migration:generate <Name>   (development)
 *   node dist/database/cli.js seed:baseline
 *   node dist/database/cli.js seed:demo                   (never in production)
 *   node dist/database/cli.js db:reset                    (never in production)
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DataSource } from 'typeorm';
import { env } from '../config/env.js';
import { dataSourceOptions } from './data-source.js';

const [command, arg] = process.argv.slice(2);

function dataSource() {
  // The CLI controls migrations explicitly; never auto-run them here.
  return new DataSource({ ...dataSourceOptions, migrationsRun: false });
}

function refuseInProduction() {
  if (env.isProd) {
    throw new Error(`"${command}" is disabled when NODE_ENV=production.`);
  }
}

const escape = (sql: string) => sql.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');

async function generate(name: string | undefined) {
  refuseInProduction();
  if (!name || !/^[A-Z][A-Za-z0-9]+$/.test(name)) {
    throw new Error('Give the migration a PascalCase name, e.g. migration:generate AddTeams');
  }
  const ds = await dataSource().initialize();
  try {
    const sql = await ds.driver.createSchemaBuilder().log();
    if (!sql.upQueries.length) {
      console.log('No schema changes detected — nothing to generate.');
      return;
    }
    const timestamp = Date.now();
    const className = `${name}${timestamp}`;
    const body = [
      "import type { MigrationInterface, QueryRunner } from 'typeorm';",
      '',
      `export class ${className} implements MigrationInterface {`,
      `  name = '${className}';`,
      '',
      '  public async up(queryRunner: QueryRunner): Promise<void> {',
      ...sql.upQueries.map((q) => `    await queryRunner.query(\`${escape(q.query)}\`);`),
      '  }',
      '',
      '  public async down(queryRunner: QueryRunner): Promise<void> {',
      ...sql.downQueries.reverse().map((q) => `    await queryRunner.query(\`${escape(q.query)}\`);`),
      '  }',
      '}',
      '',
    ].join('\n');
    const file = path.resolve('src/database/migrations', `${timestamp}-${name}.ts`);
    await writeFile(file, body, { flag: 'wx' });
    console.log(`Created ${file}`);
    console.log(`Now register ${className} in src/database/migrations/index.ts`);
  } finally {
    await ds.destroy();
  }
}

async function migrate(action: 'run' | 'revert' | 'status') {
  const ds = await dataSource().initialize();
  try {
    if (action === 'run') {
      const done = await ds.runMigrations({ transaction: 'each' });
      console.log(done.length ? `Applied: ${done.map((m) => m.name).join(', ')}` : 'Database is up to date.');
    } else if (action === 'revert') {
      refuseInProduction();
      await ds.undoLastMigration({ transaction: 'each' });
      console.log('Reverted the last migration.');
    } else {
      console.log((await ds.showMigrations()) ? 'There are pending migrations.' : 'Database is up to date.');
    }
  } finally {
    await ds.destroy();
  }
}

async function reset() {
  refuseInProduction();
  const ds = await dataSource().initialize();
  try {
    await ds.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await ds.runMigrations({ transaction: 'each' });
    console.log('Database reset and migrated.');
  } finally {
    await ds.destroy();
  }
}

async function seed(kind: 'baseline' | 'demo') {
  if (kind === 'demo') refuseInProduction();
  // Loaded lazily so migration commands never boot the application.
  const { runSeed } = await import('./seed.js');
  await runSeed(kind);
}

try {
  switch (command) {
    case 'migration:generate': await generate(arg); break;
    case 'migration:run': await migrate('run'); break;
    case 'migration:revert': await migrate('revert'); break;
    case 'migration:status': await migrate('status'); break;
    case 'db:reset': await reset(); break;
    case 'seed:baseline': await seed('baseline'); break;
    case 'seed:demo': await seed('demo'); break;
    default:
      console.error(`Unknown command "${command ?? ''}". See the header of src/database/cli.ts.`);
      process.exitCode = 1;
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
