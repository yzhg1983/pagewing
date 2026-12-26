// LaTeX math in answers (design 6.53). markdown.ts marks a formula (class "math", its TeX in `data-tex`); a worker
// (math-worker.ts) typesets it with Temml and posts back a plain copy of the MathML tree; the panel checks that copy
// against fixed lists and builds DOM from it with createElementNS and text nodes, so model output is never parsed as
// HTML (6.11). A formula that cannot be typeset, in time or at all, stays its source.
//
// Model output is untrusted, so the bounds are fixed and simple, as for diagrams: at most MAX_MATH_CHARS of TeX, and
// MAX_MATHS formulas and MAX_ANSWER_NODES nodes of math per answer; a tree of at most MAX_TREE_NODES nodes, MAX_DEPTH
// levels, and MAX_TREE_CHARS characters; one formula at a time, and one that runs past MATH_MS ends the worker. The
// limit starts when the worker is ready; one that is not within START_MS is ended too.

export const MAX_MATH_CHARS = 4000;
export const MAX_MATHS = 200;
export const MAX_ANSWER_NODES = 100_000;
export const MAX_TREE_NODES = 2000;
export const MAX_TREE_CHARS = 20_000;
const MAX_DEPTH = 64;
export const MATH_MS = 1000;
export const START_MS = 15_000;
/** Results kept, twice MAX_MATHS, so a streaming answer never pushes out its own; the oldest goes first. */
const MAX_CACHED = 400;

/** A MathML element of the copy; a string is text. */
export type MathTree = {
	tag: string;
	attributes: Record<string, string>;
	classes: string[];
	style: Record<string, string>;
	children: (MathTree | string)[];
};
export type MathRequest = { math: number; tex: string; display: boolean };
/** `tree` is null when the TeX cannot be typeset within the bounds; `ready` comes once, when the worker has started. */
export type MathReply = { math: number; tree: MathTree | null } | { ready: true };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const keysAre = (value: Record<string, unknown>, keys: string[]) =>
	Object.keys(value).sort().join() === [...keys].sort().join();

/**
 * A plain copy of Temml's MathML tree, for posting from the worker; null over the bounds or for a node that is not one
 * of Temml's MathML nodes. Temml wraps some nodes in a one-level fragment, which is flattened; the empty marker of an
 * equation number (class `tml-eqn`, numbered by Temml's stylesheet) is left out. Anything else, such as the link
 * `\ref` makes, is a failure. The checks of what may show are the panel's (`mathElement()`); this keeps only the shape.
 */
export function copyTree(root: unknown): MathTree | null {
	let nodes = 0;
	let chars = 0;
	const count = (text: string) => {
		chars += text.length;
		if (++nodes > MAX_TREE_NODES || chars > MAX_TREE_CHARS) throw Error("too large");
	};
	const strings = (value: unknown): Record<string, string> => {
		const out: Record<string, string> = {};
		for (const [name, entry] of Object.entries(isRecord(value) ? value : {}))
			if (typeof entry === "string" || typeof entry === "number") {
				out[name] = String(entry);
				count(name + out[name]);
			}
		return out;
	};
	const copy = (node: unknown, depth: number): (MathTree | string)[] => {
		if (depth > MAX_DEPTH || !isRecord(node)) throw Error("unexpected node");
		if (keysAre(node, ["text"]) && typeof node.text === "string") {
			count(node.text);
			return [node.text];
		}
		const children = Array.isArray(node.children) ? node.children : undefined;
		const classes = Array.isArray(node.classes) ? node.classes.filter((name) => typeof name === "string") : [];
		if (typeof node.type === "string" && isRecord(node.attributes) && children !== undefined) {
			count(node.type);
			for (const name of classes) count(name);
			return [
				{
					tag: node.type,
					attributes: strings(node.attributes),
					classes,
					style: strings(node.style),
					children: children.flatMap((child) => copy(child, depth + 1)),
				},
			];
		}
		if (keysAre(node, ["children", "classes", "style"]) && children !== undefined && classes.length === 0)
			return children.flatMap((child) => copy(child, depth + 1));
		const marker = keysAre(node, ["attributes", "children", "classes", "style"]) && classes.join() === "tml-eqn";
		if (marker && children?.length === 0) return [];
		throw Error("unexpected node");
	};
	try {
		const [tree] = copy(root, 0);
		return typeof tree === "object" ? tree : null;
	} catch {
		return null;
	}
}

