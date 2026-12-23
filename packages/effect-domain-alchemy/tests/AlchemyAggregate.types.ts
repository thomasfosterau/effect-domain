import type * as AlchemyAggregateModule from "@alchemy.run/domain/Aggregate";
import { Aggregate, Decision, Errors } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import { AlchemyAggregate } from "../src/index.ts";
import { Account, Deposit, Open, TooLarge } from "./fixtures/Accounts.ts";

const AlchemyAccount = AlchemyAggregate.make(Account, { rejects: [TooLarge] });

// The client sends the aggregate's own commands, and fails with its rejections and the kernel's.
declare const client: AlchemyAggregateModule.Client<typeof AlchemyAccount.definition>;
// Each command carries the id of the instance it is for.
declare const deposit: AlchemyAggregate.CommandClass<Deposit, TooLarge>["Type"];
expectTypeOf(deposit.id).toEqualTypeOf<string>();
const deposited = client.send(deposit);
expectTypeOf<Effect.Error<typeof deposited>>().toEqualTypeOf<
  TooLarge | AlchemyAggregate.KernelRejection
>();
// The receipt's events are the Alchemy classes' values: the events' data and the recorded state.
expectTypeOf<Effect.Success<typeof deposited>["events"][number]>().toEqualTypeOf<
  | { readonly _tag: "Opened"; readonly owner: string }
  | { readonly _tag: "Deposited"; readonly amount: number }
  | {
      readonly _tag: "AccountRecorded";
      readonly state: { readonly owner: string; readonly balance: number };
    }
>();
expectTypeOf<Effect.Services<typeof deposited>>().toEqualTypeOf<never>();
expectTypeOf<Effect.Success<ReturnType<typeof client.get>>>().toEqualTypeOf<
  Option.Option<{ readonly owner: string; readonly balance: number }>
>();
const notFound = new Errors.AggregateNotFound({ aggregate: "Account", id: "a-1" });
// @ts-expect-error: a value that is none of the aggregate's commands
export const notACommand = client.send(notFound);

// Every rejection the handlers can fail with needs a class in `rejects`.
// @ts-expect-error: TooLarge is missing
export const missing = AlchemyAggregate.make(Account, { rejects: [] });

const Plain = Aggregate.make("Plain", {
  id: Schema.String,
  state: Schema.Struct({}),
  events: [],
}).creates(Open, () => Effect.succeed(Decision.accept({}, [])));
export const plain = AlchemyAggregate.make(Plain, { rejects: [] });
