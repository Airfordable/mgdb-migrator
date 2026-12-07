/*
  Adds migration capabilities. Migrations are defined like:

  Migrator.add({
    up: function() {}, //*required* code to run to migrate upwards
    version: 1, //*required* number to identify migration order
    down: function() {}, //*optional* code to run to migrate downwards
    name: 'Something' //*optional* display name for the migration
  });

  The ordering of migrations is determined by the version you set.

  Note: Migrations will lock ensuring only 1 app can be migrating at once. If
  a migration crashes, the control record in the migrations collection will
  remain locked and at the version it was at previously, however the db could
  be in an inconsistent state.
*/

import assert from 'node:assert';

import { Collection, Db, MongoClient, ObjectId } from 'mongodb';

import {
  DbProperties,
  Logger,
  Migration,
  MigrationControl,
  MigratorOptions,
} from './types.js';
import { basicLogger, defaultMigration, noop } from './utils.js';

export class Migrator {
  private migratorKey = 'control' as unknown as ObjectId;
  private migrations: Migration[] = [defaultMigration];

  private dbOrProperties: Db | DbProperties;
  private logger: Logger;
  private logIfLatest: boolean;
  private collectionName: string;

  private _db: Db | undefined;
  private _collection: Collection<MigrationControl> | undefined;

  constructor(opts: MigratorOptions) {
    // The opts argument is required in types, but might be called by
    // non-type-safe code, so we want to double-check just to be sure.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!opts?.db) {
      throw new ReferenceError('db option must be defined');
    }
    this.dbOrProperties = opts.db;

    this.logIfLatest = opts.logIfLatest ?? true;
    this.collectionName = opts.collectionName ?? 'migrations';

