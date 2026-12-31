/** Dividing an ontology into aggregates by their root types, and declaring an aggregate on a root (`AGG-004`, `TRAIT-*`). */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Decision from "../../Decision.ts";
import { CommandNotApplicable, DeclarationError } from "../../Errors.ts";
import type * as Ontology from "../../Ontology.ts";
import type * as Trait from "../../Trait.ts";
import * as Stamp from "../../Stamp.ts";
import * as Type from "../../Type.ts";
import type {
  Concerns,
  ConstraintRejection,
  DecideContext,
  MembersOf,
  MessageSchema,
  Partition,
  Rooted,
  Tagged,
} from "../../Aggregate.ts";
import {
  creating,
  declaring,
  everything,
  type Handler,
  notApplicable,
  historyKey,
  repositoryKey,
  unreachable,
  updating,
} from "./definition.ts";

/** {@link Partition} with its type parameters erased, as {@link partition} builds it. */
interface Erased {
  readonly ontology: Ontology.Ontology<Type.Any>;
  readonly roots: ReadonlyArray<Type.Any>;
  readonly members: (root: Type.Any) => ReadonlyArray<Type.Any>;
  readonly rootOf: (type: Type.Any) => Option.Option<Type.Any>;
  readonly instance: (root: Type.Any) => Schema.Top;
}

interface Problem {
  readonly type: string;
  readonly message: string;
}

/** The declaration problems of `roots` and `assigned` over `ontology`, in the order found. */
const problemsOf = (
  ontology: Ontology.Ontology<Type.Any>,
  roots: ReadonlyArray<Type.Any>,
  assigned: Record.ReadonlyRecord<string, Type.Any>,
): ReadonlyArray<Problem> => [
  ...Array.flatMap(roots, (root) =>
    Array.contains(ontology.types, root)
      ? []
      : [{ type: root.name, message: `the root ${root.name} is not in the ontology` }],
  ),
  ...Array.flatMap(roots, (root) =>
    Array.map(
      Array.filter(roots, (other) => other !== root && Type.isSubtypeOf(root, other)),
      (other) => ({
        type: root.name,
        message: `the root ${root.name} is in ${other.name}'s extent; declare one aggregate on ${other.name}`,
      }),
    ),
  ),
  ...Array.flatMap(Record.toEntries(assigned), ([name, root]) =>
    Option.match(ontology.get(name), {
      onNone: () => [
        { type: name, message: `${name} is assigned to ${root.name} but is not in the ontology` },
      ],
      onSome: (type) =>
        Type.isSubtypeOf(type, root)
          ? []
          : [
              {
                type: name,
                message: `${name} is assigned to ${root.name} but does not descend from it`,
              },
            ],
    }),
  ),
];

/**
 * The root whose aggregate `type` belongs to, or the problem that leaves it
 * unplaced: a type reaching several roots takes its own assignment, else the
 * one every assigned supertype of it names.
 */
const placement = (
  type: Type.Any,
  roots: ReadonlyArray<Type.Any>,
  assigned: Record.ReadonlyRecord<string, Type.Any>,
): Result.Result<Option.Option<Type.Any>, Problem> => {
  const candidates = Array.filter(roots, (root) => Type.isSubtypeOf(type, root));
  if (candidates.length <= 1) {
    return Result.succeed(Array.head(candidates));
  }
  const inherited = Array.dedupe(
    Array.getSomes(
      Array.map(
        Array.filter(type.ancestors, (name) => name !== type.name),
        (name) => Record.get(assigned, name),
      ),
    ),
  );
  return Option.match(
    Option.orElse(Record.get(assigned, type.name), () =>
      inherited.length === 1 ? Array.head(inherited) : Option.none(),
    ),
    {
      onSome: (root) => Result.succeed(Option.some(root)),
      onNone: () =>
        Result.fail({
          type: type.name,
          message: `${type.name} reaches the roots ${Array.map(candidates, (root) => root.name).join(" and ")}; assign it to one`,
        }),
    },
  );
};

