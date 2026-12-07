import type { Migration } from './types.js';

const noop = () => {
  /* stub */
};

const defaultMigration: Migration = Object.freeze({
  down: () => {
    throw new Error("Can't go down from default");
  },
  name: 'default',
  up: noop,
  version: 0,
});

export { defaultMigration, noop };
