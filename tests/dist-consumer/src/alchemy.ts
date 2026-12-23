/**
 * A consumer's view of `@thomasfosterau/effect-domain-alchemy` through its
 * EMITTED declarations: a converted aggregate's client keeps the aggregate's
 * commands, state and rejections. Never executed; type-checked only.
 */
import type * as AlchemyAggregateModule from "@alchemy.run/domain/Aggregate";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import { expectTypeOf } from "vite-plus/test";
import { AlchemyAggregate, AlchemyMessage } from "@thomasfosterau/effect-domain-alchemy";
import { Account, Open, Opened } from "./account.ts";

export const AlchemyAccount = AlchemyAggregate.make(Account, { rejects: [] });

declare const client: AlchemyAggregateModule.Client<typeof AlchemyAccount.definition>;
declare const open: AlchemyAggregate.CommandClass<Open, never>["Type"];
const opened = client.send(open);
expectTypeOf<Effect.Error<typeof opened>>().toEqualTypeOf<AlchemyAggregate.KernelRejection>();
expectTypeOf<Effect.Success<ReturnType<typeof client.get>>>().toEqualTypeOf<
  Option.Option<{ readonly owner: string }>
>();
expectTypeOf(AlchemyMessage.event(Opened).tag).toEqualTypeOf<"Opened">();
