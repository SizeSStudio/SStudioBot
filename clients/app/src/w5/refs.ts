// Where a ref opens (timeline lines, evidence, why_refs, a tapped notification). Plain TS (tests).

/** route for `<entity>:<id>`, or null when there's no page for it */
export function refRoute(ref: string): { pathname: string; params?: Record<string, string> } | null {
  const i = ref.indexOf(":");
  if (i <= 0) return null;
  const entity = ref.slice(0, i), id = ref.slice(i + 1);
  if (!id) return null;
  switch (entity) {
    case "thread": return { pathname: "/thread/[id]", params: { id } };
    case "task": return { pathname: "/task/[id]", params: { id } };
    case "approval": return { pathname: "/item/[ref]", params: { ref } };
    case "matter": return { pathname: "/ban/matter/[id]", params: { id } };
    case "event": return { pathname: "/ban/events" };
    case "tidy": return { pathname: "/ban/tidy" };
    case "suggestion": return { pathname: "/ban/suggestions" };
    case "timer": return { pathname: "/ban/timers" };
    case "person": return { pathname: "/du/person/[id]", params: { id } };
    case "body": return { pathname: "/du/body" };
    case "note": return { pathname: "/du/timeline" };
    case "self_item": return { pathname: "/du/self-items" };
    case "reading": return { pathname: "/can/reading/[id]", params: { id } };
    case "crosscheck": return { pathname: "/can/crosscheck/[id]", params: { id } };
    case "outlook": return { pathname: "/jue" };
    case "review": return { pathname: "/jue/review/[id]", params: { id } };
    case "learned": return { pathname: "/gai" };
    case "proposal": return { pathname: "/self/proposal/[id]", params: { id } };
    case "run": return { pathname: "/self/run/[id]", params: { id } };
    case "config": return { pathname: "/self/config-changes" };
    case "dismissal": return { pathname: "/self/proposals", params: { tab: "dismissed" } };
    default: return null;
  }
}