export function partition<
  Types extends Type.Any,
  const Roots extends ReadonlyArray<Types>,
  const Assign extends { readonly [K in Types["name"]]?: Roots[number] },
>(
  ontology: Ontology.Ontology<Types>,
  options: { readonly roots: Roots; readonly assign?: Assign },
): Partition<Types, Roots[number], Assign>;
export function partition(
  ontology: Ontology.Ontology<Type.Any>,
  options: {
    readonly roots: ReadonlyArray<Type.Any>;
    readonly assign?: Partial<Record.ReadonlyRecord<string, Type.Any>>;
  },
): Erased {
  const { roots } = options;
  const assigned = Record.getSomes(Record.map(options.assign ?? {}, Option.fromUndefinedOr));
  const placed = Array.map(ontology.types, (type) =>
    Result.map(placement(type, roots, assigned), (root) => [type, root] as const),
  );
  const [resolved, unplaced] = Array.partition(placed, (result) => result);
  const problem = Array.head([...problemsOf(ontology, roots, assigned), ...unplaced]);
  if (Option.isSome(problem)) {
    throw new DeclarationError(problem.value);
  }
  const members = (root: Type.Any) =>
    Array.filterMap(resolved, ([type, owner]) =>
      Option.contains(owner, root) ? Result.succeed(type) : Result.failVoid,
    );
  // One schema per root, so that two aggregates over it can be told to share their state.
  const instances = Array.map(
    roots,
    (root) => [root, Schema.Union(Array.map(members(root), (type) => type.instance))] as const,
  );
  return {
    ontology,
    roots,
    members,
    rootOf: (type) =>
      Option.flatMap(
        Array.findFirst(resolved, ([candidate]) => candidate === type),
        ([, owner]) => owner,
      ),
    instance: (root) =>
      Option.match(
        Array.findFirst(instances, ([candidate]) => candidate === root),
        { onNone: () => Schema.Never, onSome: ([, instance]) => instance },
      ),
  };
}

/** The instances of `Members` in `T`'s extent. */
export type InExtent<Members extends Type.Any, T extends Type.Any> = Type.Instance<
  Ontology.ExtentOf<Members, T>
>;

/** Whether `instance`'s instance type is in `type`'s extent, among `members`. */
const inExtentOf =
  <Members extends Type.Any, T extends Type.Any>(members: ReadonlyArray<Members>, type: T) =>
  (instance: Type.Instance<Members>): instance is Type.Instance<Members> & InExtent<Members, T> =>
    Array.some(
      members,
      (member) => member.name === instance.type && Type.isSubtypeOf(member, type),
    );

const buildRooted = <
  Root extends Type.Any,
  Members extends Type.Any,
  Id,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  definition: Pick<
    Rooted<Root, Members, Id, Event, Command, Rejection>,
    | "name"
    | "id"
    | "state"
    | "stored"
    | "events"
    | "Repository"
    | "History"
    | "instanceType"
    | "concerns"
    | "root"
    | "members"
  >,
  commands: ReadonlyArray<Schema.Top>,
  handlers: ReadonlyArray<Handler<Id, Type.Instance<Members>, Event, Rejection>>,
  constraints: Record.ReadonlyRecord<
    string,
    ConstraintRejection<Id, Type.Instance<Members>, Rejection>
  >,
): Rooted<Root, Members, Id, Event, Command, Rejection> => ({
  ...definition,
  commands,
  handlers,
  constraints,
  creates: (command, decide) =>
    buildRooted<
      Root,
      Members,
      Id,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(
      definition,
      declaring(commands, command),
      [...handlers, creating(command, decide)],
      constraints,
    ),
  handles: (command, decide) =>
    buildRooted<
      Root,
      Members,
      Id,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(
      definition,
      declaring(commands, command),
      [
        ...handlers,
        updating(Option.some(definition.root), command, everything, decide, unreachable),
      ],
      constraints,
    ),
  on: (type) => {
    if (!Array.contains(definition.members, type)) {
      throw new DeclarationError({
        type: type.name,
        message: `${type.name} is not in ${definition.name}'s aggregate, so it cannot declare its commands`,
      });
    }
    return {
      handles: (command, decide) =>
        buildRooted<
          Root,
          Members,
          Id,
          Event,
          Command | (typeof command)["Type"],
          Rejection | Effect.Error<ReturnType<typeof decide>> | CommandNotApplicable
        >(
          definition,
          declaring(commands, command),
          [
            ...handlers,
            updating(
              Option.some(type),
              command,
              inExtentOf(definition.members, type),
              decide,
              notApplicable,
            ),
          ],
          constraints,
        ),
    };
  },
  onConstraint: <Rejects>(
    constraint: string,
    reject: ConstraintRejection<Id, Type.Instance<Members>, Rejects>,
  ) =>
    buildRooted<Root, Members, Id, Event, Command, Rejection | Rejects>(
      definition,
      commands,
      handlers,
      { ...constraints, [constraint]: reject },
    ),
});

