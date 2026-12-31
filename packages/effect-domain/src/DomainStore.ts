/**
 * What an Alchemy Domain model needs stored beside the state its aggregates'
 * repositories hold: each instance's event count and events, each view key's
 * snapshot and entries, and the receipts of accepted commands. An adapter
 * fills it; `DomainPlatform` uses it. Experimental.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import type { TransientFailure, VersionConflict } from "./Errors.ts";
import type { InTransaction } from "./Transaction.ts";

/**
 * One stream of a model: an aggregate's instance, a view's key, or the
 * receipts of a decision.
 *
 * @category models
 * @since 0.3.0
 */
export interface Address {
  readonly model: string;
  /** What the stream belongs to, e.g. `aggregate/Account` or `view/Statement`. */
  readonly source: string;
  /** The instance's id or the view's key. */
  readonly key: string;
}

/**
 * A stream as it is stored.
 *
 * @category models
 * @since 0.3.0
 */
export interface Head {
  /** The concurrency token: 0 for a stream never saved, and 1 more on each save. */
  readonly revision: number;
  /** The `seq` of its last entry: 0 when it has none. */
  readonly version: number;
  /** A view key's snapshot. An aggregate's state is in its repository instead. */
  readonly snapshot: Option.Option<Schema.Json>;
}

/**
 * One event of an instance, or one entry a view key emitted.
 *
 * @category models
 * @since 0.3.0
 */
export interface Entry {
  readonly seq: number;
  /** A JSON object. */
  readonly value: Schema.Json;
}

/**
 * Which entries to read, by `seq`: every one, oldest first, without a range.
 *
 * @category models
 * @since 0.3.0
 */
export interface Range {
  readonly order?: "asc" | "desc";
  /** Only entries past this `seq` in `order`: greater for `asc`, smaller for `desc`. */
  readonly after?: number;
  readonly limit?: number;
}

/**
 * One write to a stream.
 *
 * @category models
 * @since 0.3.0
 */
export interface Save {
  readonly address: Address;
  /** The revision the write was decided on. */
  readonly expected: number;
  /** The stream's version with `entries` appended. */
  readonly version: number;
  /** A JSON object, or `none` for an aggregate's instance. */
  readonly snapshot: Option.Option<Schema.Json>;
  readonly entries: ReadonlyArray<Entry>;
}

/**
 * The port an adapter fills. Every value it stores is JSON, and every
 * operation runs in the caller's transaction (`TX-002`). In a staged
 * transaction it reads committed state and stages its writes; the platform
 * keeps the transaction's own writes.
 *
 * - `open` reads a stream to decide on it. Where the database has locks, it
 *   locks the stream until the transaction ends, one that does not exist yet
 *   included. `head` reads it without a lock.
 * - `save` writes a stream that was opened, failing `VersionConflict` when it is
 *   not at `expected`, and returns the next revision (`AGG-001`).
 * - `confirm` fails `VersionConflict` unless a stream that was opened is still at
 *   `revision` when the transaction commits (`READ-002`). It has nothing to do
 *   where `open` holds a lock.
 * - `receipt` and `recordReceipt` keep the result of a command by its id. A
 *   second receipt for one id fails `VersionConflict` (`IDEM-002`).
 * - `hasEntries` says whether any stream of a source has an entry, and
 *   `consumers` and `setConsumers` keep the views a model was last built with,
 *   so that a view added to stored history is noticed.
 *
 * @category services
 * @since 0.3.0
 */
export class DomainStore extends Context.Service<
  DomainStore,
  {
    readonly open: (address: Address) => Effect.Effect<Head, TransientFailure, InTransaction>;
    readonly head: (address: Address) => Effect.Effect<Head, TransientFailure, InTransaction>;
    readonly save: (
      write: Save,
    ) => Effect.Effect<number, VersionConflict | TransientFailure, InTransaction>;
    readonly confirm: (
      address: Address,
      revision: number,
    ) => Effect.Effect<void, VersionConflict | TransientFailure, InTransaction>;
    readonly entries: (
      address: Address,
      range: Range,
    ) => Effect.Effect<ReadonlyArray<Entry>, TransientFailure, InTransaction>;
    readonly receipt: (
      address: Address,
      commandId: string,
    ) => Effect.Effect<Option.Option<Schema.Json>, TransientFailure, InTransaction>;
    readonly recordReceipt: (
      address: Address,
      commandId: string,
      result: Schema.Json,
    ) => Effect.Effect<void, VersionConflict | TransientFailure, InTransaction>;
    readonly hasEntries: (
      model: string,
      source: string,
    ) => Effect.Effect<boolean, TransientFailure, InTransaction>;
    readonly consumers: (
      model: string,
    ) => Effect.Effect<ReadonlyArray<string>, TransientFailure, InTransaction>;
    readonly setConsumers: (
      model: string,
      consumers: ReadonlyArray<string>,
    ) => Effect.Effect<void, TransientFailure, InTransaction>;
  }
>()("effect-domain/DomainStore") {}

/**
 * The head of a stream never saved.
 *
 * @category constants
 * @since 0.3.0
 */
export const emptyHead: Head = { revision: 0, version: 0, snapshot: Option.none() };

/**
 * The entries of `entries`, sorted by `seq`, in `range`: what a store that
 * holds them in memory answers `entries` with.
 *
 * @category combinators
 * @since 0.3.0
 */
export const inRange = (entries: ReadonlyArray<Entry>, range: Range): ReadonlyArray<Entry> => {
  const { after, limit, order = "asc" } = range;
  const ordered = order === "asc" ? entries : Array.reverse(entries);
  const past = Array.filter(
    ordered,
    ({ seq }) => after === undefined || (order === "asc" ? seq > after : seq < after),
  );
  return limit === undefined ? past : Array.take(past, limit);
};
