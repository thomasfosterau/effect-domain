import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Aggregate, Archive, Decision } from "@thomasfosterau/effect-domain";
import { Ledgers, Open, Rename } from "./fixtures/Ledgers.ts";
import { AddMember, EnsureMember, ListId, SharedList } from "./fixtures/SharedList.ts";

const commit = (tenant: string, actor = "ada"): Aggregate.Commit => ({
  at: DateTime.makeUnsafe(1_000),
  actor: Option.some(actor),
  tenant: Option.some(tenant),
});

const open = Effect.fn("open")(function* () {
  const decision = yield* Aggregate.decide(
    Ledgers,
    "l-1",
    new Open({ name: "Petty cash" }),
    Option.none(),
    commit("acme"),
  );
  if (Decision.isUnchanged(decision)) {
    return yield* Effect.die("a create is never unchanged");
  }

  return decision.state;
});

describe("decide", () => {
  it.effect("accepts a create and stamps it with the commit it is given", () =>
    Effect.gen(function* () {
      const state = yield* open();
      expect(state.fields).toMatchObject({
        name: "Petty cash",
        tenantId: "acme",
        createdAt: DateTime.makeUnsafe(1_000),
        createdBy: Option.some("ada"),
      });
    }),
  );

  it.effect("fails CrossTenantAccess for another tenant's instance, before the handler", () =>
    Effect.gen(function* () {
      const state = yield* open();
      const error = yield* Aggregate.decide(
        Ledgers,
        "l-1",
        new Rename({ name: "Float" }),
        Option.some(state),
        commit("globex"),
      ).pipe(Effect.flip);
      expect(error._tag).toBe("CrossTenantAccess");
    }),
  );

  it.effect("fails InstanceArchived for a command other than restoring an archived instance", () =>
    Effect.gen(function* () {
      const state = yield* open();
      const archived = yield* Aggregate.decide(
        Ledgers,
        "l-1",
        new Archive.Archive(),
        Option.some(state),
        commit("acme"),
      );
      expect(archived._tag).toBe("Accepted");
      if (Decision.isUnchanged(archived)) {
        return;
      }
      const error = yield* Aggregate.decide(
        Ledgers,
        "l-1",
        new Rename({ name: "Float" }),
        Option.some(archived.state),
        commit("acme"),
      ).pipe(Effect.flip);
      expect(error._tag).toBe("InstanceArchived");
    }),
  );

  it.effect(
    "passes an unchanged decision through, and fails AggregateNotFound without an instance",
    () =>
      Effect.gen(function* () {
        const id = ListId.make("l-1");
        const none = { at: DateTime.makeUnsafe(0), actor: Option.none(), tenant: Option.none() };
        const unchanged = yield* Aggregate.decide(
          SharedList,
          id,
          new EnsureMember({ userId: "u-1" }),
          Option.some({ owner: "u-1", members: ["u-1"] }),
          none,
        );
        expect(Decision.isUnchanged(unchanged)).toBe(true);
        const error = yield* Aggregate.decide(
          SharedList,
          id,
          new AddMember({ userId: "u-2" }),
          Option.none(),
          none,
        ).pipe(Effect.flip);
        expect(error._tag).toBe("AggregateNotFound");
      }),
  );
});
