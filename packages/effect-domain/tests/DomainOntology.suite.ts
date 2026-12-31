/**
 * An ontology hosted as an Alchemy aggregate: what holds on any platform,
 * Alchemy's own in-memory one included, and what the kernel's adds (stamps,
 * tenancy, archiving, expected versions and reverts), over each backend.
 */
import type { Platform } from "@alchemy.run/domain/Platform";
import { it } from "@effect/vitest";
import * as Audit from "@thomasfosterau/effect-domain/Audit";
import * as DomainErrors from "@thomasfosterau/effect-domain/DomainErrors";
import * as DomainOntology from "@thomasfosterau/effect-domain/DomainOntology";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import * as Errors from "@thomasfosterau/effect-domain/Errors";
import * as History from "@thomasfosterau/effect-domain/History";
import * as Tenancy from "@thomasfosterau/effect-domain/Tenancy";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import * as Cause from "effect/Cause";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Shelf from "./fixtures/Shelf.ts";

/** The kernel's side of the fixture's aggregate, for a backend to store. */
export const Works = DomainOntology.aggregate(Shelf.WorkAggregate, {
  partition: Shelf.partition,
});

const ShelfLive = Shelf.Shelf.layer(Shelf.LaunchLive);
type Members = Layer.Success<typeof ShelfLive>;

const works = Shelf.WorkAggregate;
const add = (id: string, title: string, commandId?: string) =>
  Effect.flatMap(works, (each) =>
    each.send(new Shelf.Add({ id, title }), { ...(commandId !== undefined && { commandId }) }),
  );
const retitle = (id: string, title: string) =>
  Effect.flatMap(works, (each) => each.send(new Shelf.Retitle({ id, title })));
const publish = (id: string, isbn = "978") =>
  Effect.flatMap(works, (each) => each.send(new Shelf.Publish({ id, isbn })));
const shelve = (id: string) => Effect.flatMap(works, (each) => each.send(new Shelf.Shelve({ id })));
const unshelve = (id: string) =>
  Effect.flatMap(works, (each) => each.send(new Shelf.Unshelve({ id })));
const star = (id: string) => Effect.flatMap(works, (each) => each.send(new Shelf.Star({ id })));
const swap = (one: string, other: string) =>
  Effect.flatMap(Shelf.Swaps, (each) => each.send(new Shelf.Swap({ one, other })));
const get = (id: string) =>
  Effect.flatMap(works, (each) =>
    Effect.flatMap(each.get(id), (state) => Effect.orDie(Effect.fromOption(state))),
  );
const titles = (id: string) =>
  Effect.flatMap(Shelf.Titles, (view) => view.get(Shelf.WorkAggregate.ref(id)));

const defectOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Option.flatMap(Exit.getCause(exit), (cause) => Result.getSuccess(Cause.findDefect(cause)));

/** As one member of one tenant. */
const as =
  (tenant: string, actor = "ada") =>
  <A, E, R>(work: Effect.Effect<A, E, R>) =>
    work.pipe(Tenancy.withTenant(tenant), Audit.withActor(actor));

interface Host<E> {
  readonly platform: Layer.Layer<Platform | SecureRandom.SecureRandom, E>;
  readonly settle: Effect.Effect<void>;
}

/** What holds on any platform. */
export const contract = <E>(make: () => Host<E>) => {
  const on = <A, E2>(body: (settle: Effect.Effect<void>) => Effect.Effect<A, E2, Members>) =>
    Effect.suspend(() => {
      const { platform, settle } = make();
      return as("t-1")(body(settle)).pipe(Effect.provide(ShelfLive.pipe(Layer.provide(platform))));
    });

  it.live("creates an instance once, and answers another type with its own fields", () =>
    on(() =>
      Effect.gen(function* () {
        yield* add("w", "Emma");
        expect(yield* Effect.flip(add("w", "Emma"))).toEqual(
          new DomainErrors.AggregateAlreadyExists({ aggregate: "Work", id: "w" }),
        );
        expect(yield* Effect.flip(retitle("none", "x"))).toEqual(
          new DomainErrors.AggregateNotFound({ aggregate: "Work", id: "none" }),
        );
        expect(yield* get("w")).toMatchObject({ type: "Work", fields: { title: "Emma" } });
      }),
    ),
  );

  it.live("refines an instance to a subtype, whose commands it then takes (TYPE-001)", () =>
    on((settle) =>
      Effect.gen(function* () {
        yield* add("w", "Emma");
        expect(yield* Effect.flip(star("w"))).toMatchObject({
          _tag: "CommandNotApplicable",
          command: "Star",
          type: "Work",
        });
        yield* publish("w");
        yield* settle;
        // The policy starred it once; the trait's command stars it again.
        yield* star("w");
        expect(yield* get("w")).toMatchObject({
          type: "Book",
          fields: { title: "Emma", isbn: "978", stars: 2 },
        });
        // The handler for the subtype refuses what the one for the root accepts.
        expect(yield* Effect.flip(publish("w"))).toMatchObject({
          _tag: "CommandNotApplicable",
          type: "Book",
        });
      }),
    ),
  );

  it.live("archives and restores, each once (ARCHIVE-001)", () =>
    on(() =>
      Effect.gen(function* () {
        yield* add("w", "Emma");
        expect((yield* unshelve("w")).events).toEqual([]);
        expect((yield* shelve("w")).version).toBe(2);
        expect((yield* shelve("w")).version).toBe(2);
        expect(Option.isSome((yield* get("w")).fields.archivedAt)).toBe(true);
        yield* unshelve("w");
        expect((yield* get("w")).fields.archivedAt).toEqual(Option.none());
      }),
    ),
  );
};

