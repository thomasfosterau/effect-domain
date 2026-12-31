/**
 * What each handler made by `DomainOntology` accepts. Alchemy's prover reads a
 * handler's source, so this is kept beside the handler, not on it.
 */
import type * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import * as Option from "effect/Option";
import type * as Stamp from "../../Stamp.ts";

/** A handler of an Alchemy aggregate's `decide`, known here only by its identity. */
type Handler = AlchemyAggregate.AnyDefinition["decide"][string];

interface Declared {
  /** The root type it was made for. */
  readonly root: string;
  /** The types it accepts. */
  readonly types: ReadonlyArray<string>;
  readonly archiving: Stamp.Commit["archiving"];
  /** The handler that decides for every other type. */
  readonly otherwise: Option.Option<Handler>;
}

const declared = new globalThis.WeakMap<Handler, Declared>();

export const declare = (
  handler: Handler,
  root: string,
  types: ReadonlyArray<string>,
  archiving: Stamp.Commit["archiving"],
  otherwise?: Handler,
): void => {
  declared.set(handler, {
    root,
    types,
    archiving,
    otherwise: Option.fromUndefinedOr(otherwise),
  });
};

export const declarationOf = (handler: Handler): Option.Option<Declared> =>
  Option.fromUndefinedOr(declared.get(handler));

/** Every type `handler` or one it falls back on accepts. */
export const covered = ({ types, otherwise }: Declared): ReadonlyArray<string> => [
  ...types,
  ...Option.match(Option.flatMap(otherwise, declarationOf), { onNone: () => [], onSome: covered }),
];
