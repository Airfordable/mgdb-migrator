import type { Db, MongoClientOptions } from 'mongodb';

type SyslogLevels =
  | 'debug'
  | 'info'
  | 'notice'
  | 'warning'
  | 'error'
  | 'crit'
  | 'alert';

type Logger = (level: SyslogLevels, ...args: unknown[]) => void;

type Awaitable<T> = Promise<T> | T;

interface DbProperties {
  connectionUrl: string;
  name?: string;
  options?: MongoClientOptions;
}

interface MigrationControl {
  locked: boolean;
  lockedAt?: Date;
  version: number;
}

interface MigratorOptions {
  log?: boolean;
  logger?: Logger;
  logIfLatest?: boolean;
  collectionName?: string;
  db: DbProperties | Db;
}

interface Migration {
  version: number;
  name: string;
  up: (db: Db, logger?: Logger) => Awaitable<void>;
  down: (db: Db, logger?: Logger) => Awaitable<void>;
}

export type {
  DbProperties,
  Logger,
  Migration,
  MigrationControl,
  MigratorOptions,
  SyslogLevels,
};
