/**
 * Whoever made a change, as an audit trail keeps them.
 *
 * Both trails that name a person — the PLAN history and the unit status
 * history — store the actor as a name beside a nullable user reference, so
 * removing a user never blocks or rewrites the trail, and the name still says
 * who it was. This is the one place a request's principal becomes that pair.
 */

export type Actor = { id: string; name: string } | null;

/* A device session never reaches a write route (the macro refuses it), so a
   null actor only ever means "not a person" rather than "unknown". */
export const actorOf = (principal: {
  kind: string;
  id: string;
  name: string;
}): Actor =>
  principal.kind === "user" ? { id: principal.id, name: principal.name } : null;

/** The two columns a trail keeps the actor in, null when nobody is known. */
export const actorColumns = (actor: Actor) => ({
  actorUserId: actor?.id ?? null,
  actorName: actor?.name ?? null,
});
