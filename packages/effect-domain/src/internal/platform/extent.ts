/**
 * What `DomainOntology.on` asks of the ontology. Alchemy's prover does not look
 * inside these exported functions, so what it reads must only call them.
 */
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Aggregate from "../../Aggregate.ts";
import { DeclarationError } from "../../Errors.ts";
import type * as FieldRole from "../../FieldRole.ts";
import type * as OpenStatement from "../../OpenStatement.ts";
import * as Stamp from "../../Stamp.ts";
import type * as Type from "../../Type.ts";

export type AnyPartition = Aggregate.Partition<Type.Any, Type.Any, unknown>;
type AnyInstance = Type.Instance<Type.Any>;

export interface AnyDraft {
  readonly type: string;
  readonly fields: FieldRole.Values;
  readonly statements?: OpenStatement.Statements;
}

/** The root named `name`. Throws `DeclarationError` when there is none. */
export const rootOf = (partition: AnyPartition, name: string): Type.Any =>
  Option.getOrThrowWith(
    Array.findFirst(partition.roots, (root) => root.name === name),
    () =>
      new DeclarationError({
        type: name,
        message: `${name} is not one of the partition's roots`,
      }),
  );

/** The names of the types in the aggregate on `root`. */
export const namesOf = (partition: AnyPartition, root: string): ReadonlyArray<string> =>
  Array.map(partition.members(rootOf(partition, root)), ({ name }) => name);

export const instanceOf = (
  partition: AnyPartition,
  root: string,
): Schema.Codec<AnyInstance, unknown> => partition.instance(rootOf(partition, root));

/** What a stamped field holds between the event that makes an instance and the commit. */
const placeholder = (kind: Stamp.Kind, at: DateTime.Utc): FieldRole.Values[string] =>
  Match.value(kind).pipe(
    Match.when("tenant", () => ""),
    Match.whenOr("createdAt", "updatedAt", () => at),
    Match.whenOr("createdBy", "updatedBy", "archivedAt", () => Option.none()),
    Match.exhaustive,
  );

/** The stamped fields of the type named `type`, before a commit fills them. */
const unstamped = ({ ontology }: AnyPartition, type: string, at: DateTime.Utc): FieldRole.Values =>
  Option.match(ontology.get(type), {
    onNone: () => Record.empty(),
    onSome: ({ fields }) =>
      Record.getSomes(
        Record.map(fields, (schema) =>
          Option.map(Stamp.kindOf(schema), (kind) => placeholder(kind, at)),
        ),
      ),
  });

/** A new instance from `draft`, made at `at`. */
export const created = (
  partition: AnyPartition,
  { type, fields, statements }: AnyDraft,
  at: DateTime.Utc,
): AnyInstance => ({
  type,
  fields: { ...fields, ...unstamped(partition, type, at) },
  statements: statements ?? [],
});

/** `instance` as one of its subtype `to`, with the fields `added`. */
export const refined = (
  partition: AnyPartition,
  instance: AnyInstance,
  to: string,
  added: FieldRole.Values,
  at: DateTime.Utc,
): AnyInstance => ({
  ...instance,
  type: to,
  fields: { ...unstamped(partition, to, at), ...instance.fields, ...added },
});
