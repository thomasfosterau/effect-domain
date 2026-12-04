/**
 * A consumer's view of `@thomasfosterau/effect-domain-sql` through its
 * EMITTED declarations: the layers keep their exact service types. Never
 * executed; type-checked only.
 */
import type { Outbox as OutboxPort } from "@thomasfosterau/effect-domain/Outbox";
import type * as Repository from "@thomasfosterau/effect-domain/Repository";
import type { Transaction as TransactionPort } from "@thomasfosterau/effect-domain/Transaction";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { expectTypeOf } from "vite-plus/test";
import { Outbox, TableRepository, Transaction } from "@thomasfosterau/effect-domain-sql";
import { Account } from "./account.ts";

expectTypeOf(Transaction.layer).toEqualTypeOf<
  Layer.Layer<TransactionPort, never, SqlClient.SqlClient>
>();
expectTypeOf(Outbox.layer()).toEqualTypeOf<Layer.Layer<OutboxPort, never, SqlClient.SqlClient>>();
expectTypeOf(
  TableRepository.layer(Account, {
    table: "accounts",
    columns: Schema.Struct({ owner: Schema.String }),
  }),
).toEqualTypeOf<Layer.Layer<Repository.For<"Account">, never, SqlClient.SqlClient>>();
