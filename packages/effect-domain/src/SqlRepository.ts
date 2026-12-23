/**
 * An aggregate's repository on one application table through `SqlClient`: a
 * row per instance, keyed by its id, with a version column as the
 * concurrency token.
 *
 * @since 0.1.0
 */
import { type Aggregate, scopeLoaded, type Tagged } from "./Aggregate.ts";
import {
  ConstraintViolated,
  StoredStateInvalid,
  type TransientFailure,
  VersionConflict,
} from "./Errors.ts";
import type * as Repository from "./Repository.ts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { Reactivity } from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError, type SqlError } from "effect/sql/SqlError";
import { fromSqlError, openClient } from "./SqlTransaction.ts";

/**
 * A column value as a driver binds and returns it: a scalar, or a JSON value
 * for a `json` / `jsonb` column.
 *
 * @category models
 * @since 0.1.0
 */
export type Column =
  | string
  | number
  | bigint
  | boolean
  | Date
  | Uint8Array
  | null
  | ReadonlyArray<Column>
  | { readonly [key: string]: Column };

/**
 * A row by column name: what {@link Options.columns} encodes a state to, and
 * decodes the driver's row from.
 *
 * @category models
 * @since 0.1.0
 */
export type Row = Readonly<Record<string, Column>>;

/**
 * How {@link layer} stores an aggregate on its table.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<State> {
  /** The table, one row per instance. */
  readonly table: string;
  /** The column holding the encoded id, its primary key. Default `id`. */
  readonly idColumn?: string;
  /** The column holding the version, a 64-bit integer. Default `version`. */
  readonly versionColumn?: string;
  /**
   * The state's columns: encodes a state to the columns to write and decodes
   * the row the driver returns (its id and version columns too) back. Without
   * it, the state is stored as JSON in one `state` column (text or `jsonb`),
   * written with the aggregate's `state` and read with its `stored`. A codec
   * given here does both, so to upgrade older rows make its decoding side a
   * union of the current columns and the older ones transformed into them.
   */
  readonly columns?: Schema.Codec<State, Row>;
}

/** The facts a constraint violation reports about the constraint it broke. */
interface Violation {
  readonly constraint: string;
  readonly detail: Option.Option<string>;
}

const constraintOf = Schema.decodeUnknownOption(Schema.Struct({ constraint: Schema.String }));
const detailOf = Schema.decodeUnknownOption(Schema.Struct({ detail: Schema.String }));
const messageOf = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

/** SQLite names a CHECK constraint only in its message. */
const sqliteConstraint = (message: string): Option.Option<string> =>
  Option.flatMap(Option.fromNullishOr(/CHECK constraint failed: (\S+)/u.exec(message)), (match) =>
    Option.fromNullishOr(match[1]),
  );

/** The named constraint a write broke, or `none` for any other failure (or an unnamed one). */
const violationOf = (error: SqlError): Option.Option<Violation> =>
  Match.value(error.reason).pipe(
    Match.tag("UniqueViolation", ({ constraint, cause }) =>
      Option.some({ constraint, detail: Option.map(detailOf(cause), ({ detail }) => detail) }),
    ),
    Match.tag("ConstraintError", ({ cause }) =>
      Option.map(
        Option.orElse(
          Option.map(constraintOf(cause), ({ constraint }) => constraint),
          () => Option.flatMap(messageOf(cause), ({ message }) => sqliteConstraint(message)),
        ),
        (constraint) => ({
          constraint,
          detail: Option.map(detailOf(cause), ({ detail }) => detail),
        }),
      ),
    ),
    Match.orElse(() => Option.none()),
  );

/** A version column's value, as drivers return a 64-bit integer: a bigint, a number or a decimal string. */
const VersionColumn = Schema.Union([
  Schema.BigInt,
  Schema.BigIntFromString,
  Schema.Int.pipe(
    Schema.decodeTo(
      Schema.BigInt,
      SchemaTransformation.transform({ decode: globalThis.BigInt, encode: globalThis.Number }),
    ),
  ),
]);

/** How a state becomes the columns to write, and a driver's row a state. */
interface Columns<State> {
  readonly encode: (state: State) => Effect.Effect<Row>;
  readonly decode: (row: Row) => Effect.Effect<State, Schema.SchemaError>;
  /** The columns `decode` reads, or `none` when they can't be known statically. */
  readonly reads: Option.Option<ReadonlyArray<string>>;
}

/**
 * The keys of a codec's encoded side when it is a plain struct, the only
 * columns its decoding reads; `none` for anything else (a union, a record).
 */
const encodedKeys = (codec: Schema.Top): Option.Option<ReadonlyArray<string>> => {
  const encoded = SchemaAST.toEncoded(codec.ast);
  return SchemaAST.isObjects(encoded) && Array.isReadonlyArrayEmpty(encoded.indexSignatures)
    ? Option.all(
        Array.map(encoded.propertySignatures, ({ name }) =>
          Option.filter(Option.some(name), Predicate.isString),
        ),
      )
    : Option.none();
};

