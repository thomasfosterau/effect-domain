/**
 * A consumer's view of `@thomasfosterau/effect-domain-drizzle-pg` through its
 * EMITTED declarations: the layers keep their exact service types. Never
 * executed; type-checked only.
 */
import { makePgDatabase } from "@thomasfosterau/effect-drizzle-ext-pg/PgDatabase";
import type { Outbox as OutboxPort } from "@thomasfosterau/effect-domain/Outbox";
import type { Transaction as TransactionPort } from "@thomasfosterau/effect-domain/Transaction";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import { expectTypeOf } from "vite-plus/test";
import { Outbox, Transaction } from "@thomasfosterau/effect-domain-drizzle-pg";

const database = makePgDatabase({ relations: {}, key: "AppDb" });

export const transaction = Transaction.layer(database);
expectTypeOf(transaction).toEqualTypeOf<Layer.Layer<TransactionPort, never, "AppDb">>();

export const outbox = Outbox.layer({
  outbox: { append: () => Effect.void },
  CurrentTransaction: database.CurrentTransaction,
});
expectTypeOf(outbox).toEqualTypeOf<Layer.Layer<OutboxPort>>();

expectTypeOf(Outbox.streamOf({ aggregate: "Account", id: "a-1" })).toEqualTypeOf<string>();
