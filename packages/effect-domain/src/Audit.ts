/**
 * Audit stamps: when and by whom an instance was created and last changed,
 * set at commit from the clock and the current actor (`STAMP-001`).
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Schema from "effect/Schema";
import * as Stamp from "./Stamp.ts";

/**
 * Who is acting: the id `Aggregate.execute` stamps into `createdBy` and
 * `updatedBy`. Without it, both are stamped empty.
 *
 * @category services
 * @since 0.1.0
 */
export class CurrentActor extends Context.Service<CurrentActor, { readonly id: string }>()(
  "effect-domain/CurrentActor",
) {}

/**
 * Run `effect` as the actor `id`.
 *
 * @category combinators
 * @since 0.1.0
 */
export const withActor: {
  (
    id: string,
  ): <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, CurrentActor>>;
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    id: string,
  ): Effect.Effect<A, E, Exclude<R, CurrentActor>>;
} = dual(2, <A, E, R>(effect: Effect.Effect<A, E, R>, id: string) =>
  Effect.provideService(effect, CurrentActor, { id }),
);

/**
 * The audit stamps, to spread into a type's fields: `createdAt` and
 * `createdBy` set on create, `updatedAt` and `updatedBy` on every accepted
 * change. All four are kernel-managed; the actor stamps are empty when no
 * {@link CurrentActor} is in scope.
 *
 * @example
 * ```ts
 * import { Audit, FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Note = Type.make("Note", { fields: { body: Schema.String, ...Audit.fields } })
 * deepStrictEqual(FieldRole.fieldsWith(Note, "managed"), [
 *   "createdAt",
 *   "createdBy",
 *   "updatedAt",
 *   "updatedBy",
 * ])
 * ```
 *
 * @category fields
 * @since 0.1.0
 */
export const fields = {
  createdAt: Stamp.stamped("createdAt")(Schema.DateTimeUtcFromString),
  createdBy: Stamp.stamped("createdBy")(Schema.OptionFromNullOr(Schema.String)),
  updatedAt: Stamp.stamped("updatedAt")(Schema.DateTimeUtcFromString),
  updatedBy: Stamp.stamped("updatedBy")(Schema.OptionFromNullOr(Schema.String)),
};