export function forRoot<
  Types extends Type.Any,
  Roots extends Types,
  Assign,
  const Root extends Roots,
  Id,
  const Events extends ReadonlyArray<MessageSchema<Tagged>>,
>(
  root: Root,
  options: {
    readonly partition: Partition<Types, Roots, Assign>;
    readonly id: Schema.Codec<Id, string>;
    /** How a stored instance decodes, upgrading older shapes (see {@link make}). Default the state. */
    readonly stored?: Schema.Codec<Type.Instance<MembersOf<Types, Root, Assign>>, unknown>;
    readonly events: Events;
  },
): Rooted<
  Root,
  MembersOf<Types, Root, Assign>,
  Id,
  Events[number]["Type"] | Trait.EventOf<TraitsOf<MembersOf<Types, Root, Assign>>>,
  Trait.CommandOf<TraitsOf<MembersOf<Types, Root, Assign>>>,
  TraitRejectionOf<TraitsOf<MembersOf<Types, Root, Assign>>>
>;
export function forRoot(
  root: Type.Any,
  options: ErasedOptions,
): Rooted<Type.Any, Type.Any, unknown, Tagged, Tagged, unknown> {
  const { traits, ...definition } = rootedOn(root, options);
  const included = traitHandlers(definition.members);
  return buildRooted(
    {
      ...definition,
      events: Array.dedupe([...options.events, ...Array.flatMap(traits, (trait) => trait.events)]),
    },
    Array.dedupe(Array.map(included, ({ command }) => command)),
    Array.map(included, ({ handler }) => handler),
    {},
  );
}

/** {@link forRoot}'s options, with their types erased. */
interface ErasedOptions {
  readonly partition: Partition<Type.Any, Type.Any, unknown>;
  readonly id: Schema.Codec<unknown, string>;
  readonly stored?: Schema.Codec<Type.Instance<Type.Any>, unknown>;
  readonly events: ReadonlyArray<MessageSchema<Tagged>>;
}

/** What an aggregate on `root` is, before its commands. */
const rootedOn = (root: Type.Any, options: ErasedOptions) => {
  const { partition: divided, id, events } = options;
  if (!Array.contains(divided.roots, root)) {
    throw new DeclarationError({
      type: root.name,
      message: `${root.name} is not one of the partition's roots`,
    });
  }
  const members = divided.members(root);
  const typeOf = (instance: Type.Instance<Type.Any>): Type.Any =>
    Option.getOrElse(
      Array.findFirst(divided.ontology.types, (type) => type.name === instance.type),
      () => root,
    );
  const state = divided.instance(root);
  const concerns: Concerns<Type.Instance<Type.Any>> = {
    tenantOf: (instance) => Stamp.tenantOf(typeOf(instance), instance.fields),
    isArchived: (instance) => Stamp.isArchived(typeOf(instance), instance.fields),
    stamp: (next, previous, commit) => Stamp.apply(typeOf(next), next, previous, commit),
  };
  return {
    name: root.name,
    id,
    state,
    stored: options.stored ?? state,
    events,
    Repository: repositoryKey<string, unknown, Type.Instance<Type.Any>>(root.name),
    History: historyKey<string, unknown, Type.Instance<Type.Any>>(root.name),
    instanceType: Option.some(typeOf),
    concerns: Option.some(concerns),
    root,
    members,
    traits: Array.dedupe(Array.flatMap(members, (member) => member.traits)),
  };
};

