import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import { VersionTree } from "@thomasfosterau/effect-domain";
import { DeclarationError } from "@thomasfosterau/effect-domain/Errors";

describe("VersionTree.define", () => {
  it("derives each level's path, subtree leaves and columns", () => {
    const tree = VersionTree.define({
      work: { columns: { title: "text" } },
      book: {
        parent: "work",
        leaf: { pages: "integer" },
        keyed: { name: "locale", columns: { blurb: "text" } },
      },
      edition: { parent: "book", leaf: { isbn: "text" }, kind: "fact-scoped" },
      film: { parent: "work", leaf: {} },
    });
    expect(tree.leaves).toEqual(["book", "edition", "film"]);
    const work = tree.level("work");
    expect(work.isLeaf).toBe(false);
    expect(work.parent).toEqual(Option.none());
    expect(work.subtreeLeaves).toEqual(["book", "edition", "film"]);
    const edition = tree.level("edition");
    expect(edition.ancestors).toEqual(["work", "book"]);
    expect(edition.parent).toEqual(Option.some("book"));
    expect(edition.factScoped).toBe(true);
    expect(edition.columns).toEqual({ isbn: "text" });
    expect(tree.level("book").subtreeLeaves).toEqual(["book", "edition"]);
    expect(Option.map(tree.level("book").keyed, (keyed) => keyed.name)).toEqual(
      Option.some("locale"),
    );
  });

  it("lets siblings reuse a field, but not two levels on one path", () => {
    expect(() =>
      VersionTree.define({
        work: {},
        book: { parent: "work", leaf: { length: "integer" } },
        film: { parent: "work", leaf: { length: "integer" } },
      }),
    ).not.toThrow();
    expect(() =>
      VersionTree.define({
        work: { columns: { title: "text" } },
        book: { parent: "work", leaf: { title: "text" } },
      }),
    ).toThrow(/collides/);
  });

  it("checks stored names with the adapter's columnName", () => {
    const declare = () =>
      VersionTree.define(
        {
          work: { columns: { title: { name: "label" } } },
          book: { parent: "work", leaf: { label: {} } },
        },
        { columnName: (key, column: { readonly name?: string }) => column.name ?? key },
      );
    expect(declare).toThrow(/column "label".*collides/);
  });

  it("refuses malformed declarations", () => {
    // A declaration built at run time is checked by `define` alone.
    const dynamic = R.fromEntries([
      ["a", { leaf: {} }],
      ["b", { parent: "c", leaf: {} }],
    ]);
    expect(() => VersionTree.define({})).toThrow(/at least one level/);
    expect(() => VersionTree.define({ "0": { leaf: {} } })).toThrow(/array index/);
    expect(() => VersionTree.define(dynamic)).toThrow(/not a level/);
    expect(() => VersionTree.define({ a: { parent: "b", leaf: {} }, b: { parent: "a" } })).toThrow(
      /cycle: a → b → a/,
    );
    expect(() => VersionTree.define({ a: {} })).toThrow(/no leaf below/);
    expect(() =>
      VersionTree.define({
        a: { keyed: { name: "locale", columns: { x: 1 } } },
        b: { parent: "a", leaf: {} },
      }),
    ).toThrow(/only a leaf can/);
    expect(() =>
      VersionTree.define({ a: { leaf: {}, keyed: { name: "", columns: { x: 1 } } } }),
    ).toThrow(/no name/);
    expect(() =>
      VersionTree.define({ a: { leaf: {}, keyed: { name: "locale", columns: {} } } }),
    ).toThrow(/declares no columns$/);
    expect(() => VersionTree.define({ a: { leaf: {}, kind: "fact-scoped" } })).toThrow(
      /no columns to keep/,
    );
    expect(() => VersionTree.define({ a: { leaf: { version: 1 } } })).toThrow(/tree's own/);
  });

  it("refuses a level name it does not have", () => {
    const tree = VersionTree.define({ a: { leaf: {} } });
    expect(() => tree.level("b")).toThrow(
      new DeclarationError({ type: "b", message: '"b" is not a level of this tree' }),
    );
  });
});
