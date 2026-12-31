/**
 * A consumer's view of `./DomainPlatform` through its EMITTED declarations: an
 * Alchemy aggregate keeps its state and events on the kernel's side, and the
 * platform asks for its repository by name. Never executed; type-checked only.
 */
import * as Domain from "@alchemy.run/domain";
import type { Platform } from "@alchemy.run/domain/Platform";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import type { DomainStore } from "@thomasfosterau/effect-domain/DomainStore";
import type { Outbox } from "@thomasfosterau/effect-domain/Outbox";
import type * as Repository from "@thomasfosterau/effect-domain/Repository";
import type { Transaction } from "@thomasfosterau/effect-domain/Transaction";

class Counted extends Domain.Event("Counted", { by: Schema.Int }) {}
class Count extends Domain.Command("Count", {
  input: { id: Schema.String, by: Schema.Int },
  events: [Counted],
  rejects: [],
}) {}
class Counter extends Domain.Aggregate("Counter", {
  id: Schema.String,
  state: Schema.Struct({ total: Schema.Int }),
  initial: { total: 0 },
  commands: [Count],
  keyOf: ({ id }) => id,
  decide: { Count: (_, { by }) => [new Counted({ by })] },
  evolve: { Counted: ({ total }, { by }) => ({ total: total + by }) },
}) {}

const Counters = DomainPlatform.aggregate(Counter);
expectTypeOf<(typeof Counters.state)["Type"]>().toEqualTypeOf<{ readonly total: number }>();
expectTypeOf<DomainPlatform.EventOf<typeof Counter>["by"]>().toEqualTypeOf<number>();
expectTypeOf(DomainPlatform.layer([Counters])).toEqualTypeOf<
  Layer.Layer<
    Platform | DomainPlatform.Reverts | Transaction | SecureRandom.SecureRandom,
    never,
    Transaction | Outbox | DomainStore | Repository.For<"Counter">
  >
>();