/**
 * An aggregate on `root` whose `commands` are all decided elsewhere, by
 * `decide`, which also says what each does to the archive stamp.
 */
export const decidedBy = (
  root: Type.Any,
  options: ErasedOptions,
  commands: ReadonlyArray<Schema.Top>,
  decide: Handler<unknown, Type.Instance<Type.Any>, Tagged, unknown>["decide"],
  archiving: NonNullable<Concerns<Type.Instance<Type.Any>>["archiving"]>,
): Rooted<Type.Any, Type.Any, unknown, Tagged, Tagged, unknown> => {
  const { traits: _, ...definition } = rootedOn(root, options);
  const handler: Handler<unknown, Type.Instance<Type.Any>, Tagged, unknown> = {
    accepts: (command) => Array.some(commands, (each) => Schema.is(each)(command)),
    on: Option.none(),
    fromTrait: false,
    decide,
    inapplicable: unreachable,
  };
  return buildRooted(
    {
      ...definition,
      concerns: Option.map(definition.concerns, (concerns) => ({ ...concerns, archiving })),
    },
    commands,
    [handler],
    {},
  );
};

/** The traits the types `Members` include. */
type TraitsOf<Members extends Type.Any> = Members["traits"][number];

/** A trait's rejections, and `CommandNotApplicable` for an instance outside its including type. */
type TraitRejectionOf<Traits> = [Traits] extends [never]
  ? never
  : Trait.RejectionOf<Traits> | CommandNotApplicable;

/**
 * The handlers the traits of `members` give them: each registered on the
 * member nearest the root that includes it, which its subtypes then inherit.
 * A trait's handler keeps only the trait's fields (and the statements) of the
 * state it returns.
 */
const traitHandlers = (
  members: ReadonlyArray<Type.Any>,
): ReadonlyArray<{
  readonly command: MessageSchema<Tagged>;
  readonly handler: Handler<unknown, Type.Instance<Type.Any>, Tagged, Tagged>;
}> =>
  Array.flatMap(members, (member) =>
    Array.flatMap(
      Array.filter(
        member.traits,
        (trait: Trait.Any) =>
          !Array.some(
            members,
            (other) =>
              other !== member &&
              Type.isSubtypeOf(member, other) &&
              Array.contains(other.traits, trait),
          ),
      ),
      (trait: Trait.Any) =>
        Array.map(trait.handlers, (traitHandler: Trait.Handler) => ({
          command: traitHandler.command,
          handler: {
            ...updating(
              Option.some(member),
              traitHandler.command,
              inExtentOf(members, member),
              (
                instance: Type.Instance<Type.Any>,
                command: Tagged,
                context: DecideContext<unknown>,
              ) =>
                Effect.map(
                  traitHandler.decide(instance, command, context),
                  (decision): Decision.Decision<Type.Instance<Type.Any>, Tagged> =>
                    Decision.isUnchanged(decision)
                      ? decision
                      : Decision.accept(
                          keepTraitFields(trait, instance, decision.state),
                          decision.events,
                        ),
                ),
              notApplicable,
            ),
            fromTrait: true,
          },
        })),
    ),
  );

/** `instance` with `trait`'s fields and the statements taken from `next`. */
export const keepTraitFields = (
  trait: Trait.Any,
  instance: Type.Instance<Type.Any>,
  next: Trait.Including<Schema.Struct.Fields>,
): Type.Instance<Type.Any> => ({
  ...instance,
  fields: {
    ...Record.filter(instance.fields, (_, field) => !Record.has(trait.fields, field)),
    ...Record.filter(next.fields, (_, field) => Record.has(trait.fields, field)),
  },
  statements: next.statements,
});
