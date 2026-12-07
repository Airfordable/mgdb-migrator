import {
  Logger,
  MigratorOptions,
  Migration,
  Migrator,
  SyslogLevels,
} from './migrator.js';

const migrator = new Migrator();

export { Logger, migrator, Migrator, Migration, MigratorOptions, SyslogLevels };
