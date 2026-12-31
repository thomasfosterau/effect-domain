/** A page's module that decides, offline, on an Alchemy aggregate over an ontology. */
import * as Domain from "@alchemy.run/domain";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import { AggregateAlreadyExists } from "@thomasfosterau/effect-domain/DomainErrors";
import * as DomainOntology from "@thomasfosterau/effect-domain/DomainOntology";
import * as Ontology from "@thomasfosterau/effect-domain/Ontology";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Note = Type.make("Note", { fields: { text: Schema.String } });
const partition = Aggregate.partition(Ontology.make([Note]), { roots: [Note] });
const notes = DomainOntology.on("Note", { partition });

class Written extends Domain.Event("Written", { text: Schema.String }) {}
class Write extends Domain.Command("Write", {
  input: { id: Schema.String, text: Schema.String },
  events: [Written],
  rejects: [AggregateAlreadyExists],
}) {}
class NoteAggregate extends Domain.Aggregate("Note", {
  id: Schema.String,
  state: notes.state,
  initial: notes.initial,
  commands: [Write],
  keyOf: ({ id }) => id,
  decide: { Write: notes.creates(({ text }) => [new Written({ text })]) },
  evolve: { Written: notes.created(({ text }) => ({ type: "Note", fields: { text } })) },
}) {}
const Notes = DomainOntology.aggregate(NoteAggregate, { partition });

Object.assign(globalThis, {
  outcome: Effect.runPromise(
    Effect.map(
      Aggregate.decide(Notes, "n", new Write({ id: "n", text: "hello" }), Option.none(), {
        at: DateTime.makeUnsafe(0),
        actor: Option.none(),
        tenant: Option.none(),
      }),
      (decision) => ("events" in decision ? decision.events.map(({ text }) => text) : []),
    ),
  ),
});
