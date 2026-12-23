import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Ontology, Type, VersionTree } from "@thomasfosterau/effect-domain";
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

  it("lets a leaf and a leaf below it each keep a keyed level", () => {
    const keyed = { name: "locale", columns: { title: "text" } };
    const tree = VersionTree.define({
      page: { leaf: {}, keyed },
      article: { parent: "page", leaf: {}, keyed },
    });
    expect(tree.leaves).toEqual(["page", "article"]);
    expect(() =>
      VersionTree.define({
        page: { leaf: { title: "text" } },
        article: { parent: "page", leaf: {}, keyed },
      }),
    ).toThrow(/collides/);
  });

  it("refuses malformed declarations", () => {
    // A declaration built at run time is checked by `define` alone.
    const dynamic = Record.fromEntries([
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

describe("VersionTree.fromOntology", () => {
  const Agent = Type.make("Agent", { fields: { name: Schema.String } });
  const Work = Type.make("Work", { fields: { title: Schema.String } });
  const Book = Type.make("Book", { supertypes: [Work], fields: { pages: Schema.Finite } });
  const Report = Type.make("Report", {
    supertypes: [Book, Agent],
    fields: { title: Schema.NonEmptyString, series: Schema.String },
  });
  const ontology = Ontology.make([Agent, Work, Book, Report]);
  const columns = (_type: Type.Any, fields: Schema.Struct.Fields) =>
    Record.map(fields, (_, key) => `${key}_col`);

  it("makes every type a leaf under its first supertype, each field held once per path", () => {
    const tree = VersionTree.fromOntology(ontology, { columns });
    expect(tree.leaves).toEqual(["Agent", "Work", "Book", "Report"]);
    expect(tree.level("Report").ancestors).toEqual(["Work", "Book"]);
    // `name` comes through Agent, which is not on Report's path; the narrowed
    // `title` stays with Work, which first holds it.
    expect(tree.level("Report").columns).toEqual({ name: "name_col", series: "series_col" });
    expect(tree.level("Book").columns).toEqual({ pages: "pages_col" });
    expect(tree.level("Work").subtreeLeaves).toEqual(["Work", "Book", "Report"]);
  });

  it("places a type under the supertype `parent` names", () => {
    const tree = VersionTree.fromOntology(ontology, { columns, parent: { Report: "Agent" } });
    expect(tree.level("Report").ancestors).toEqual(["Agent"]);
    expect(Record.keys(tree.level("Report").columns).toSorted()).toEqual([
      "pages",
      "series",
      "title",
    ]);
  });

  it("passes keyed and fact-scoped levels through", () => {
    const tree = VersionTree.fromOntology(ontology, {
      columns,
      keyed: { Book: { name: "locale", columns: { blurb: "text" } } },
      factScoped: ["Report"],
    });
    expect(Option.map(tree.level("Book").keyed, (keyed) => keyed.name)).toEqual(
      Option.some("locale"),
    );
    expect(tree.level("Report").factScoped).toBe(true);
  });

  it("refuses a parent that is not a supertype, and names that are not types", () => {
    expect(() =>
      VersionTree.fromOntology(ontology, { columns, parent: { Report: "Agent2" } }),
    ).toThrow(DeclarationError);
    expect(() =>
      VersionTree.fromOntology(ontology, { columns, parent: { Book: "Agent" } }),
    ).toThrow(/not one of its supertypes/);
    expect(() => VersionTree.fromOntology(ontology, { columns, factScoped: ["Film"] })).toThrow(
      /not a type of this ontology/,
    );
  });
});
