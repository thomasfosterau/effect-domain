/**
 * `@thomasfosterau/effect-domain`: every module as a namespace. The in-memory
 * backend is the subpath `@thomasfosterau/effect-domain/Testing` only, so
 * production code never pulls it in through the barrel.
 *
 * @since 0.1.0
 */

/**
 * @since 0.1.0
 */
export * as Aggregate from "./Aggregate.ts";

/**
 * @since 0.1.0
 */
export * as Decision from "./Decision.ts";

/**
 * @since 0.1.0
 */
export * as Errors from "./Errors.ts";

/**
 * @since 0.1.0
 */
export * as Outbox from "./Outbox.ts";

/**
 * @since 0.1.0
 */
export * as Repository from "./Repository.ts";

/**
 * @since 0.1.0
 */
export * as Transaction from "./Transaction.ts";
