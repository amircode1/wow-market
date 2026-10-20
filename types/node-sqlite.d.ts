/**
 * Minimal typings for `node:sqlite`.
 *
 * The project pins `@types/node` at v20, but `node:sqlite` only ships with
 * Node 22.5+. Rather than upgrading the whole `@types/node` dependency
 * (which would ripple through every other Node API in the project) this
 * declares just the surface the price-history store uses.
 *
 * The module is imported dynamically, so this declaration only has to
 * describe the shape — it does not make the module resolvable at runtime on
 * Node 20, where the import simply fails and the store degrades to
 * "unavailable".
 */
declare module 'node:sqlite' {
  export interface StatementResultingChanges {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }

  export class StatementSync {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): StatementResultingChanges;
    setAllowBareNamedParameters(allow: boolean): void;
    setReadBigInts(read: boolean): void;
  }

  export class DatabaseSync {
    constructor(location: string, options?: { readOnly?: boolean; enableForeignKeyConstraints?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
    function(name: string, options?: unknown): void;
    open(): void;
  }

  export const constants: {
    OPEN_CREATE: number;
    OPEN_READONLY: number;
    OPEN_READWRITE: number;
  };
}
