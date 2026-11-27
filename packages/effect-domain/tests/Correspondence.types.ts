import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import { Correspondence, Type } from "@thomasfosterau/effect-domain";

const iri = "https://schema.org/Event";

// Each constructor keeps its strength in the type.
expectTypeOf(Correspondence.equivalent(iri)).toEqualTypeOf<
  Correspondence.Correspondence<"equivalent">
>();
expectTypeOf(Correspondence.narrower(iri)).toEqualTypeOf<
  Correspondence.Correspondence<"narrower">
>();
expectTypeOf(Correspondence.close(iri)).toEqualTypeOf<Correspondence.Correspondence<"close">>();

// A close correspondence is not one an encoding may infer from.
expectTypeOf<Correspondence.Correspondence<"close">>().not.toExtend<Correspondence.Emitted>();
// @ts-expect-error a close correspondence is not an equivalent one.
export const misread: Correspondence.Correspondence<"equivalent"> = Correspondence.close(iri);

// `isEmitted` narrows to equivalent or narrower.
declare const any: Correspondence.Correspondence;
if (Correspondence.isEmitted(any)) {
  expectTypeOf(any.strength).toEqualTypeOf<"equivalent" | "narrower">();
}

// There are three strengths.
// @ts-expect-error `broader` is not a strength: declare the app's term narrower instead.
export const broader: Correspondence.Correspondence = { strength: "broader", iri };

// Annotating a field keeps its schema's type, so the type's fields stay precise.
const name = Schema.optionalKey(Schema.String).pipe(
  Correspondence.annotate(Correspondence.equivalent("https://schema.org/name")),
);
export const Thing = Type.make("Thing", { fields: { name } });
expectTypeOf<Type.FieldsOf<typeof Thing>>().toEqualTypeOf<{ readonly name?: string }>();
