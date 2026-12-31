/** Compile-time checks of what an ontology's helpers accept and what they make. */
import type * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import type {
  AggregateNotFound,
  CommandNotApplicable,
} from "@thomasfosterau/effect-domain/DomainErrors";
import * as DomainOntology from "@thomasfosterau/effect-domain/DomainOntology";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import type * as Type from "@thomasfosterau/effect-domain/Type";
import * as Effect from "effect/Effect";
import { expectTypeOf } from "vite-plus/test";
import type { Works } from "./DomainOntology.suite.ts";
import * as Shelf from "./fixtures/Shelf.ts";

const works = DomainOntology.on("Work", { partition: Shelf.partition });

// A root is named, not any type.
// @ts-expect-error Book is not a root of the partition
DomainOntology.on("Book", { partition: Shelf.partition });

// A handler sees only the types it names, and refuses the others.
const some = works.handles(["Book"], ({ fields }) => fields.isbn);
expectTypeOf<ReturnType<typeof some>>().toEqualTypeOf<
  string | AggregateNotFound | CommandNotApplicable
>();
const every = works.handles(["Work", "Book"], ({ fields }) => fields.title);
expectTypeOf<ReturnType<typeof every>>().toEqualTypeOf<string | AggregateNotFound>();
const both = works.handles(["Work"], () => 1, some);
expectTypeOf<ReturnType<typeof both>>().toEqualTypeOf<number | string | AggregateNotFound>();
// @ts-expect-error not a type of the aggregate
works.handles(["Poem"], () => []);

// An event gives every field but the stamps.
works.created(() => ({ type: "Work", fields: { title: "Emma" } }));
// @ts-expect-error a Book has an isbn
works.created(() => ({ type: "Book", fields: { title: "Emma", stars: 0 } }));
// @ts-expect-error a refinement gives the subtype's fields
works.refined(["Work"], "Book", () => ({ isbn: "978" }));

// A trait's handlers are for the types that include it.
// @ts-expect-error Work does not include the trait
works.trait(Shelf.Starrable, ["Work"]);

// The kernel's side is the rooted aggregate the adapters take.
type Instance = Type.Instance<typeof Shelf.Work> | Type.Instance<typeof Shelf.Book>;
expectTypeOf<(typeof Works)["state"]["Type"]>().toEqualTypeOf<Instance>();
expectTypeOf<Aggregate.CommandOf<typeof Works>["_tag"]>().toEqualTypeOf<
  "Add" | "Retitle" | "Publish" | "Shelve" | "Unshelve" | "Star"
>();

declare const kernel: typeof Works;
expectTypeOf(DomainPlatform.revert<"Work", string, Instance, Shelf.Reverted, never, never, never>)
  .parameter(2)
  .toHaveProperty("decide")
  .returns.toEqualTypeOf<Effect.Effect<ReadonlyArray<Shelf.Reverted>>>();
expectTypeOf(
  DomainPlatform.revert(kernel, "w", {
    version: 0n,
    // @ts-expect-error not an event of the aggregate
    decide: () => Effect.succeed([{ _tag: "Unknown" as const }]),
  }),
).not.toBeAny();
