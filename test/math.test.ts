// @vitest-environment happy-dom
// Math in answers (design 6.53): Temml's trees as the worker copies them (typeset.ts), the panel's checks and DOM
// (mathElement), and the worker client (Maths) with a worker the test answers by hand.

import { afterEach, expect, it, vi } from "vitest";
import {
	copyTree,
	MAX_MATH_CHARS,
	type MathRequest,
	Maths,
	type MathTree,
	mathElement,
	START_MS,
} from "../src/panel/math.ts";
import { typeset } from "../src/panel/typeset.ts";

/** The formula as the panel would show it: its MathML, or null when it stays source. */
function shown(tex: string, display = false): string | null {
	const tree = typeset(tex, display);
	return tree === null ? null : (mathElement(tree, document)?.element.outerHTML ?? null);
}

const element = (tag: string, extra: Partial<MathTree> = {}): MathTree => ({
	tag,
	attributes: {},
	classes: [],
	style: {},
	children: [],
	...extra,
});
const root = (...children: MathTree["children"]) => element("math", { children });

it("typesets the formulas models write, inline and as display", () => {
	const formulas = [
		String.raw`P(A \mid B) = \frac{P(B \mid A)\,P(A)}{P(B)}`,
		String.raw`\sum_{i=1}^{n} i = \frac{n(n+1)}{2}`,
		String.raw`\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}`,
		String.raw`\begin{aligned} f(x) &= x^2 \\ &= x \cdot x \end{aligned}`,
		String.raw`\begin{cases} 1 & x > 0 \\ 0 & \text{otherwise} \end{cases}`,
		String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`,
		String.raw`\mathbb{R}, \mathcal{L}, \operatorname{argmax}_x f(x), \underbrace{a+b}_{n}, \vec{v}, \hat{x}`,
		String.raw`\left( \frac{a}{b} \right) \color{red}{x} + \colorbox{yellow}{z} + \boxed{1} + \cancel{y}`,
		String.raw`\lim_{x \to 0} \frac{\sin x}{x} = 1, \quad \sqrt[3]{8} = 2, \binom{n}{k}`,
	];
	for (const tex of formulas)
		for (const display of [false, true]) {
			const html = shown(tex, display);
			expect(html, tex).toMatch(/^<math [^>]*dir="ltr"/);
			expect(html).not.toMatch(/href|onclick|xmlns|<span|<a\b/);
		}
	expect(shown("x", true)).toContain('display="block"');
	expect(shown(String.raw`\color{red}{x}`)).toContain('style="color: #ff0000"');
});

it("shows numbered environments without their numbers", () => {
	const html = shown(String.raw`\begin{align} a &= b \\ c &= d \end{align}`, true);
	expect(html).toContain("<mtable");
	expect(html).not.toContain("tml-eqn");
	expect(shown(String.raw`\begin{equation} E = mc^2 \end{equation}`, true)).toContain("<mi>E</mi>");
	// Only display mode has them; inline, Temml refuses.
	expect(typeset(String.raw`\begin{align} a \end{align}`, false)).toBeNull();
});

it("leaves links, images, classes, styles, and references as source", () => {
	for (const tex of [
		String.raw`\href{https://e.com}{x}`,
		String.raw`\url{https://e.com}`,
		String.raw`\includegraphics{x.png}`,
		String.raw`\class{hidden}{x}`,
		String.raw`\style{background:url(x)}{x}`,
		String.raw`\htmlClass{a}{b}`,
		String.raw`\ref{eq1}`,
		String.raw`\eqref{eq1}`,
		String.raw`\color{url(https://e.com)}{x}`,
		String.raw`\frac{a}{`,
	])
		expect(typeset(tex, false), tex).toBeNull();
});

it("keeps a macro to its formula", () => {
	expect(shown(String.raw`\gdef\leak{y}\leak`)).toContain("<mi>y</mi>");
	expect(shown(String.raw`\leak`)).toBeNull();
});