/** The MathML Core elements Temml emits; another element drops the formula back to its source. */
const ELEMENTS = new Set([
	"math",
	"menclose",
	"mfrac",
	"mi",
	"mmultiscripts",
	"mn",
	"mo",
	"mover",
	"mpadded",
	"mphantom",
	"mprescripts",
	"mroot",
	"mrow",
	"ms",
	"mspace",
	"msqrt",
	"mstyle",
	"msub",
	"msubsup",
	"msup",
	"mtable",
	"mtd",
	"mtext",
	"mtr",
	"munder",
	"munderover",
	"none",
]);
/** Attributes kept; others (`href`, `id`, `style`, `title`, `xmlns`, …) are left out. */
const ATTRIBUTES = new Set([
	"accent",
	"columnalign",
	"depth",
	"display",
	"displaystyle",
	"fence",
	"form",
	"height",
	"largeop",
	"linebreak",
	"linethickness",
	"lspace",
	"mathbackground",
	"mathcolor",
	"mathsize",
	"mathvariant",
	"maxsize",
	"minsize",
	"movablelimits",
	"notation",
	"rowspacing",
	"rspace",
	"scriptlevel",
	"separator",
	"stretchy",
	"symmetric",
	"voffset",
	"width",
]);
/** Inline style properties kept, by their CSS names; others are left out. */
const STYLES = new Set([
	"border",
	"border-bottom",
	"border-left",
	"border-right",
	"border-top",
	"bottom",
	"color",
	"display",
	"font-style",
	"font-weight",
	"height",
	"justify-content",
	"left",
	"margin-left",
	"math-depth",
	"padding",
	"padding-bottom",
	"padding-left",
	"padding-right",
	"padding-top",
	"position",
	"right",
	"text-align",
	"width",
]);
/** Temml's class names that panel.css styles; others are left out. */
const CLASSES = new Set([
	"actuarial",
	"chr-lrg",
	"chr-med",
	"chr-sml",
	"circle-pad",
	"downstrike",
	"longdiv-arc",
	"longdiv-top",
	"menclose",
	"phasor-angle",
	"phasor-bottom",
	"sout",
	"textcircle",
	"tml-cancel",
	"tml-display",
	"tml-fbox",
	"tml-jot",
	"tml-left",
	"tml-lrg-pad",
	"tml-med-pad",
	"tml-overline",
	"tml-right",
	"tml-small",
	"tml-sml-pad",
	"tml-underline",
	"tml-xcancel",
	"upstrike",
]);
/** Every kept attribute and style value: short, and no `url(`, quotes, backslashes, colons, or semicolons. */
const VALUE = /^[\w#.%+\- ]{0,40}$/;

const MATHML = "http://www.w3.org/1998/Math/MathML";

/**
 * The DOM of a copied tree, and its count of nodes; null when an element is not on the list or a kept value does not
 * match VALUE. Attributes, style properties, and classes not on their lists are left out.
 */
export function mathElement(tree: MathTree, doc: Document): { element: Element; nodes: number } | null {
	let nodes = 0;
	const build = (node: MathTree | string): Node | null => {
		nodes += 1;
		if (typeof node === "string") return doc.createTextNode(node);
		if (!ELEMENTS.has(node.tag)) return null;
		const element = doc.createElementNS(MATHML, node.tag);
		for (const [name, value] of Object.entries(node.attributes)) {
			if (!ATTRIBUTES.has(name)) continue;
			if (!VALUE.test(value)) return null;
			element.setAttribute(name, value);
		}
		const style: string[] = [];
		for (const [name, value] of Object.entries(node.style)) {
			const property = name.includes("-") ? name : name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
			if (!STYLES.has(property)) continue;
			if (!VALUE.test(value)) return null;
			style.push(`${property}: ${value}`);
		}
		if (style.length > 0) element.setAttribute("style", style.join("; "));
		const classes = node.classes.filter((name) => CLASSES.has(name));
		if (classes.length > 0) element.setAttribute("class", classes.join(" "));
		for (const child of node.children) {
			const built = build(child);
			if (built === null) return null;
			element.append(built);
		}
		return element;
	};
	if (tree.tag !== "math") return null;
	const element = build(tree);
	if (!(element instanceof Element)) return null;
	// Math reads left to right, also in a right-to-left paragraph.
	element.setAttribute("dir", "ltr");
	return { element, nodes };
}

type Job = { request: MathRequest; done: (tree: MathTree | null) => void };

/** The worker and its cache: one formula at a time, by the pattern of `Diagrams` (diagram.ts). */
export class Maths {
	readonly #start: () => Worker;
	readonly #limitMs: number;
	#worker: Worker | undefined;
	#ready = false;
	#queue: Job[] = [];
	#current: { job: Job; timer?: ReturnType<typeof setTimeout> } | undefined;
	#ids = 0;
	/** Trees by mode and TeX; null for TeX that cannot be typeset. `settled` once the tree came. */
	#trees = new Map<string, { tree: Promise<MathTree | null>; settled: boolean }>();
	#generation = 0;

	constructor(start: () => Worker, limitMs = MATH_MS) {
		this.#start = start;
		this.#limitMs = limitMs;
	}

	/** The typeset tree of `tex`; null if it is too long or cannot be typeset. */
	tree(tex: string, display: boolean): Promise<MathTree | null> {
		if (tex.length > MAX_MATH_CHARS) return Promise.resolve(null);
		const key = JSON.stringify([display, tex]);
		const cached = this.#trees.get(key);
		if (cached !== undefined) return cached.tree;
		const generation = this.#generation;
		const entry = {
			tree: new Promise<MathTree | null>((done) => {
				this.#queue.push({ request: { math: ++this.#ids, tex, display }, done });
				this.#next();
			}).then((made) => {
				entry.settled = true;
				this.#trim();
				return generation === this.#generation ? made : null;
			}),
			settled: false,
		};
		this.#trees.set(key, entry);
		this.#trim();
		return entry.tree;
	}

	/** Forgets every tree, and drops queued formulas, when the panel shows another chat. */
	drop(): void {
		this.#generation += 1;
		this.#trees = new Map();
		for (const job of this.#queue.splice(0)) job.done(null);
	}

	/**
	 * Evicts settled trees, oldest first, down to MAX_CACHED; on each new formula and each settled one, so the cache
	 * shrinks back after a backlog. Formulas settle in the order asked, so the oldest is settled if any is. One still
	 * pending stays, or a redraw would queue it again.
	 */
	#trim(): void {
		for (const [oldest, { settled }] of this.#trees) {
			if (this.#trees.size <= MAX_CACHED || !settled) break;
			this.#trees.delete(oldest);
		}
	}

	#next(): void {
		if (this.#current !== undefined) return;
		const job = this.#queue.shift();
		if (job === undefined) return;
		this.#current = { job };
		try {
			if (this.#worker === undefined) {
				this.#ready = false;
				this.#worker = this.#open();
				this.#current.timer = setTimeout(() => this.#fail(), START_MS);
			} else this.#send();
		} catch {
			this.#fail();
		}
	}

	#send(): void {
		const current = this.#current!;
		clearTimeout(current.timer);
		current.timer = setTimeout(() => this.#fail(), this.#limitMs);
		this.#worker!.postMessage(current.job.request);
	}

	#open(): Worker {
		const worker = this.#start();
		worker.addEventListener("message", (event: MessageEvent<MathReply | null>) => {
			const reply = event.data;
			if (this.#worker !== worker || typeof reply !== "object" || reply === null) return;
			if ("ready" in reply) {
				if (this.#ready) return;
				this.#ready = true;
				if (this.#current !== undefined) this.#send();
			} else if (this.#ready && reply.math === this.#current?.job.request.math)
				this.#finish(isRecord(reply.tree) ? reply.tree : null);
		});
		// The script failed to load, or the worker died.
		worker.addEventListener("error", () => this.#worker === worker && this.#fail());
		return worker;
	}

	/**
	 * The formula ran too long, or the worker broke: no math, and the next one starts a new worker. A worker that did not
	 * start fails every formula waiting, so they do not each wait START_MS for another.
	 */
	#fail(): void {
		if (!this.#ready) for (const job of this.#queue.splice(0)) job.done(null);
		this.#worker?.terminate();
		this.#worker = undefined;
		this.#finish(null);
	}

	#finish(tree: MathTree | null): void {
		const current = this.#current;
		if (current === undefined) return;
		clearTimeout(current.timer);
		this.#current = undefined;
		current.job.done(tree);
		this.#next();
	}
}
