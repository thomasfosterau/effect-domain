# A supertype's address redirects to the instance type's

A JSON:API resource lives at `/<type>/<id>`, and an instance is an instance of every supertype of its instance type. A request for it at a supertype's address (`/agents/Q42` when Q42 is a person) is answered with a redirect to its instance type's address (`/people/Q42`), not with the resource itself. Each instance keeps one canonical URL, the one its resource object's `type` names, while every less specific URL still resolves. Because refinement only moves downward, a redirect stays true for as long as the instance exists; a later refinement only lengthens the chain.

## Considered Options

- **Serve the instance at every supertype's address.** One round trip fewer, but each instance has many URLs, which splits HTTP caches and makes `links.self` disagree with the URL requested.

## Consequences

A type's collection is its extent, a tagged union: `GET /agents` lists every agent, person and organization, each resource object under its own instance type with that type's full attributes. Filters and sorts on it may use only fields declared on the type or its supertypes. `POST /agents` with `"type": "people"` creates a person; a type outside the extent is a 409. A legation collection for a type and a relationship whose target is a type range over its extent in the same way. The redirect is `308 Permanent Redirect`.
