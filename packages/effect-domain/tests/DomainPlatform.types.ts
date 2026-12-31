/** Compile-time checks of what the platform asks for and hands back. */
import type { Platform } from "@alchemy.run/domain/Platform";
import type * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import type { DomainStore } from "@thomasfosterau/effect-domain/DomainStore";
import type { TransientFailure, VersionConflict } from "@thomasfosterau/effect-domain/Errors";
import type { Outbox } from "@thomasfosterau/effect-domain/Outbox";
import type * as Repository from "@thomasfosterau/effect-domain/Repository";
import type { Transaction } from "@thomasfosterau/effect-domain/Transaction";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import { expectTypeOf } from "vite-plus/test";
import * as Bank from "./fixtures/Bank.ts";

const Accounts = DomainPlatform.aggregate(Bank.Account);
const Users = DomainPlatform.aggregate(Bank.User);

// The kernel's side keeps the declared state and events, and has no command to send past Alchemy.
interface AccountState {
  readonly balance: number;
  readonly owner: Option.Option<string>;
}
expectTypeOf(Accounts).toExtend<
  Aggregate.Aggregate<
    "Account",
    string,
    AccountState,
    DomainPlatform.EventOf<typeof Bank.Account>,
    never,
    never
  >
>();
expectTypeOf<DomainPlatform.EventOf<typeof Bank.Account>["_tag"]>().toEqualTypeOf<
  "Deposited" | "Withdrawn" | "Adjusted" | "Assigned"
>();

// A repository is asked for by name, for every aggregate given.
expectTypeOf(DomainPlatform.layer([Accounts, Users])).toEqualTypeOf<
  Layer.Layer<
    Platform | DomainPlatform.Reverts | Transaction | SecureRandom.SecureRandom,
    never,
    Transaction | Outbox | DomainStore | Repository.For<"Account"> | Repository.For<"User">
  >
>();

declare const send: Effect.Effect<number, Bank.Insufficient, Bank.Account>;
expectTypeOf(DomainPlatform.surfaceFailures(send)).toEqualTypeOf<
  Effect.Effect<number, Bank.Insufficient | VersionConflict | TransientFailure, Bank.Account>
>();

// @ts-expect-error a plain name is not an aggregate
DomainPlatform.layer(["Account"]);
