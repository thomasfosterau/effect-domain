/**
 * Versioned content trees: a hierarchy of levels, markers that group leaves
 * and leaves a node can be, whose every change appends a version. This is the
 * model only. An adapter stores it (its tables, views and the chain that
 * writes them) and supplies the column type `C`, which the model never reads.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { DeclarationError } from "./Errors.ts";
import type * as Ontology from "./Ontology.ts";
import type * as Type from "./Type.ts";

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
export type Columns<C = unknown> = Readonly<globalThis.Record<string, C>>;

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
  ? Readonly<globalThis.Record<string, LevelSpec<string, C>>>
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
 * leaf sharing a key or a stored name. Siblings may reuse one, and so may the
 * keyed levels of two leaves on one path.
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
  const entries: Readonly<globalThis.Record<string, LevelSpec<string, C>>> = spec;
  const names = Record.keys(entries);
  /** A level's spec; every name passed is a key of `entries`, checked where a parent is named. */
  const entryOf = (name: string): LevelSpec<string, C> =>
    Option.getOrElse(Record.get(entries, name), () =>
      fail(name, `"${name}" is not a level of this tree`),
    );
  if (Array.isReadonlyArrayEmpty(names)) fail("", "a tree needs at least one level");
  Array.forEach(names, (name) => {
    if (name === "" || isArrayIndex(name)) {
      fail(
        name,
        `level name "${name}" is not allowed: an empty name or an array index loses its order`,
      );
    }
    const parent = entryOf(name).parent;
    if (Predicate.isNotUndefined(parent) && !Record.has(entries, parent)) {
      fail(name, `level "${name}" names parent "${parent}", which is not a level of this tree`);
    }
  });

  const ancestorsOf = (
    name: string,
    current: string,
    trail: ReadonlyArray<string>,
  ): ReadonlyArray<string> => {
    const parent = entryOf(current).parent;
    if (Predicate.isUndefined(parent)) return trail;
    if (parent === name || Array.contains(trail, parent)) {
      fail(name, `the parents of "${name}" form a cycle: ${[name, ...trail, parent].join(" → ")}`);
    }
    return ancestorsOf(name, parent, Array.prepend(trail, parent));
  };
  const ancestorTable = Record.fromEntries(
    Array.map(names, (name) => [name, ancestorsOf(name, name, [])]),
  );
  const ancestors = (name: string): ReadonlyArray<string> =>
    Option.getOrElse(Record.get(ancestorTable, name), () => ancestorsOf(name, name, []));
  const leaves = Array.filter(names, (name): name is LeafName<S> =>
    Predicate.isNotUndefined(entryOf(name).leaf),
  );

  const levels = Array.map(names, (name): Level<C> => {
    const entry = entryOf(name);
    const isLeaf = Predicate.isNotUndefined(entry.leaf);
    const subtreeLeaves = Array.filter(
      leaves,
      (leaf) => leaf === name || Array.contains(ancestors(leaf), name),
    );
    if (!isLeaf && Array.isReadonlyArrayEmpty(subtreeLeaves)) {
      fail(
        name,
        `marker level "${name}" has no leaf below it, so its type CHECK would admit nothing`,
      );
    }
    const keyed = Option.fromUndefinedOr(entry.keyed);
    if (Option.isSome(keyed)) {
      if (!isLeaf) fail(name, `marker level "${name}" declares a keyed level; only a leaf can`);
      if (keyed.value.name === "") fail(name, `leaf "${name}" declares a keyed level with no name`);
      if (Record.isEmptyRecord(keyed.value.columns)) {
        fail(name, `leaf "${name}"'s keyed level "${keyed.value.name}" declares no columns`);
      }
    }
    const columns = { ...entry.columns, ...entry.leaf };
    const factScoped = entry.kind === "fact-scoped";
    if (factScoped && Record.isEmptyRecord(columns)) {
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
  const byName = Record.fromEntries(Array.map(levels, (level) => [level.name, level]));

  // Every leaf's storage joins its whole path and its own keyed level, never an
  // ancestor's, so a field key or stored name appears once among those.
  const pathColumns = (level: string, columns: Columns<C> = {}): ReadonlyArray<PathColumn> =>
    Array.map(Record.toEntries(columns), ([key, column]) => ({
      level,
      key,
      column: columnName(key, column),
    }));
  const unkeyed = (level: string): ReadonlyArray<PathColumn> => {
    const entry = entryOf(level);
    return [...pathColumns(level, entry.columns), ...pathColumns(level, entry.leaf)];
  };
  const own = (level: string): ReadonlyArray<PathColumn> => {
    const { keyed } = entryOf(level);
    return Predicate.isUndefined(keyed)
      ? unkeyed(level)
      : [
          ...unkeyed(level),
          { level, key: keyed.name, column: keyed.name },
          ...pathColumns(level, keyed.columns),
        ];
  };
  Array.forEach(names, (name) =>
    Array.forEach(own(name), ({ key, column }) => {
      if (Array.contains(reserved, key) || Array.contains(reserved, column)) {
        fail(
          name,
          `level "${name}" declares "${key}" (column "${column}"), but ${reserved.join(", ")} are the tree's own`,
        );
      }
    }),
  );
  Array.forEach(leaves, (leaf) => {
    const path = [...Array.flatMap(ancestors(leaf), unkeyed), ...own(leaf)];
    Array.forEach(path, (later, index) =>
      Option.map(
        Array.findFirst(
          Array.take(path, index),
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
      Option.getOrElse(Record.get(byName, name), () =>
        fail(name, `"${name}" is not a level of this tree`),
      ),
  };
};

/**
 * How {@link fromOntology} lays an ontology out as a tree.
 *
 * @category models
 * @since 0.1.0
 */
export interface FromOntologyOptions<C> extends DefineOptions<C> {
  /**
   * The adapter's columns for one type's level, given the fields that level
   * holds: the type's fields less those its tree parent already holds, so
   * its own declared fields, its traits' fields and the fields it inherits
   * through any supertype other than its tree parent.
   */
  readonly columns: (type: Type.Any, fields: Schema.Struct.Fields) => Columns<C>;
  /** Keyed levels (translated columns, say) by type name. */
  readonly keyed?: Readonly<globalThis.Record<string, KeyedSpec<C>>>;
  /** The types whose levels hold each column apart (`kind: "fact-scoped"`). */
  readonly factScoped?: ReadonlyArray<string>;
  /**
   * The tree parent of a type with several supertypes, by type name; it
   * must be one of the type's supertypes. Defaults to the first supertype
   * the type lists.
   */
  readonly parent?: Readonly<globalThis.Record<string, string>>;
}

const treeParent = (
  type: Type.Any,
  chosen: Readonly<globalThis.Record<string, string>>,
): Option.Option<Type.Any> =>
  Option.match(Record.get(chosen, type.name), {
    onNone: () => Array.head(type.supertypes),
    onSome: (name) =>
      Option.orElse(
        Array.findFirst(type.supertypes, (supertype) => supertype.name === name),
        () =>
          fail(
            type.name,
            `"${type.name}" is placed under "${name}", which is not one of its supertypes`,
          ),
      ),
  });

/**
 * Derives a checked tree from an ontology, so an application states its
 * hierarchy once (ADR-0002).
 *
 * Every type becomes a leaf level, since every type can be an instance type,
 * under its tree parent. A type with one supertype sits under it; a type with
 * several sits under the first it lists, or the one `parent` names. The
 * tree is single-parent, so the fields a type inherits through its other
 * supertypes are held at its own level, which `columns` is given with its
 * own fields: each field is stored once on every path. A field a type
 * redeclares to narrow it stays at the level that first holds it.
 *
 * Throws `DeclarationError` for a `parent` that is not one of the type's
 * supertypes, a `keyed` or `factScoped` entry naming no type of the
 * ontology, and anything {@link define} refuses.
 *
 * @example
 * ```ts
 * import { Ontology, Type, VersionTree } from "@thomasfosterau/effect-domain"
 * import * as Record from "effect/Record"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Work = Type.make("Work", { fields: { title: Schema.String } })
 * const Book = Type.make("Book", { supertypes: [Work], fields: { pages: Schema.Number } })
 * const ontology = Ontology.make([Work, Book])
 *
 * const tree = VersionTree.fromOntology(ontology, {
 *   columns: (_type, fields) => Record.map(fields, () => "text"),
 * })
 *
 * deepStrictEqual(tree.leaves, ["Work", "Book"])
 * deepStrictEqual(tree.level("Book").ancestors, ["Work"])
 * deepStrictEqual(tree.level("Book").columns, { pages: "text" })
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const fromOntology = <Types extends Type.Any, C = unknown>(
  ontology: Ontology.Ontology<Types>,
  options: FromOntologyOptions<C>,
): Tree<Readonly<globalThis.Record<string, LevelSpec<string, C>>>, C> => {
  const chosen = options.parent ?? {};
  const keyed = options.keyed ?? {};
  const factScoped = options.factScoped ?? [];
  const names = Array.map(ontology.types, (type) => type.name);
  Array.forEach([...Record.keys(keyed), ...factScoped, ...Record.keys(chosen)], (name) => {
    if (!Array.contains(names, name)) fail(name, `"${name}" is not a type of this ontology`);
  });
  const levels = Array.map(ontology.types, (type): readonly [string, LevelSpec<string, C>] => {
    const parent = treeParent(type, chosen);
    const fields = Record.filter(
      type.fields,
      (_, key) => !Option.exists(parent, (supertype) => Record.has(supertype.fields, key)),
    );
    const level: LevelSpec<string, C> = {
      leaf: {},
      columns: options.columns(type, fields),
      ...(Option.isSome(parent) && { parent: parent.value.name }),
      ...(Record.has(keyed, type.name) && { keyed: keyed[type.name] }),
      ...(Array.contains(factScoped, type.name) && { kind: "fact-scoped" as const }),
    };
    return [type.name, level];
  });
  const spec: Readonly<globalThis.Record<string, LevelSpec<string, C>>> =
    Record.fromEntries(levels);
  return define(spec, options);
};
