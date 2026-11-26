# A supertype's address redirects to the instance type's

A JSON:API resource lives at `/<type>/<id>`, and an instance is an instance of every supertype of its instance type. A request for it at a supertype's address (`/agents/Q42` when Q42 is a person) is answered with a redirect to its instance type's address (`/people/Q42`), not with the resource itself. Each instance keeps one canonical URL, the one its resource object's `type` names, while every less specific URL still resolves. Because refinement only moves downward, a redirect stays true for as long as the instance exists; a later refinement only lengthens the chain.

## Considered Options

- **Serve the instance at every supertype's address.** One round trip fewer, but each instance has many URLs, which splits HTTP caches and makes `links.self` disagree with the URL requested.
