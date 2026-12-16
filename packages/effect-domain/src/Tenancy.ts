/**
 * The tenant scope: a tenant-scoped type's instances carry the tenant they
 * were created in, and `Aggregate.execute` rejects a command from any other
 * (`TENANT-001`). A repository's `load` refuses another tenant's instance
 * (`Aggregate.scopeLoaded`), and `Read.run` confines every row and
 * relationship walk to the current tenant (`Read.narrow`).
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Schema from "effect/Schema";
import * as Stamp from "./Stamp.ts";

/**
 * The tenant a command, load or read runs in. A tenant-scoped instance is
 * stamped with it on create, and every later command, load and read of it
 * must run in the same one.
 *
 * @category services
 * @since 0.1.0
 */
export class CurrentTenant extends Context.Service<CurrentTenant, { readonly id: string }>()(
  "effect-domain/CurrentTenant",
) {}

/**
 * Run `effect` in the tenant `id`.
 *
 * @category combinators
 * @since 0.1.0
 */
export const withTenant: {
  (
    id: string,
  ): <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, CurrentTenant>>;
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    id: string,
  ): Effect.Effect<A, E, Exclude<R, CurrentTenant>>;
} = dual(2, <A, E, R>(effect: Effect.Effect<A, E, R>, id: string) =>
  Effect.provideService(effect, CurrentTenant, { id }),
);

/**
 * The tenant stamp, to spread into a type's fields to make it (and every
 * subtype) tenant-scoped. Kernel-managed and set once, on create, from
 * {@link CurrentTenant}.
 *
 * @example
 * ```ts
 * import { Stamp, Tenancy, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Invoice = Type.make("Invoice", { fields: { total: Schema.Finite, ...Tenancy.fields } })
 * deepStrictEqual(Stamp.fieldsOf(Invoice, "tenant"), ["tenantId"])
 * ```
 *
 * @category fields
 * @since 0.1.0
 */
export const fields = {
  tenantId: Stamp.stamped("tenant")(Schema.String),
};