const schemaColumns = <State>(codec: Schema.Codec<State, Row>): Columns<State> => ({
  encode: (state) => Effect.orDie(Schema.encodeEffect(codec)(state)),
  decode: (row) => Schema.decodeEffect(codec)(row),
  reads: encodedKeys(codec),
});

/**
 * The default columns: the whole state as JSON in `state`, a string (text) or
 * a value (`jsonb`), written with `state` and read with `stored`.
 */
const jsonColumns = <State>(
  state: Schema.Codec<State, unknown>,
  stored: Schema.Codec<State, unknown>,
): Columns<State> => {
  const toText = Schema.fromJsonString(Schema.toCodecJson(state));
  const json = Schema.toCodecJson(stored);
  const row = Schema.Struct({ state: Schema.Union([Schema.fromJsonString(json), json]) });
  return {
    encode: (value) =>
      Effect.map(Effect.orDie(Schema.encodeEffect(toText)(value)), (text) => ({ state: text })),
    decode: (driverRow) =>
      Effect.map(Schema.decodeUnknownEffect(row)(driverRow), ({ state: decoded }) => decoded),
    reads: Option.some(["state"]),
  };
};

/**
 * The `Reactivity` keys a save of `id` invalidates: the aggregate's name,
 * holding the encoded id. Pass them to `sql.reactive` or `Reactivity.query`
 * for a read that refreshes when the instance changes.
 *
 * @example
 * ```ts
 * import { Aggregate, SqlRepository } from "@thomasfosterau/effect-domain";
 * import * as Schema from "effect/Schema";
 *
 * const List = Aggregate.make("List", {
 *   id: Schema.String,
 *   state: Schema.Struct({ title: Schema.String }),
 *   events: [],
 * });
 *
 * SqlRepository.keys(List, "l-1"); // { List: ["l-1"] }
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const keys = <Id>(
  aggregate: { readonly name: string; readonly id: Schema.Codec<Id, string> },
  id: Id,
) => ({
  [aggregate.name]: [Schema.encodeSync(aggregate.id)(id)],
});

/**
 * `aggregate`'s repository on `options.table`, through the `SqlClient` in
 * context.
 *
 * - `load` selects the row by id; no row is absent. It reads the id and
 *   version columns and the state's: `state`, or the keys of
 *   `options.columns`' encoded side when that is a struct (every column
 *   otherwise), so other columns on the table cost nothing. A row that doesn't
 *   decode (with `options.columns`, or as JSON with the aggregate's
 *   `stored` schema), or whose version isn't an integer, fails
 *   `StoredStateInvalid`. A tenant-scoped instance outside
 *   `Tenancy.CurrentTenant` fails `CrossTenantAccess` (`TENANT-001`,
 *   `Aggregate.scopeLoaded`).
 * - `save` without an expected version inserts the row at version `0`
 *   (`INSERT … ON CONFLICT (id) DO NOTHING`); with one, it updates the row
 *   only where the version is still the expected one, setting the next. A
 *   taken id, a moved version or a concurrent writer fails `VersionConflict`
 *   (`AGG-001`).
 * - A write that breaks another named constraint fails `ConstraintViolated`
 *   with the driver's constraint name (`AGG-003`): PostgreSQL's constraint
 *   name; SQLite's `table.column` for a unique one and the CHECK's name.
 * - A save invalidates the instance's {@link keys} on the `Reactivity` in
 *   context, when there is one: the client defers it to the commit, and a
 *   rolled-back save invalidates nothing.
 * - A driver failure is `TransientFailure` when retryable, a defect
 *   otherwise. Every operation requires `InTransaction` and dies outside a
 *   `SqlClient` transaction (`TX-002`).
 *
 * The statements use `ON CONFLICT` and `RETURNING`: PostgreSQL and SQLite
 * (3.35 or later) run them.
 *
 * @example
 * ```ts
 * import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
 * import {
 *   Aggregate,
 *   Decision,
 *   SqlOutbox,
 *   SqlRepository,
 *   SqlTransaction,
 *   Transaction,
 * } from "@thomasfosterau/effect-domain";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as Schema from "effect/Schema";
 * import * as SqlClient from "effect/sql/SqlClient";
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { title: Schema.String }) {}
 * class Open extends Schema.TaggedClass<Open>()("Open", { title: Schema.String }) {}
 *
 * const List = Aggregate.make("List", {
 *   id: Schema.String,
 *   state: Schema.Struct({ title: Schema.String }),
 *   events: [Opened],
 * }).creates(Open, ({ title }) =>
 *   Effect.succeed(Decision.accept({ title }, [new Opened({ title })])),
 * );
 *
 * const program = Effect.gen(function* () {
 *   const sql = yield* SqlClient.SqlClient;
 *   yield* sql`CREATE TABLE lists (id TEXT PRIMARY KEY, version INTEGER NOT NULL, title TEXT NOT NULL)`;
 *   yield* SqlOutbox.createTable();
 *   yield* Transaction.atomically(Aggregate.execute(List, "l-1", new Open({ title: "Groceries" })));
 * });
 *
 * const Live = Layer.mergeAll(
 *   SqlTransaction.layer,
 *   SqlOutbox.layer(),
 *   SqlRepository.layer(List, {
 *     table: "lists",
 *     columns: Schema.Struct({ title: Schema.String }),
 *   }),
 * ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })));
 *
 * Effect.runPromise(program.pipe(Effect.provide(Live)));
 * ```
 *
 * @category layers
 * @since 0.1.0
 */
