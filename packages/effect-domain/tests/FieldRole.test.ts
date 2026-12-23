import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Aggregate, FieldRole, Transaction, Type } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  Account,
  AccountAggregate,
  Change,
  Open,
  Rename,
  StaffAccount,
} from "./fixtures/Accounts.ts";

const opening = {
  email: "ada@example.com",
  handle: "ada",
  passwordHash: "argon2id$…",
};

describe("role annotations", () => {
  it("stack on one field, once each, and survive Schema.optionalKey", () => {
    const both = FieldRole.writeOnce(FieldRole.sensitive(FieldRole.sensitive(Schema.String)));
    expect(FieldRole.rolesOf(both)).toEqual(["sensitive", "writeOnce"]);
    expect(FieldRole.rolesOf(Schema.optionalKey(FieldRole.managed(Schema.String)))).toEqual([
      "managed",
    ]);
    expect(FieldRole.rolesOf(FieldRole.managed(Schema.optionalKey(Schema.String)))).toEqual([
      "managed",
    ]);
    expect(FieldRole.rolesOf(Schema.String)).toEqual([]);
  });

  it("are inherited through supertypes with the fields they mark", () => {
    const byRole = (type: Type.Any) =>
      Array.map(FieldRole.Role.literals, (role) => FieldRole.fieldsWith(type, role));
    expect(byRole(StaffAccount)).toEqual(byRole(Account));
    expect(byRole(Account)).toEqual([["createdAt"], ["passwordHash"], ["handle"], []]);
    expect(Record.keys(FieldRole.exposedFields(StaffAccount))).toEqual([
      "email",
      "handle",
      "createdAt",
      "nickname",
      "team",
    ]);
  });

  it("must be kept by a subtype that narrows the field", () => {
    expect(() =>
      Type.make("Leaky", {
        supertypes: [Account],
        fields: { passwordHash: Schema.NonEmptyString },
      }),
    ).toThrow(/redeclares passwordHash without the sensitive role it inherits/);
  });
});

describe("derived payload shapes", () => {
  const create = Schema.decodeUnknownExit(FieldRole.createInput(Account));
  const update = Schema.decodeUnknownExit(FieldRole.updateInput(Account));

  it("accept a create payload without kernel-managed fields and refuse one with them", () => {
    expect(create(opening)).toEqual(Exit.succeed(opening));
    expect(Exit.isFailure(create({ ...opening, createdAt: 0 }))).toBe(true);
    expect(Exit.isFailure(create({ email: "ada@example.com" }))).toBe(true);
  });

  it("make every other field optional on update, and refuse managed or write-once ones", () => {
    expect(update({})).toEqual(Exit.succeed({}));
    expect(update({ nickname: "Countess" })).toEqual(Exit.succeed({ nickname: "Countess" }));
    expect(Exit.isFailure(update({ handle: "lovelace" }))).toBe(true);
    expect(Exit.isFailure(update({ createdAt: 0 }))).toBe(true);
  });
});

const backend = () => Testing.repository(AccountAggregate).pipe(Layer.provideMerge(Testing.layer));

const run = (command: Aggregate.CommandOf<typeof AccountAggregate>) =>
  Transaction.atomically(Aggregate.execute(AccountAggregate, "acct-1", command));

const stored = Transaction.atomically(
  AccountAggregate.Repository.use((repository) => repository.load("acct-1")),
);

describe("an aggregate honouring its type's roles", () => {
  it.effect("sets kernel-managed fields itself and applies an update payload", () =>
    Effect.gen(function* () {
      const opened = yield* run(new Open(opening));
      expect(opened.state.fields).toEqual({ ...opening, createdAt: 0 });
      const changed = yield* run(new Change({ email: "ada@example.org" }));
      expect(changed.state.fields).toEqual({ ...opening, email: "ada@example.org", createdAt: 0 });
    }).pipe(Effect.provide(backend())),
  );

  it.effect("rejects a command input carrying a kernel-managed field and writes nothing", () =>
    Effect.gen(function* () {
      const smuggled = Object.assign(new Open(opening), { createdAt: 42 });
      const error = yield* Effect.flip(run(smuggled));
      expect(error).toMatchObject({
        _tag: "FieldRoleViolated",
        type: "Account",
        field: "createdAt",
        role: "managed",
      });
      expect(yield* stored).toEqual(Option.none());
    }).pipe(Effect.provide(backend())),
  );

  it.effect("rejects changing a write-once field after create and writes nothing", () =>
    Effect.gen(function* () {
      yield* run(new Open(opening));
      const error = yield* Effect.flip(run(new Rename({ handle: "lovelace" })));
      expect(error).toMatchObject({
        _tag: "FieldRoleViolated",
        field: "handle",
        role: "writeOnce",
      });
      const patched = yield* Effect.flip(
        run(Object.assign(new Change({}), { handle: "lovelace" })),
      );
      expect(patched).toMatchObject({ field: "handle", role: "writeOnce" });
      expect(
        Option.map(yield* stored, (loaded) => [loaded.version, loaded.state.fields.handle]),
      ).toEqual(Option.some([0n, "ada"]));
      expect((yield* Testing.recorded).length).toBe(1);
    }).pipe(Effect.provide(backend())),
  );

  it.effect("accepts a write-once field restated with its current value", () =>
    Effect.gen(function* () {
      yield* run(new Open(opening));
      const renamed = yield* run(new Rename({ handle: "ada" }));
      expect(renamed.version).toBe(1n);
    }).pipe(Effect.provide(backend())),
  );
});

describe("FieldRole.checkTransition", () => {
  it.effect("rejects a handler changing a kernel-managed field", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        FieldRole.checkTransition(Account, { createdAt: 0 }, { createdAt: 1 }),
      );
      expect(error).toMatchObject({ field: "createdAt", role: "managed" });
      yield* FieldRole.checkTransition(Account, { nickname: "a" }, { nickname: "b" });
    }),
  );
});
