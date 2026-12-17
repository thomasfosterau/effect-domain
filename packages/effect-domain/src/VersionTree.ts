/**
 * Versioned content trees: a hierarchy of levels, markers that group leaves
 * and leaves a node can be, whose every change appends a version. This is the
 * model only. An adapter stores it (its tables, views and the chain that
 * writes them) and supplies the column type `C`, which the model never reads.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import { DeclarationError } from "./Errors.ts";

/**
 * What a version records: the node's creation, an edit, or its tombstone.
 * A node's head action is its only liveness state.
 *
 * @category schemas
 * @since 0.1.0
 */
export const VersionAction = Schema.Literals(["create", "update", "delete"]);

/**
 * @category models
 * @since 0.1.0
 */
export type VersionAction = typeof VersionAction.Type;

/**
 * The values of `VersionAction`, in the order a backend's CHECK lists them.
 *
 * @category constants
 * @since 0.1.0
 */
export const versionActions: ReadonlyArray<VersionAction> = VersionAction.literals;

/**
 * The field keys and column names a tree's own bookkeeping takes; no level
 * may declare them.
 *
 * @category constants
 * @since 0.1.0
 */
export const reserved: ReadonlyArray<string> = ["id", "version", "action", "type"];

/**
 * An adapter's columns keyed by field.
 *
 * @category models
 * @since 0.1.0
 */
export type Columns<C = unknown> = Readonly<Record<string, C>>;

/**
 * A leaf's keyed level: columns held once per `(id, version, key)` rather
 * than once per version, such as translated columns keyed by locale.
 *
 * @category models
 * @since 0.1.0
 */
export interface KeyedSpec<C = unknown> {
  /** The key's field name (`locale`). */
  readonly name: string;
  /** The keyed columns. */
  readonly columns: Columns<C>;
}

/**
 * One level of a tree, as declared.
 *
 * @category models
 * @since 0.1.0
 */
export interface LevelSpec<Parent extends string = string, C = unknown> {
  /** The parent level. Absent: a branch root. */
  readonly parent?: Parent;
  /** This level's columns, part of every leaf below it. */
  readonly columns?: Columns<C>;
  /**
   * Present (even `{}`): the level is a leaf, a `type` a node can have, and
   * these are its own columns. Absent: a marker, grouping the leaves below it.
   */
  readonly leaf?: Columns<C>;
  /** A leaf's keyed level. */
  readonly keyed?: KeyedSpec<C>;
  /**
   * `"fact-scoped"`: each of the level's own columns is held apart, only at
   * the versions that give it a value, and reads as absent at the others.
   */
  readonly kind?: "fact-scoped";
}

/**
 * A declaration whose every `parent` names another of its levels. A
 * declaration built at run time, keyed by `string`, is checked by
 * {@link define} alone.
 *
 * @category models
 * @since 0.1.0
 */
export type Spec<S, C = unknown> = string extends keyof S
  ? Readonly<Record<string, LevelSpec<string, C>>>
  : { readonly [K in keyof S]: LevelSpec<Exclude<keyof S & string, K>, C> };

/**
 * The leaf levels of a declaration: the values a node's `type` takes.
 *
 * @category type-level
 * @since 0.1.0
 */
export type LeafName<S> = {
  readonly [K in keyof S]: S[K] extends { readonly leaf: object } ? K : never;
}[keyof S] &
  string;

/**
 * The marker (non-leaf) levels of a declaration.
 *
 * @category type-level
 * @since 0.1.0
 */
export type MarkerName<S> = Exclude<keyof S & string, LeafName<S>>;

/**
 * Level `K`'s path from its branch root down to itself.
 *
 * @category type-level
 * @since 0.1.0
 */
export type PathOf<S, K> = K extends keyof S
  ? S[K] extends { readonly parent: infer Parent extends keyof S }
    ? [...PathOf<S, Parent>, K]
    : [K]
  : [];

/**
 * One level, as {@link define} derives it.
 *
 * @category models
 * @since 0.1.0
 */
