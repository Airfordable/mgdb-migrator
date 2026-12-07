import { describe, expect, it } from 'vitest';

import { Migrator } from '../index.js';

describe('Migrator', () => {
  describe('#setControl', () => {
    it('should throw if the argument is not an object', async () => {
      const migrator = new Migrator({ db: { connectionUrl: '' } });

      const promise = migrator['setControl'](
        // @ts-expect-error -- intentionally passing the wrong type
        ''
      );
      await expect(promise).rejects.toThrow();
      await expect(promise).rejects.not.toThrow('updateOne');
    });

    it('should throw if control.version is not a number', async () => {
      const migrator = new Migrator({ db: { connectionUrl: '' } });

      const promise = migrator['setControl'](
        // @ts-expect-error -- intentionally passing the wrong type
        { version: '1' }
      );
      await expect(promise).rejects.toThrow();
      await expect(promise).rejects.not.toThrow('updateOne');
    });

    it('should throw if control.locked is not a boolean', async () => {
      const migrator = new Migrator({ db: { connectionUrl: '' } });

      const promise = migrator['setControl'](
        // @ts-expect-error -- intentionally passing the wrong type
        { locked: 'true' }
      );
      await expect(promise).rejects.toThrow();
      await expect(promise).rejects.not.toThrow('updateOne');
    });
  });
});
