import { expectTypeOf } from "vite-plus/test";
import { FieldRole } from "@thomasfosterau/effect-domain";
import { Account, StaffAccount } from "./fixtures/Accounts.ts";

// A create payload forbids kernel-managed fields and keeps the rest as declared.
expectTypeOf<FieldRole.CreateInput<typeof Account>>().toEqualTypeOf<{
  readonly email: string;
  readonly handle: string;
  readonly passwordHash: string;
  readonly createdAt?: never;
  readonly nickname?: string;
}>();

// An update payload makes every field optional and forbids managed and write-once ones.
expectTypeOf<FieldRole.UpdateInput<typeof StaffAccount>>().toEqualTypeOf<{
  readonly email?: string;
  readonly handle?: never;
  readonly passwordHash?: string;
  readonly createdAt?: never;
  readonly nickname?: string;
  readonly team?: string;
}>();

// The kernel supplies exactly the managed fields.
expectTypeOf<FieldRole.ManagedValues<typeof Account>>().toEqualTypeOf<{
  readonly createdAt: number;
}>();

// A sensitive field is not exposed.
expectTypeOf<keyof FieldRole.ExposedFields<(typeof Account)["fields"]>>().toEqualTypeOf<
  "email" | "handle" | "createdAt" | "nickname"
>();

export const smuggled: FieldRole.CreateInput<typeof Account> = {
  email: "a",
  handle: "a",
  passwordHash: "h",
  // @ts-expect-error createdAt is kernel-managed.
  createdAt: 0,
};
