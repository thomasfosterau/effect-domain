/**
 * How one aggregate maps to the application's own tables. The application
 * writes a repository (or an adapter derives one); the kernel never sees a
 * table.
 *
 * @since 0.1.0
 */
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type {
  ConstraintViolated,
  CrossTenantAccess,
  StoredStateInvalid,
  TransientFailure,
  VersionConflict,
} from "./Errors.ts";
import type * as History from "./History.ts";
import type { InTransaction } from "./Transaction.ts";

/**
 * An instance's concurrency token. A new instance is saved at version `0n`
 * and every accepted change at the next one, as on an effect-drizzle-ext
 * version chain.
 *
 * @category models
 * @since 0.1.0
 */
export type Version = bigint;

/**
 * The version a new instance is saved at.
 *
 * @category constants
 * @since 0.1.0
 */
export const initialVersion: Version = 0n;

/**
 * An instance as the repository holds it.
 *
 * @category models
 * @since 0.1.0
 */
export interface Loaded<out State> {
  readonly state: State;
  readonly version: Version;
}

/**
 * A write the kernel asks the repository to make.
 *
 * @category models
 * @since 0.1.0
 */
export interface Save<out Id, out State> {
  readonly id: Id;
  /** `none` for a new instance; otherwise the version the change was decided against. */
  readonly expected: Option.Option<Version>;
  readonly state: State;
  /**
   * What the change did, when, by whom and why (`HISTORY-001`). A backend that
   * keeps versions stores it with the version; one that doesn't ignores it.
   */
  readonly change: History.Change;
}

/**
 * The repository port for one aggregate.
 *
 * - `load` reads the current state and version, or `none`. It passes what
 *   it read through `Aggregate.scopeLoaded`, so an instance of a
 *   tenant-scoped type in another tenant, or with no tenant in scope, fails
 *   `CrossTenantAccess` rather than being returned (`TENANT-001`). It
 *   decodes what it read with the aggregate's `stored` schema, which upgrades
 *   older stored shapes to the current state, and fails `StoredStateInvalid`
 *   when the stored instance doesn't decode.
 * - `save` writes `state` as the next version, failing `VersionConflict`
 *   when the stored version is not `expected` (or, for a new instance, when
 *   one exists), and `ConstraintViolated` when the state breaks another
 *   constraint the backend enforces. It returns the version written.
 *
 * Both run inside the caller's transaction; neither opens one.
 *
 * @category models
 * @since 0.1.0
 */
export interface Repository<in out Id, in out State> {
  readonly load: (
    id: Id,
  ) => Effect.Effect<
    Option.Option<Loaded<State>>,
    CrossTenantAccess | StoredStateInvalid | TransientFailure,
    InTransaction
  >;
  readonly save: (
    write: Save<Id, State>,
  ) => Effect.Effect<
    Version,
    VersionConflict | ConstraintViolated | TransientFailure,
    InTransaction
  >;
}

/**
 * The context identifier of the repository for the aggregate named `Name`
 * (see `Aggregate.Repository`).
 *
 * @category models
 * @since 0.1.0
 */
export interface For<in out Name extends string> {
  readonly aggregate: Name;
}
