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
 * What an Alchemy Domain model's platform stores beside each aggregate's
 * state. Experimental. The platform, `@thomasfosterau/effect-domain/DomainPlatform`,
 * is a subpath only: it imports the optional peer `@alchemy.run/domain`.
 *
 * @since 0.3.0
 */
export * as DomainStore from "./DomainStore.ts";

/**
 * @since 0.1.0
 */
export * as Errors from "./Errors.ts";

/**
 * @since 0.1.0
 */
export * as FieldRole from "./FieldRole.ts";

/**
 * @since 0.2.0
 */
export * as History from "./History.ts";

/**
 * Locales: an instance's translatable fields in more than one language.
 * Experimental.
 *
 * @since 0.1.0
 */
export * as Locale from "./Locale.ts";

/**
 * @since 0.1.0
 */
export * as Outbox from "./Outbox.ts";

/**
 * Policies ("when this event is recorded, send that command") run inside the
 * open transaction. Experimental.
 *
 * @since 0.2.2
 */
export * as Policy from "./Policy.ts";

/**
 * Reads: declared, persistence-neutral fetches of a type's extent, filtered,
 * sorted and windowed by effect-ext's `Query`, with an in-memory
 * implementation every backend agrees with.
 *
 * @since 0.1.0
 */
export * as Read from "./Read.ts";

/**
 * @since 0.1.0
 */
export * as Relationship from "./Relationship.ts";

/**
 * @since 0.1.0
 */
export * as Repository from "./Repository.ts";

/**
 * @since 0.1.0
 */
export * as Transaction from "./Transaction.ts";

/**
 * @since 0.1.0
 */
export * as OpenStatement from "./OpenStatement.ts";

/**
 * @since 0.1.0
 */
export * as Ontology from "./Ontology.ts";

/**
 * @since 0.1.0
 */
export * as Type from "./Type.ts";

/**
 * @since 0.1.0
 */
export * as Trait from "./Trait.ts";

/**
 * @since 0.1.0
 */
export * as Correspondence from "./Correspondence.ts";

/**
 * @since 0.2.0
 */
export * as Statement from "./Statement.ts";

/**
 * @since 0.2.0
 */
export * as Identifiers from "./Identifiers.ts";

/**
 * @since 0.2.0
 */
export * as Matches from "./Matches.ts";

/**
 * @since 0.1.0
 */
export * as Archive from "./Archive.ts";

/**
 * @since 0.1.0
 */
export * as Audit from "./Audit.ts";

/**
 * @since 0.1.0
 */
export * as Stamp from "./Stamp.ts";

/**
 * @since 0.1.0
 */
export * as Tenancy from "./Tenancy.ts";

/**
 * `DomainStore` over Effect's SQL client. Experimental.
 *
 * @since 0.3.0
 */
export * as SqlDomainStore from "./SqlDomainStore.ts";

/**
 * @since 0.1.0
 */
export * as SqlIdempotency from "./SqlIdempotency.ts";

/**
 * @since 0.1.0
 */
export * as SqlOutbox from "./SqlOutbox.ts";

/**
 * @since 0.1.0
 */
export * as SqlQueueOutbox from "./SqlQueueOutbox.ts";

/**
 * @since 0.1.0
 */
export * as SqlRepository from "./SqlRepository.ts";

/**
 * @since 0.1.0
 */
export * as SqlTransaction from "./SqlTransaction.ts";

/**
 * @since 0.1.0
 */
export * as VersionTree from "./VersionTree.ts";