type Backend<E> = Layer.Layer<
  Platform | SecureRandom.SecureRandom | Transaction.Transaction | DomainPlatform.Reverts,
  E
>;

/** What the kernel's platform adds to an aggregate over an ontology. */
export const stamped = <E>(make: () => Backend<E>) => {
  const on = <A, E2>(
    body: Effect.Effect<A, E2, Members | Transaction.Transaction | DomainPlatform.Reverts>,
  ) => Effect.suspend(() => body.pipe(Effect.provide(ShelfLive.pipe(Layer.provideMerge(make())))));

  it.live("fills the stamps at commit, before the rules and the reply (STAMP-001)", () =>
    on(
      Effect.gen(function* () {
        yield* as("t-1", "ada")(add("w", "Emma"));
        const { reply } = yield* as("t-1", "bea")(retitle("w", "Emma II"));
        expect(reply).toEqual({ title: "Emma II", by: Option.some("bea") });
        const { fields } = yield* as("t-1")(get("w"));
        expect(fields).toMatchObject({
          tenantId: "t-1",
          createdBy: Option.some("ada"),
          updatedBy: Option.some("bea"),
        });
        // The invariant reads the author, whom only the stamps know.
        yield* as("t-1")(add("signed", "anonymous"));
        const unsigned = yield* Effect.exit(Tenancy.withTenant(add("u", "anonymous"), "t-1"));
        expect(Option.exists(defectOf(unsigned), Schema.is(Errors.RuleBroken))).toBe(true);
      }),
    ),
  );

  it.live("keeps an instance to its tenant (TENANT-001)", () =>
    on(
      Effect.gen(function* () {
        yield* as("t-1")(add("w", "Emma"));
        yield* as("t-2")(add("v", "Persuasion"));
        const denied = new DomainErrors.CrossTenantAccess({ aggregate: "Work", id: "w" });
        expect(yield* Effect.flip(as("t-2")(retitle("w", "Mine")))).toEqual(denied);
        expect(yield* Effect.flip(as("t-2")(add("w", "Mine")))).toEqual(denied);
        expect(yield* Effect.flip(as("t-2")(swap("v", "w")))).toEqual(denied);
        expect(yield* Effect.flip(add("x", "Nobody's"))).toEqual(
          new DomainErrors.CrossTenantAccess({ aggregate: "Work", id: "x" }),
        );
        // A read, and a command that does not declare the rejection, die with it.
        const read = yield* Effect.exit(as("t-2")(get("w")));
        const undeclared = yield* Effect.exit(as("t-2")(shelve("w")));
        const isDenied = Schema.is(Errors.CrossTenantAccess);
        expect(Option.exists(defectOf(read), isDenied)).toBe(true);
        expect(Option.exists(defectOf(undeclared), isDenied)).toBe(true);
        expect((yield* as("t-1")(get("w"))).fields.title).toBe("Emma");
      }),
    ),
  );

  it.live("applies a command id once for each tenant and actor (IDEM-001)", () =>
    on(
      Effect.gen(function* () {
        const first = yield* as("t-1", "ada")(add("w", "Emma", "same"));
        expect(yield* as("t-1", "ada")(add("w", "Emma", "same"))).toEqual(first);
        // Another actor's id is another command, which meets the instance.
        const other = yield* Effect.flip(as("t-1", "bea")(add("w", "Emma", "same")));
        expect(other._tag).toBe("AggregateAlreadyExists");
      }),
    ),
  );

  it.live("refuses to change an archived instance until it is restored (ARCHIVE-001)", () =>
    on(
      Effect.gen(function* () {
        yield* add("w", "Emma");
        yield* add("v", "Persuasion");
        yield* shelve("w");
        const archived = (command: string) =>
          new DomainErrors.InstanceArchived({ aggregate: "Work", id: "w", command });
        expect(yield* Effect.flip(retitle("w", "x"))).toEqual(archived("Retitle"));
        expect(yield* Effect.flip(swap("w", "v"))).toEqual(archived("Swap"));
        const undeclared = yield* Effect.exit(publish("w"));
        expect(Option.exists(defectOf(undeclared), Schema.is(Errors.InstanceArchived))).toBe(true);
        expect((yield* get("v")).fields.title).toBe("Persuasion");
        yield* unshelve("w");
        yield* swap("w", "v");
        expect([(yield* get("w")).fields.title, (yield* get("v")).fields]).toMatchObject([
          "Persuasion",
          { title: "Emma", updatedBy: Option.some("ada") },
        ]);
      }).pipe(as("t-1")),
    ),
  );

  it.live("sends only at the version the caller saw (HISTORY-002)", () =>
    on(
      Effect.gen(function* () {
        yield* add("w", "Emma");
        yield* retitle("w", "Emma II");
        const stale = { aggregate: "Work", id: "w", expected: 0n, actual: 1n };
        expect(yield* Effect.flip(DomainPlatform.expecting(retitle("w", "x"), 0n))).toEqual(
          new Errors.StaleVersion(stale),
        );
        // A command that declares the rejection is refused with its own.
        expect(yield* Effect.flip(DomainPlatform.expecting(publish("w"), 0n))).toEqual(
          new DomainErrors.StaleVersion(stale),
        );
        // The policy it triggers stars a later version, which it is not held to.
        yield* DomainPlatform.expecting(publish("w"), 1n);
        expect(yield* get("w")).toMatchObject({ fields: { stars: 1 } });
        const decided = yield* Effect.exit(DomainPlatform.expecting(swap("w", "w"), 3n));
        expect(Option.isSome(defectOf(decided))).toBe(true);
      }).pipe(as("t-1")),
    ),
  );
};