export const layer = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  options: Options<State>,
): Layer.Layer<Repository.For<Name>, never, SqlClient.SqlClient> => {
  const { table } = options;
  const idColumn = options.idColumn ?? "id";
  const versionColumn = options.versionColumn ?? "version";
  const columns =
    options.columns === undefined
      ? jsonColumns(aggregate.state, aggregate.stored)
      : schemaColumns(options.columns);
  const encode = Schema.encodeSync(aggregate.id);
  const selected = Option.map(columns.reads, (reads) =>
    Array.dedupe([idColumn, versionColumn, ...reads]),
  );
  const port = `${aggregate.name} repository`;
  const versionOf = (row: Row): Effect.Effect<Repository.Version, Schema.SchemaError> =>
    Schema.decodeUnknownEffect(VersionColumn)(row[versionColumn]);
  const invalid = (id: Id) => (error: Schema.SchemaError) =>
    new StoredStateInvalid({
      aggregate: aggregate.name,
      id: encode(id),
      message: error.message,
      cause: error,
    });
  const conflict = (id: Id) => new VersionConflict({ aggregate: aggregate.name, id: encode(id) });

  /** A write's driver failure: a named constraint violation, or whatever `fromSqlError` makes of it. */
  const fromWriteError = (
    id: Id,
    error: SqlError,
  ): Effect.Effect<never, ConstraintViolated | TransientFailure> =>
    Option.match(violationOf(error), {
      onNone: () => fromSqlError(error),
      onSome: ({ constraint, detail }) =>
        Effect.fail(
          new ConstraintViolated({
            aggregate: aggregate.name,
            id: encode(id),
            constraint,
            table: Option.some(table),
            detail,
            cause: error,
          }),
        ),
    });

  return Layer.effect(
    aggregate.Repository,
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient;

      const load = Effect.fn(`${aggregate.name}.load`)(function* (id: Id) {
        const sql = yield* openClient(client, port);
        const projection = Option.match(selected, {
          onNone: () => sql.literal("*"),
          onSome: (names) => sql.csv(Array.map(names, (name) => sql`${sql(name)}`)),
        });
        const rows =
          yield* sql<Row>`SELECT ${projection} FROM ${sql(table)} WHERE ${sql(idColumn)} = ${encode(id)}`.pipe(
            Effect.catch(fromSqlError),
          );
        const loaded = yield* Option.match(Array.head(rows), {
          onNone: () => Effect.succeedNone,
          onSome: (row) =>
            Effect.zipWith(columns.decode(row), versionOf(row), (state, version) =>
              Option.some({ state, version }),
            ).pipe(Effect.mapError(invalid(id))),
        });
        return yield* scopeLoaded(aggregate, id, loaded);
      });

      const save = Effect.fn(`${aggregate.name}.save`)(function* ({
        id,
        expected,
        state,
      }: Repository.Save<Id, State>) {
        const sql = yield* openClient(client, port);
        const key = encode(id);
        const values = yield* columns.encode(state);
        const written = Option.match(expected, {
          onNone: () =>
            sql<Row>`INSERT INTO ${sql(table)} ${sql.insert({
              ...values,
              [idColumn]: key,
              [versionColumn]: 0n,
            })} ON CONFLICT (${sql(idColumn)}) DO NOTHING RETURNING ${sql(versionColumn)}`,
          onSome: (version) =>
            sql<Row>`UPDATE ${sql(table)} SET ${sql.update({
              ...values,
              [versionColumn]: version + 1n,
            })} WHERE ${sql(idColumn)} = ${key} AND ${sql(versionColumn)} = ${version} RETURNING ${sql(versionColumn)}`,
        });
        const rows = yield* written.pipe(
          Effect.catchIf(isSqlError, (error) => fromWriteError(id, error)),
        );
        const saved = yield* Option.match(Array.head(rows), {
          onNone: () => Effect.fail(conflict(id)),
          onSome: (row) => Effect.orDie(versionOf(row)),
        });
        const reactivity = yield* Effect.serviceOption(Reactivity);
        if (Option.isSome(reactivity)) {
          yield* reactivity.value.invalidate(keys(aggregate, id));
        }

        return saved;
      });

      return aggregate.Repository.of({ load, save });
    }),
  );
};
