import { expectTypeOf } from "vite-plus/test";
import { VersionTree } from "@thomasfosterau/effect-domain";

const tree = VersionTree.define({
  work: { columns: { title: "text" } },
  book: { parent: "work", leaf: { pages: "integer" } },
  edition: { parent: "book", leaf: {} },
  series: {},
  season: { parent: "series", leaf: {} },
});
type S = typeof tree.spec;

// The leaves are the levels that declare `leaf`, even one with children.
expectTypeOf<VersionTree.LeafName<S>>().toEqualTypeOf<"book" | "edition" | "season">();
expectTypeOf<VersionTree.MarkerName<S>>().toEqualTypeOf<"work" | "series">();
expectTypeOf<VersionTree.PathOf<S, "edition">>().toEqualTypeOf<["work", "book", "edition"]>();
expectTypeOf(tree.leaves).toEqualTypeOf<ReadonlyArray<"book" | "edition" | "season">>();

// A parent must name another level of the tree.
// @ts-expect-error: "film" is not a level
VersionTree.define({ work: {}, book: { parent: "film", leaf: {} } });
// @ts-expect-error: a level is not its own parent
VersionTree.define({ book: { parent: "book", leaf: {} } });