type WithHistory<E> = Layer.Layer<Layer.Success<Backend<E>> | History.For<"Work">, E>;

/** Reverting, on a backend that keeps every version. */
export const reverts = <E>(make: () => WithHistory<E>) => {
  const on = <A, E2>(body: Effect.Effect<A, E2, Members | Layer.Success<WithHistory<E>>>) =>
    Effect.suspend(() => body.pipe(Effect.provide(ShelfLive.pipe(Layer.provideMerge(make())))));
  const revert = (id: string, version: bigint, expected?: bigint) =>
    DomainPlatform.revert(Works, id, {
      version,
      ...(expected !== undefined && { expected }),
      decide: (current, past) =>
        Effect.map(History.reapply(Works, current, past), (work) =>
          work.fields.title === current.fields.title ? [] : [new Shelf.Reverted({ work })],
        ),
    });

  it.live("takes an instance back as a new version, which views see (HISTORY-001)", () =>
    on(
      Effect.gen(function* () {
        yield* as("t-1", "ada")(add("w", "Emma"));
        yield* as("t-1", "ada")(retitle("w", "Emma II"));
        const receipt = yield* as("t-1", "bea")(revert("w", 0n, 1n));
        expect(receipt).toMatchObject({
          id: "w",
          version: 2n,
          state: {
            fields: {
              title: "Emma",
              createdBy: Option.some("ada"),
              updatedBy: Option.some("bea"),
            },
          },
          events: [{ _tag: "Reverted" }],
        });
        expect(yield* as("t-1")(get("w"))).toEqual(receipt.state);
        expect(yield* as("t-1")(titles("w"))).toEqual(
          Option.some({ titles: ["Emma", "Emma II", "Emma"] }),
        );
        expect(yield* as("t-1")(revert("w", 0n))).toMatchObject({ version: 2n, events: [] });
        expect((yield* as("t-1")(retitle("w", "Emma III"))).version).toBe(4);
      }),
    ),
  );

  it.live("fails with what stops a revert, and joins the caller's transaction", () =>
    on(
      Effect.gen(function* () {
        yield* add("w", "Emma");
        yield* retitle("w", "Emma II");
        const tag = <A, E2 extends { readonly _tag: string }, R>(
          failing: Effect.Effect<A, E2, R>,
        ) => Effect.map(Effect.flip(failing), ({ _tag }) => _tag);
        expect(yield* tag(revert("none", 0n))).toBe("AggregateNotFound");
        expect(yield* tag(revert("w", 9n))).toBe("VersionNotFound");
        expect(yield* tag(revert("w", 0n, 0n))).toBe("StaleVersion");
        expect(yield* tag(as("t-2")(revert("w", 0n)))).toBe("CrossTenantAccess");
        yield* Transaction.atomically(Effect.andThen(revert("w", 0n), Effect.fail("no"))).pipe(
          Effect.ignore,
        );
        expect((yield* get("w")).fields.title).toBe("Emma II");
        yield* shelve("w");
        expect(yield* tag(revert("w", 0n))).toBe("InstanceArchived");
      }).pipe(as("t-1")),
    ),
  );
};
