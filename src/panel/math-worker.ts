// Typesets LaTeX for the panel (design 6.53), off its thread: the panel ends a formula that runs too long by ending
// this worker. Replies carry `math`, the request's ID, so a reply to a request the panel gave up on is not taken for a
// later one's.

import type { MathReply, MathRequest } from "./math.ts";
import { typeset } from "./typeset.ts";

// Typed as a Worker: it has the same postMessage and message events as this worker's global, which DOM types lack.
const scope = globalThis as unknown as Worker;

scope.postMessage({ ready: true } satisfies MathReply);

scope.addEventListener("message", (event: MessageEvent<MathRequest>) => {
	const { math, tex, display } = event.data ?? {};
	if (typeof math !== "number" || typeof tex !== "string") return;
	scope.postMessage({ math, tree: typeset(tex, display === true) } satisfies MathReply);
});
