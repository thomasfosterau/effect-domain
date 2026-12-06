import { expectTypeOf } from "vite-plus/test";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Query from "@thomasfosterau/effect-ext/Query";
import { Read } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";

const { ontology, reads, types } = Testing.readConformance;

// A row: id, instance type, the read type's fields, its traits', its own and its supertype reads' computed fields.
expectTypeOf<Read.RowOf<typeof reads.Articles>>().toEqualTypeOf<{
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly rating: number;
  readonly author: string;
  readonly publishedAt: Option.Option<number>;
  readonly words: number;
  readonly cites: ReadonlyArray<string>;
  readonly isPublished: boolean;
  readonly shouted: string;
  readonly minutes: number;
}>();

// Parameters, a supertype read's included.
expectTypeOf<Read.ParamsOf<typeof reads.ByAuthor>>().toEqualTypeOf<{ readonly author: string }>();
const Mine = Read.make("Mine", {
  ontology,
  type: types.Article,
  supertypes: [reads.ByAuthor],
  parameters: { since: Schema.Finite },
});
expectTypeOf<Read.ParamsOf<typeof Mine>>().toEqualTypeOf<{
  readonly author: string;
  readonly since: number;
}>();

// A computed field sees the read type's fields.
Read.make("Typed", {
  ontology,
  type: types.Work,
  // @ts-expect-error a Work has no `words`
  computed: (field) => ({ long: field(Schema.Boolean, (work) => work.words > 100) }),
});

// A filter names only a row's fields.
// @ts-expect-error a Work row has no `minutes`
reads.Works.fields.gt("minutes", 3);

// A read's query is over its rows.
expectTypeOf(reads.People.Query).toEqualTypeOf<
  Schema.Codec<Query.Query<Read.RowOf<typeof reads.People>>, Query.QueryEncoded>
>();
