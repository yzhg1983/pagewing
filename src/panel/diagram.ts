// Mermaid diagrams in answers (design 6.32). A closed ```mermaid fence (markdown.ts) becomes a picture: a worker
// (diagram-worker.ts) lays it out with pele into SVG text, and the panel shows that as an <img> from a blob: URL. An
// image runs no script and loads nothing, and the panel never parses the SVG, so model output still never becomes DOM
// other than text (6.11). A fence that cannot be drawn, in time or at all, stays code.
//
// Model output is untrusted and layout is a library's, so the bounds are fixed: at most MAX_DIAGRAM_CHARS of source and
// MAX_DIAGRAMS per answer, one render at a time, and a render that runs past RENDER_MS ends the worker. The limit starts
// when the worker is ready; one that is not within START_MS is ended too. Each diagram renders once per theme: the
// panel redraws a streaming answer on every update.
//
// SVG in answers (design 6.52) takes the same path without the worker: the source is the picture, shown as an image
// once it decodes, at most MAX_SVG_SOURCE_CHARS of it, and MAX_SVGS per answer.

export const MAX_DIAGRAM_CHARS = 10_000;
export const MAX_SVG_SOURCE_CHARS = 200_000;
/**
 * Mermaid fences per answer, and SVG ones apart; later fences stay code. A backstop against a runaway answer of many
 * small pictures, whose cache (MAX_CACHED) both fit in; normal answers never reach it.
 */
export const MAX_DIAGRAMS = 50;
export const MAX_SVGS = 50;
export const RENDER_MS = 3000;
export const START_MS = 15_000;
/** Pictures kept; the oldest goes first. */
const MAX_CACHED = 100;

/** pele's colors, its `--pele-*` variables (`surfaceAlt` is `--pele-surface-alt`); the unset ones keep pele's. */
export type DiagramColors = {
	bg: string;
	fg: string;
	line?: string;
	accent?: string;
	muted?: string;
	surface?: string;
	surfaceAlt?: string;
	border?: string;
};
export type DiagramRequest = { diagram: number; source: string; colors: DiagramColors };
/** `svg` is null when the source has no diagram pele can draw; `ready` comes once, when it has started. */
export type DiagramReply = { diagram: number; svg: string | null } | { ready: true };

type Job = { request: DiagramRequest; done: (svg: string | null) => void };

export class Diagrams {
	readonly #start: () => Worker;
	readonly #limitMs: number;
	#worker: Worker | undefined;
	#ready = false;
	#queue: Job[] = [];
	#current: { job: Job; timer?: ReturnType<typeof setTimeout> } | undefined;
	#ids = 0;
	/** Object URLs by colors and source; null for a source that cannot be drawn. */
	#urls = new Map<string, Promise<string | null>>();
	#generation = 0;
	readonly #decodes: (url: string) => Promise<boolean>;

	/** `decodes` tells whether an SVG picture's URL shows as an image. */
	constructor(start: () => Worker, limitMs = RENDER_MS, decodes = imageDecodes) {
		this.#start = start;
		this.#limitMs = limitMs;
		this.#decodes = decodes;
	}

