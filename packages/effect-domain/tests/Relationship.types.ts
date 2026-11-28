import { expectTypeOf } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { Relationship, Type } from "@thomasfosterau/effect-domain";

const PersonId = Schema.String.pipe(Schema.brand("PersonId"));
type PersonId = typeof PersonId.Type;

const Person = Type.make("Person", { fields: { name: Schema.String } });
const Work = Type.make("Work", {
  supertypes: [],
  fields: {
    creator: Relationship.one("Person", { id: PersonId }),
    readers: Relationship.many("Person", { id: PersonId }),
    editor: Schema.optionalKey(Relationship.one("Person")),
  },
});

expectTypeOf<Type.FieldsOf<typeof Work>>().toEqualTypeOf<{
  readonly creator: PersonId;
  readonly readers: ReadonlyArray<PersonId>;
  readonly editor?: string;
}>();

// @ts-expect-error a to-one relationship holds one id, not an array
Type.of(Work, { creator: [PersonId.makeUnsafe("ada")], readers: [] });

void Person;