export interface Level<C = unknown> {
  readonly name: string;
  readonly parent: Option.Option<string>;
  /** Every ancestor, branch root first. */
  readonly ancestors: ReadonlyArray<string>;
  /** Whether the level is a leaf (it may still have children). */
  readonly isLeaf: boolean;
  /** The leaves of the level's subtree, itself included when it is one: the types it admits. */
  readonly subtreeLeaves: ReadonlyArray<string>;
  /** The level's columns, then its leaf columns. */
  readonly columns: Columns<C>;
  readonly keyed: Option.Option<KeyedSpec<C>>;
  /** Whether the level holds each of its own columns apart (`kind: "fact-scoped"`). */
  readonly factScoped: boolean;
}

/**
 * A checked tree.
 *
 * @category models
 * @since 0.1.0
 */
export interface Tree<S, C = unknown> {
  /** The declaration as written. */
  readonly spec: S;
  /** Every level, in declaration order. */
  readonly levels: ReadonlyArray<Level<C>>;
  /** The leaf names, in declaration order. */
  readonly leaves: ReadonlyArray<LeafName<S>>;
  /** A level by name; throws `DeclarationError` for a name that is not one. */
  readonly level: (name: string) => Level<C>;
}

/**
 * How {@link define} reads an adapter's columns.
 *
 * @category models
 * @since 0.1.0
 */
export interface DefineOptions<C> {
  /**
   * The name a column is stored under, when the adapter lets a column rename
   * its field. Two columns on one path may share neither a field key nor a
   * stored name. Defaults to the field key.
   */
  readonly columnName?: (key: string, column: C) => string;
}

const fail = (type: string, message: string): never => {
  throw new DeclarationError({ type, message });
};

const isArrayIndex = (name: string): boolean => /^(?:0|[1-9]\d*)$/.test(name);

interface PathColumn {
  readonly level: string;
  readonly key: string;
  readonly column: string;
}

