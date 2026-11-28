import { expectTypeOf } from "vite-plus/test";
import type { Aggregate, Type } from "@thomasfosterau/effect-domain";
import type { CommandNotApplicable } from "@thomasfosterau/effect-domain/Errors";
import type {
  Albums,
  Articles,
  LiveAlbum,
  Pressed,
  Publish,
  Published,
  Retitle,
  Withdraw,
} from "./fixtures/Publications.ts";

// A trait's fields join the including type's, and its subtypes'.
expectTypeOf<Type.FieldsOf<typeof LiveAlbum>>().toEqualTypeOf<{
  readonly publishedAt?: string;
  readonly artist: string;
  readonly venue: string;
}>();

// A trait's commands, events and rejections join each including type's aggregate.
expectTypeOf<Aggregate.CommandOf<typeof Articles>>().toEqualTypeOf<Publish | Withdraw | Retitle>();
expectTypeOf<Aggregate.CommandOf<typeof Albums>>().toEqualTypeOf<Publish | Withdraw>();
expectTypeOf<Aggregate.RejectionOf<typeof Articles>>().toEqualTypeOf<CommandNotApplicable>();
expectTypeOf<(typeof Albums)["events"][number]["Type"]>().toEqualTypeOf<Pressed | Published>();
