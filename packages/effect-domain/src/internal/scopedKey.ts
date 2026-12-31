/** A client's key as it is stored: under the tenant and actor who sent it (`IDEM-001`, `IDEM-002`). */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CurrentActor } from "../Audit.ts";
import { CurrentTenant } from "../Tenancy.ts";

const encode = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.toCodecJson(
      Schema.Tuple([Schema.Option(Schema.String), Schema.Option(Schema.String), Schema.String]),
    ),
  ),
);

/** The tenant, the actor and `key`, unambiguously joined. */
export const scopedKey = (key: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const tenant = yield* Effect.serviceOption(CurrentTenant);
    const actor = yield* Effect.serviceOption(CurrentActor);

    return encode([Option.map(tenant, ({ id }) => id), Option.map(actor, ({ id }) => id), key]);
  });