it("bounds the tree's nodes, depth, and characters, so a short formula cannot post a large one", () => {
	expect(typeset("x+".repeat(800), false)).toBeNull();
	expect(typeset("x+".repeat(100), false)).not.toBeNull();
	expect(typeset(`${String.raw`\sqrt{`.repeat(70)}x${"}".repeat(70)}`, false)).toBeNull();
	expect(typeset(`${String.raw`\sqrt{`.repeat(20)}x${"}".repeat(20)}`, false)).not.toBeNull();
	// Temml merges adjacent text into one node, and counts expansion steps, not text: few nodes, 26,100 characters.
	const thirty = "abcdefghij".repeat(3);
	const long = String.raw`\def\a{${thirty}}\def\b{${String.raw`\a`.repeat(30)}}\text{${String.raw`\b`.repeat(29)}}`;
	expect(long.length).toBeLessThan(MAX_MATH_CHARS);
	expect(typeset(long, false)).toBeNull();
	expect(typeset(long.replace(String.raw`\b`.repeat(29), String.raw`\b`.repeat(10)), false)).not.toBeNull();
});

it("copies only Temml's MathML nodes, flattening fragments and dropping the equation marker", () => {
	const math = (children: unknown[]) => ({ type: "math", attributes: {}, children, classes: [], style: {} });
	const fragment = (children: unknown[]) => ({ children, classes: [], style: {} });
	const marker = { classes: ["tml-eqn"], attributes: {}, style: {}, children: [] };
	expect(copyTree(math([fragment([{ text: "x" }]), marker]))).toEqual(root("x"));
	expect(copyTree(math([{ href: "https://e.com", classes: ["tml-ref"], children: [] }]))).toBeNull();
	expect(copyTree(math([{ ...marker, children: [{ text: "1" }] }]))).toBeNull();
	expect(copyTree(math([{ src: "x.png", alt: "", classes: ["mord"], style: {} }]))).toBeNull();
	expect(copyTree(math([{ text: "x", extra: true }]))).toBeNull();
	expect(copyTree(null)).toBeNull();
});

it("builds only listed elements, and only listed attributes, styles, and classes with plain values", () => {
	const ok = mathElement(
		root(
			element("mi", {
				attributes: { mathvariant: "normal", href: "https://e.com", onclick: "x()", id: "a" },
				style: { paddingLeft: "0.25em", "math-depth": "0", backgroundImage: "none" },
				classes: ["tml-right", "hidden", "diagram"],
				children: ["x"],
			}),
		),
		document,
	);
	expect(ok?.element.outerHTML).toBe(
		'<math dir="ltr"><mi mathvariant="normal" style="padding-left: 0.25em; math-depth: 0" class="tml-right">x</mi></math>',
	);
	expect(ok?.nodes).toBe(3);
	expect(ok?.element.namespaceURI).toBe("http://www.w3.org/1998/Math/MathML");
	for (const bad of [
		root(element("script", { children: ["alert(1)"] })),
		root(element("semantics")),
		root(element("mi", { attributes: { mathcolor: "url(x)" } })),
		root(element("mi", { attributes: { width: "1em;color:red" } })),
		root(element("mi", { style: { color: 'red" onclick="x' } })),
		root(element("mi", { style: { width: "x".repeat(41) } })),
		element("mrow"),
	])
		expect(mathElement(bad, document)).toBeNull();
});

/** A worker the test answers by hand. */
class FakeWorker extends EventTarget {
	posted: MathRequest[] = [];
	terminated = false;
	postMessage(request: MathRequest): void {
		this.posted.push(request);
	}
	terminate(): void {
		this.terminated = true;
	}
	reply(data: unknown): void {
		this.dispatchEvent(new MessageEvent("message", { data }));
	}
	/** Answers the last request. */
	answer(tree: MathTree | null): void {
		this.reply({ math: this.posted.at(-1)!.math, tree });
	}
}

/** Workers start ready, unless `starting`: then the test says when. */
function setup(limitMs?: number, starting = false) {
	const workers: FakeWorker[] = [];
	const maths = new Maths(() => {
		const worker = new FakeWorker();
		workers.push(worker);
		if (!starting) queueMicrotask(() => worker.reply({ ready: true }));
		return worker as unknown as Worker;
	}, limitMs);
	return { maths, workers, worker: () => workers.at(-1)! };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));
const tree = root("x");

afterEach(() => {
	vi.useRealTimers();
});

it("typesets each formula once per mode, failures included, one at a time", async () => {
	const { maths, worker, workers } = setup();
	const inline = maths.tree("x", false);
	const display = maths.tree("x", true);
	await settle();
	expect(worker().posted).toEqual([{ math: 1, tex: "x", display: false }]);
	worker().answer(tree);
	await settle();
	expect(worker().posted.at(-1)).toEqual({ math: 2, tex: "x", display: true });
	worker().answer(null);
	expect(await inline).toEqual(tree);
	expect(await display).toBeNull();
	expect(await maths.tree("x", false)).toEqual(tree);
	expect(await maths.tree("x", true)).toBeNull();
	expect(worker().posted).toHaveLength(2);
	expect(workers).toHaveLength(1);
});

it("does not ask for TeX over the length bound", async () => {
	const { maths, workers } = setup();
	expect(await maths.tree("x".repeat(MAX_MATH_CHARS + 1), false)).toBeNull();
	expect(workers).toHaveLength(0);
});

it("ends a formula that runs too long, and a worker that never starts; the next starts a new worker", async () => {
	vi.useFakeTimers();
	const { maths, workers } = setup(1000);
	const slow = maths.tree("slow", false);
	await vi.advanceTimersByTimeAsync(0);
	await vi.advanceTimersByTimeAsync(1000);
	expect(await slow).toBeNull();
	expect(workers[0]!.terminated).toBe(true);
	const next = maths.tree("next", false);
	await vi.advanceTimersByTimeAsync(0);
	workers[1]!.answer(tree);
	expect(await next).toEqual(tree);

	// A worker that does not start fails every formula waiting, not one per START_MS.
	const stuck = setup(1000, true);
	const first = stuck.maths.tree("a", false);
	const second = stuck.maths.tree("b", false);
	await vi.advanceTimersByTimeAsync(START_MS);
	expect(await first).toBeNull();
	expect(await second).toBeNull();
	expect(stuck.workers).toHaveLength(1);
	expect(stuck.workers[0]!.terminated).toBe(true);
	expect(stuck.workers[0]!.posted).toEqual([]);
});

it("keeps formulas still waiting in the cache, so a redraw does not queue them again", async () => {
	const { maths, worker } = setup();
	const pending = Array.from({ length: 401 }, (_, i) => maths.tree(`x_{${i}}`, false));
	maths.tree("x_{0}", false);
	await settle();
	for (let i = 0; i < 401; i++) {
		worker().answer(tree);
		await settle();
	}
	expect(worker().posted).toHaveLength(401);
	expect(await Promise.all(pending)).toEqual(Array(401).fill(tree));
	// Settled, the oldest go first, down to the bound: x_{0} and x_{1} for "new".
	maths.tree("new", false);
	await settle();
	worker().answer(tree);
	maths.tree("x_{1}", false);
	maths.tree("x_{3}", false);
	await settle();
	expect(
		worker()
			.posted.map((request) => request.tex)
			.slice(401),
	).toEqual(["new", "x_{1}"]);
});

it("ignores replies to other requests, from old workers, and before ready", async () => {
	const { maths, worker } = setup(undefined, true);
	const pending = maths.tree("x", false);
	await settle();
	worker().reply({ math: 1, tree });
	worker().reply({ ready: true });
	await settle();
	worker().reply({ math: 99, tree: root("wrong") });
	worker().reply({ math: 1, tree: "not a tree" });
	expect(await pending).toBeNull();
	const next = maths.tree("y", false);
	await settle();
	worker().reply(null);
	worker().answer(tree);
	expect(await next).toEqual(tree);
});

it("drops queued formulas and forgets trees on another chat", async () => {
	const { maths, worker } = setup();
	const shownBefore = maths.tree("a", false);
	const queued = maths.tree("b", false);
	await settle();
	maths.drop();
	expect(await queued).toBeNull();
	worker().answer(tree);
	// The answer came for a chat no longer shown.
	expect(await shownBefore).toBeNull();
	const again = maths.tree("a", false);
	await settle();
	worker().answer(tree);
	expect(await again).toEqual(tree);
});