	/** The picture of `source` in `colors`, as an object URL that lives until `drop()`; null if there is none. */
	url(source: string, colors: DiagramColors): Promise<string | null> {
		if (source.length > MAX_DIAGRAM_CHARS) return Promise.resolve(null);
		return this.#cached(JSON.stringify([colors, source]), async () => {
			const svg = await this.#svg(source, colors);
			return svg === null ? null : URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
		});
	}

	/** The picture of SVG `source`, as `url()` gives one; null if it is too long or does not decode. */
	svgUrl(source: string): Promise<string | null> {
		if (source.length > MAX_SVG_SOURCE_CHARS) return Promise.resolve(null);
		return this.#cached(JSON.stringify(["svg", source]), async () => {
			const url = URL.createObjectURL(new Blob([svgImage(source)], { type: "image/svg+xml" }));
			if (await this.#decodes(url)) return url;
			URL.revokeObjectURL(url);
			return null;
		});
	}

	/** The cached URL for `key`, else the one `make` gives; one made for a chat no longer shown is freed. */
	#cached(key: string, make: () => Promise<string | null>): Promise<string | null> {
		let url = this.#urls.get(key);
		if (url === undefined) {
			const generation = this.#generation;
			url = make().then((made) => {
				if (generation === this.#generation) return made;
				revoke(made);
				return null;
			});
			this.#urls.set(key, url);
			if (this.#urls.size > MAX_CACHED) {
				const [oldest, found] = this.#urls.entries().next().value!;
				this.#urls.delete(oldest);
				void found.then(revoke);
			}
		}
		return url;
	}

	/** Frees every picture, and drops queued renders, when the panel shows another chat. */
	drop(): void {
		this.#generation += 1;
		for (const url of this.#urls.values()) void url.then(revoke);
		this.#urls = new Map();
		for (const job of this.#queue.splice(0)) job.done(null);
	}

	#svg(source: string, colors: DiagramColors): Promise<string | null> {
		return new Promise((done) => {
			this.#queue.push({ request: { diagram: ++this.#ids, source, colors }, done });
			this.#next();
		});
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
		worker.addEventListener("message", (event: MessageEvent<DiagramReply | null>) => {
			const reply = event.data;
			if (this.#worker !== worker || typeof reply !== "object" || reply === null) return;
			if ("ready" in reply) {
				if (this.#ready) return;
				this.#ready = true;
				if (this.#current !== undefined) this.#send();
			} else if (this.#ready && reply.diagram === this.#current?.job.request.diagram)
				this.#finish(typeof reply.svg === "string" ? reply.svg : null);
		});
		// The script failed to load, or the worker died.
		worker.addEventListener("error", () => this.#worker === worker && this.#fail());
		return worker;
	}

	/** The render ran too long or the worker broke: no picture, and the next render starts a new worker. */
	#fail(): void {
		this.#worker?.terminate();
		this.#worker = undefined;
		this.#finish(null);
	}

	#finish(svg: string | null): void {
		const current = this.#current;
		if (current === undefined) return;
		clearTimeout(current.timer);
		this.#current = undefined;
		current.job.done(svg);
		this.#next();
	}
}

/** The long side, in CSS pixels, of an SVG picture sized only by its `viewBox`. */
const SVG_VIEWBOX_SIDE = 400;

/** What may come before the root element: white space, an XML declaration, a doctype, and comments. */
const PROLOG = /(?:\s+|<\?xml\b[^>]*\?>|<!DOCTYPE\b[^>]*>|<!--(?:(?!-->)[\s\S]){0,10000}-->)*/y;
/** One attribute of a start tag; its value is quoted, as XML requires. */
const ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

/**
 * `source` ready to show as an image, by changes to its root `<svg` element: the SVG namespace if it has none, which
 * Chrome needs to draw it, and the XLink one if `xlink:` is used undeclared, which is otherwise not well-formed XML.
 * Without a width or height, it gets both from its `viewBox`, SVG_VIEWBOX_SIDE on the long side: an image with none
 * has no size of its own and would shrink to nothing in its card. Unchanged when the root is not an `<svg` start tag
 * of quoted attributes; it then shows only if it decodes as it is.
 */
export function svgImage(source: string): string {
	PROLOG.lastIndex = 0;
	PROLOG.exec(source);
	const name = PROLOG.lastIndex + "<svg".length;
	if (!/^<svg[\s/>]/i.test(source.slice(PROLOG.lastIndex, name + 1))) return source;
	const attributes = new Map<string, string>();
	let end = name;
	for (;;) {
		ATTRIBUTE.lastIndex = end;
		const found = ATTRIBUTE.exec(source);
		if (found === null) break;
		attributes.set(found[1]!, found[2] ?? found[3]!);
		end = ATTRIBUTE.lastIndex;
	}
	if (!/^\s*\/?>/.test(source.slice(end, end + 1000))) return source;
	let added = "";
	if (!attributes.has("xmlns")) added += ' xmlns="http://www.w3.org/2000/svg"';
	if (source.includes("xlink:") && !attributes.has("xmlns:xlink"))
		added += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
	const box = (attributes.get("viewBox") ?? "")
		.trim()
		.split(/[\s,]+/)
		.map(Number);
	const [width, height] = box.length === 4 ? [box[2]!, box[3]!] : [0, 0];
	const sized = width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height);
	if (!attributes.has("width") && !attributes.has("height") && sized) {
		// At least a pixel: a thin viewBox would round its short side to nothing.
		const side = (length: number) => Math.max(1, Math.round((length / Math.max(width, height)) * SVG_VIEWBOX_SIDE));
		added += ` width="${side(width)}" height="${side(height)}"`;
	}
	return `${source.slice(0, name)}${added}${source.slice(name)}`;
}

/** Whether `url` decodes as an image of some size. */
async function imageDecodes(url: string): Promise<boolean> {
	const image = new Image();
	image.src = url;
	try {
		await image.decode();
		return image.naturalWidth > 0 && image.naturalHeight > 0;
	} catch {
		return false;
	}
}

function revoke(url: string | null): void {
	if (url !== null) URL.revokeObjectURL(url);
}