/**
 * Checks a tree and derives its levels.
 *
 * Throws `DeclarationError`, at module load, for an empty tree, a level name
 * that is empty or an array index, a parent that is no level or forms a
 * cycle, a marker with no leaf below it, a keyed level on a marker or with no
 * name or columns, a fact-scoped level with no columns, a field taking a
 * {@link reserved} name, or two fields on one path from a branch root to a
 * leaf sharing a key or a stored name. Siblings may reuse one.
 *
 * @example
 * ```ts
 * import { VersionTree } from "@thomasfosterau/effect-domain"
 *
 * const tree = VersionTree.define({
 *   work: { columns: { title: "text" } },
 *   book: { parent: "work", leaf: { pages: "integer" } },
 *   film: { parent: "work", leaf: { minutes: "integer" } },
 * })
 *
 * console.log(tree.leaves) // ["book", "film"]
 * console.log(tree.level("book").ancestors) // ["work"]
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const define = <const S extends Spec<S, C>, C = unknown>(
  spec: S,
  options: DefineOptions<C> = {},
): Tree<S, C> => {
  const columnName = options.columnName ?? ((key: string) => key);
  const entries: Readonly<Record<string, LevelSpec<string, C>>> = spec;
  const names = R.keys(entries);
  /** A level's spec; every name passed is a key of `entries`, checked where a parent is named. */
  const entryOf = (name: string): LevelSpec<string, C> =>
    Option.getOrElse(R.get(entries, name), () =>
      fail(name, `"${name}" is not a level of this tree`),
    );
  if (Arr.isReadonlyArrayEmpty(names)) fail("", "a tree needs at least one level");
  Arr.forEach(names, (name) => {
    if (name === "" || isArrayIndex(name)) {
      fail(
        name,
        `level name "${name}" is not allowed: an empty name or an array index loses its order`,
      );
    }
    const parent = entryOf(name).parent;
    if (P.isNotUndefined(parent) && !R.has(entries, parent)) {
      fail(name, `level "${name}" names parent "${parent}", which is not a level of this tree`);
    }
  });

  const ancestorsOf = (
    name: string,
    current: string,
    trail: ReadonlyArray<string>,
  ): ReadonlyArray<string> => {
    const parent = entryOf(current).parent;
    if (P.isUndefined(parent)) return trail;
    if (parent === name || Arr.contains(trail, parent)) {
      fail(name, `the parents of "${name}" form a cycle: ${[name, ...trail, parent].join(" → ")}`);
    }
    return ancestorsOf(name, parent, Arr.prepend(trail, parent));
  };
  const ancestorTable = R.fromEntries(
    Arr.map(names, (name) => [name, ancestorsOf(name, name, [])]),
  );
  const ancestors = (name: string): ReadonlyArray<string> =>
    Option.getOrElse(R.get(ancestorTable, name), () => ancestorsOf(name, name, []));
  const leaves = Arr.filter(names, (name): name is LeafName<S> =>
    P.isNotUndefined(entryOf(name).leaf),
  );

  const levels = Arr.map(names, (name): Level<C> => {
    const entry = entryOf(name);
    const isLeaf = P.isNotUndefined(entry.leaf);
    const subtreeLeaves = Arr.filter(
      leaves,
      (leaf) => leaf === name || Arr.contains(ancestors(leaf), name),
    );
    if (!isLeaf && Arr.isReadonlyArrayEmpty(subtreeLeaves)) {
      fail(
        name,
        `marker level "${name}" has no leaf below it, so its type CHECK would admit nothing`,
      );
    }
    const keyed = Option.fromUndefinedOr(entry.keyed);
    if (Option.isSome(keyed)) {
      if (!isLeaf) fail(name, `marker level "${name}" declares a keyed level; only a leaf can`);
      if (keyed.value.name === "") fail(name, `leaf "${name}" declares a keyed level with no name`);
      if (R.isEmptyRecord(keyed.value.columns)) {
        fail(name, `leaf "${name}"'s keyed level "${keyed.value.name}" declares no columns`);
      }
    }
    const columns = { ...entry.columns, ...entry.leaf };
    const factScoped = entry.kind === "fact-scoped";
    if (factScoped && R.isEmptyRecord(columns)) {
      fail(name, `fact-scoped level "${name}" declares no columns to keep in fact tables`);
    }
    return {
      name,
      parent: Option.fromUndefinedOr(entry.parent),
      ancestors: ancestors(name),
      isLeaf,
      subtreeLeaves,
      columns,
      keyed,
      factScoped,
    };
  });
  const byName = R.fromEntries(Arr.map(levels, (level) => [level.name, level]));

  // Every leaf's storage joins its whole path, so a field key or stored name
  // appears once per path.
  const own = (level: string): ReadonlyArray<PathColumn> => {
    const entry = entryOf(level);
    const of = (columns: Columns<C> = {}): ReadonlyArray<PathColumn> =>
      Arr.map(R.toEntries(columns), ([key, column]) => ({
        level,
        key,
        column: columnName(key, column),
      }));
    return [
      ...of(entry.columns),
      ...of(entry.leaf),
      ...(P.isNotUndefined(entry.keyed)
        ? [{ level, key: entry.keyed.name, column: entry.keyed.name }, ...of(entry.keyed.columns)]
        : []),
    ];
  };
  Arr.forEach(names, (name) =>
    Arr.forEach(own(name), ({ key, column }) => {
      if (Arr.contains(reserved, key) || Arr.contains(reserved, column)) {
        fail(
          name,
          `level "${name}" declares "${key}" (column "${column}"), but ${reserved.join(", ")} are the tree's own`,
        );
      }
    }),
  );
  Arr.forEach(leaves, (leaf) => {
    const path = Arr.flatMap([...ancestors(leaf), leaf], own);
    Arr.forEach(path, (later, i) =>
      Option.map(
        Arr.findFirst(
          Arr.take(path, i),
          (earlier) => earlier.key === later.key || earlier.column === later.column,
        ),
        (earlier) =>
          fail(
            later.level,
            `"${later.key}" (column "${later.column}") on level "${later.level}" collides with "${earlier.key}" (column "${earlier.column}") on level "${earlier.level}"; both reach leaf "${leaf}"`,
          ),
      ),
    );
  });

  return {
    spec,
    levels,
    leaves,
    level: (name) =>
      Option.getOrElse(R.get(byName, name), () =>
        fail(name, `"${name}" is not a level of this tree`),
      ),
  };
};