    if (opts.log === false) {
      this.logger = noop;
    } else {
      this.logger = opts.logger ?? basicLogger;
    }
  }

  /** Add a new migration. */
  public add(migration: Migration): void {
    if (typeof migration.up !== 'function') {
      throw new Error('Migration must supply an up function.');
    }

    if (typeof migration.down !== 'function') {
      throw new Error('Migration must supply a down function.');
    }

    if (typeof migration.version !== 'number') {
      throw new Error('Migration must supply a version number.');
    }

    if (migration.version <= 0) {
      throw new Error('Migration version must be greater than 0');
    }

    // Freeze the migration object to make it hereafter immutable
    Object.freeze(migration);

    this.migrations.push(migration);
    this.migrations.sort((a, b) => a.version - b.version);
  }

  /**
   * Run the migrations up to the specified version.
   *
   * @param command The target version to migrate to, or 'latest' to migrate to
   * the latest version.
   * @param rerun Whether to re-run the migration if already at the target
   * version. Defaults to `false`.
   */
  public async migrateTo(
    target: number | 'latest',
    options?: { rerun?: boolean }
  ): Promise<void>;
  public async migrateTo(
    target?: number | string,
    options?: { rerun?: boolean }
  ): Promise<void> {
    let targetVersion: number;
    if (typeof target === 'number') {
      targetVersion = target;
    } else if (target === 'latest' && this.migrations.length > 0) {
      // This non-null assertion is safe because we have already checked that
      // the array is not empty above.
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      targetVersion = this.migrations.at(-1)!.version;
    } else {
      throw new Error(`Cannot migrate using invalid target: ${target}`);
    }

    try {
      await this.execute(targetVersion, !!options?.rerun);
    } catch (e) {
      this.logger(
        'info',
        `Encountered an error while migrating. Migration failed.`
      );
      throw e;
    }
  }

  /** Get the number of configured migrations. */
  public getNumberOfMigrations(): number {
    // Exclude default/base migration v0 since its not a configured migration
    return this.migrations.length - 1;
  }

  /** Get the latest migration version the database has applied. */
  public async getVersion(): Promise<number> {
    const control = await this.getControl();
    return control.version;
  }

  /** Unlock control. */
  // XXX: This should not be necessary to expose publicly!
  public async unlock(): Promise<void> {
    const collection = await this.getCollection();
    await collection.updateOne(
      { _id: this.migratorKey },
      { $set: { locked: false } }
    );
  }

  /** Migrate to the specific version passed in. */
  private async execute(version: number, rerun: boolean): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const control = await this.getControl(); // Side effect: upserts control document.
    let currentVersion = control.version;

    // Returns true if lock was acquired.
    // XXX: Use a resource so it auto-unlocks
    const lock = async () => {
      const collection = await self.getCollection();
      /*
       * This is an atomic op. The op ensures only one caller at a time will match the control
       * object and thus be able to update it.  All other simultaneous callers will not match the
       * object and thus will have null return values in the result of the operation.
       */
      const updateResult = await collection.findOneAndUpdate(
        {
          _id: this.migratorKey,
          locked: false,
        },
        {
          $set: {
            locked: true,
            lockedAt: new Date(),
          },
        },
        { includeResultMetadata: true }
      );

      return null != updateResult.value && 1 === updateResult.ok;
    };

    // Side effect: saves version.
    const unlock = () =>
      self.setControl({
        locked: false,
        version: currentVersion,
      });

    // Side effect: saves version.
    const updateVersion = async () =>
      await self.setControl({
        locked: true,
        version: currentVersion,
      });

    // Run the actual migration
    const migrate = async (direction: 'up' | 'down', idx: number) => {
      const migration = self.migrations[idx];

      if (typeof migration[direction] !== 'function') {
        await unlock();
        throw new Error(
          `Cannot migrate ${direction} on version ${migration.version}`
        );
      }

      function maybeName() {
        return migration.name ? ' (' + migration.name + ')' : '';
      }

      this.logger(
        'info',
        `Running ${direction}() on version ${migration.version}${maybeName()}`
      );

      const db = await self.getDb();
      await migration[direction](db, this.logger);
    };

    if (!(await lock())) {
      this.logger('info', 'Not migrating, control is locked.');
      return;
    }

    if (rerun) {
      this.logger('info', `Rerunning version ${version}`);
      await migrate('up', version);
      this.logger('info', 'Finished migrating.');
      await unlock();
      return;
    }

    if (currentVersion === version) {
      if (this.logIfLatest) {
        this.logger('info', `Not migrating, already at version ${version}`);
      }
      await unlock();
      return;
    }

    const startIdx = this.findIndexOfVersion(currentVersion);
    const endIdx = this.findIndexOfVersion(version);

    this.logger(
      'info',
      `Migrating from version ${this.migrations[startIdx].version} -> ${this.migrations[endIdx].version}`
    );

    if (currentVersion < version) {
      for (let i = startIdx; i < endIdx; i++) {
        try {
          await migrate('up', i + 1);
          currentVersion = self.migrations[i + 1].version;
          await updateVersion();
        } catch (e) {
          const prevVersion = self.migrations[i].version;
          const destVersion = self.migrations[i + 1].version;
          this.logger(
            'error',
            `Encountered an error while migrating from ${prevVersion} to ${destVersion}`
          );
          throw e;
        }
      }
    } else {
      for (let i = startIdx; i > endIdx; i--) {
        try {
          await migrate('down', i);
          currentVersion = self.migrations[i - 1].version;
          await updateVersion();
        } catch (e) {
          const prevVersion = self.migrations[i].version;
          const destVersion = self.migrations[i - 1].version;
          this.logger(
            'error',
            `Encountered an error while migrating from ${prevVersion} to ${destVersion}`
          );
          throw e;
        }
      }
    }

    await unlock();
    this.logger('info', 'Finished migrating.');
  }

  /** Gets the current control record, creating it if it doesn't exist. */
  private async getControl(): Promise<MigrationControl> {
    const collection = await this.getCollection();
    const con = await collection.findOne({ _id: this.migratorKey });

    // If the control record does not already exist, create it.
    if (!con) {
      return await this.setControl({
        locked: false,
        version: 0,
      });
    }

    return con;
  }

  /** Set the control record. */
  private async setControl(
    control: Omit<MigrationControl, 'lockedAt'>
  ): Promise<MigrationControl> {
    // Be quite strict
    assert(typeof control === 'object');
    assert(typeof control.version === 'number');
    assert(typeof control.locked === 'boolean');

    const collection = await this.getCollection();
    const updateResult = await collection.updateOne(
      { _id: this.migratorKey },
      {
        $set: {
          locked: control.locked,
          version: control.version,
        },
      },
      { upsert: true }
    );

    if (updateResult.acknowledged) {
      return control;
    } else {
      throw new Error('Failed to set control record');
    }
  }

  /**
   * Finds the index of the migration with the given version, or throws if that
   * version could not be located.
   */
  private findIndexOfVersion(version: number): number {
    const result = this.migrations.findIndex(
      (migration) => migration.version === version
    );

    if (result === -1) {
      throw new Error(`Can't find migration version ${version}`);
    }

    return result;
  }

  private async getDb(): Promise<Db> {
    if (!this._db) {
      const dbOrProperties = this.dbOrProperties;

      if ('connectionUrl' in dbOrProperties) {
        const client = await MongoClient.connect(
          dbOrProperties.connectionUrl,
          dbOrProperties.options
        );
        // FIXME(#113): This never gets disconnected.
        this._db = client.db(dbOrProperties.name);
      } else {
        this._db = dbOrProperties;
      }
    }

    return this._db;
  }

  private async getCollection(): Promise<Collection<MigrationControl>> {
    if (!this._collection) {
      const db = await this.getDb();
      this._collection = db.collection<MigrationControl>(this.collectionName);
    }

    return this._collection;
  }
}
