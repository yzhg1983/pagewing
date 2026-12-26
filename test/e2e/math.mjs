// LaTeX math in the production panel (design 6.53): a faux model streams answers with formulas, and the run checks
// the MathML, the fallbacks to source, the themes, a narrow panel, right-to-left text, Copy, the lazy worker, and the
// page's CSP. Only a loopback page and an in-process faux provider, in a disposable Chrome profile and temporary bundle;
// it writes light.png, dark.png, and narrow.png to the artifacts folder. No installed dist/, accounts, or paid requests.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

if (!process.env.CHROME) throw Error("Set CHROME to a Chrome for Testing 140+ executable.");
const repo = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "pi-math-"));
const ext = join(dir, "ext");
const profile = join(dir, "profile");
console.log("Artifacts:", dir);
mkdirSync(ext);
cpSync(join(repo, "static"), ext, { recursive: true });
// Keep legacy English-label checks native; localization.mjs retains both full production catalogs.
rmSync(join(ext, "_locales/zh_CN"), { recursive: true });
const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
manifest.host_permissions = ["http://127.0.0.1/*", "https://openrouter.ai/*"];
writeFileSync(join(ext, "manifest.json"), JSON.stringify(manifest));

// Temml typesets any formula within the bounds in well under the time limit, so the worker built for this test holds
// one that starts with SLOW past it, as a formula that never ends would.
const SLOW = String.raw`\slow`;
const wide = String.raw`\sum_{i=1}^{n} \frac{a_i}{b_i}`.repeat(12);
const answer = [
	String.raw`Bayes: \(P(A \mid B) = \frac{P(B \mid A)\,P(A)}{P(B)}\), so the identity $$e^{i\pi} + 1 = 0$$ holds too.`,
	String.raw`$$
\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$`,
	"Prices stay text: costs $5 and $10, or \\$x\\$.",
	String.raw`Broken: \(\frac{a}{\) and too slow: \(${SLOW} x\).`,
	"مثال: \\(a^2 + b^2 = c^2\\) في المثلث.",
	`$$\n${wide}\n$$`,
	"```latex\n\\documentclass{article}\n```",
	// Long enough that the first formula shows while the answer still streams.
	`Done.${" word".repeat(6000)}`,
].join("\n\n");
const entry = join(dir, "entry.mjs");
writeFileSync(
	entry,
	`
import ${JSON.stringify(join(repo, "src/background/main.ts"))};
import { models } from ${JSON.stringify(join(repo, "src/background/models.ts"))};
import { saveSettings } from ${JSON.stringify(join(repo, "src/background/settings.ts"))};
import { fauxProvider, fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
const faux = fauxProvider({ provider: "openrouter", models: [{ id: "math-test" }], tokensPerSecond: 4000 });
models.setProvider(faux.provider);
globalThis.fetch = async () => { throw Error("Unexpected network request in math test"); };
globalThis.__piMath = { saveSettings, answer: (text) => faux.setResponses([fauxAssistantMessage(text)]) };
`,
);
const common = {
	absWorkingDir: repo,
	nodePaths: [join(repo, "node_modules")],
	bundle: true,
	format: "esm",
	platform: "browser",
	target: "chrome140",
	logLevel: "warning",
};
await build({
	...common,
	entryPoints: [entry],
	outfile: join(ext, "background.js"),
	plugins: [
		{
			name: "test-only-main-hooks",
			setup(builder) {
				builder.onLoad({ filter: /\/background\/main\.ts$/ }, ({ path }) => ({
					contents: `${readFileSync(path, "utf8")}\nglobalThis.__piMathMain = { begin };`,
					loader: "ts",
					resolveDir: join(repo, "src/background"),
				}));
			},
		},
	],
});
await build({
	...common,
	entryPoints: {
		panel: "src/panel/panel.ts",
		"diagram-worker": "src/panel/diagram-worker.ts",
		"math-worker": "src/panel/math-worker.ts",
	},
	outdir: ext,
	plugins: [
		{
			name: "test-only-slow-formula",
			setup(builder) {
				// Registered before the worker's own listener, so it holds the worker before Temml runs.
				builder.onLoad({ filter: /\/panel\/math-worker\.ts$/ }, ({ path }) => ({
					contents: `globalThis.addEventListener("message", (event) => {
	if (String(event.data?.tex).startsWith(${JSON.stringify(SLOW)})) for (const end = Date.now() + 30_000; Date.now() < end; );
});
${readFileSync(path, "utf8")}`,
					loader: "ts",
					resolveDir: join(repo, "src/panel"),
				}));
			},
		},
	],
});

const site = createServer((_, res) => {
	res.setHeader("content-type", "text/html; charset=utf-8");
	res.end("<!doctype html><title>Math fixture</title><p>A page.</p>");
});
await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${site.address().port}`;
let context;
let checks = 0;
const problems = [];
function check(name, ok, detail = "") {
	assert(ok, `${name}${detail === "" ? "" : `: ${JSON.stringify(detail)}`}`);
	console.log(`PASS ${name}`);
	checks++;
}
async function poll(test, name, ms = 20_000) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const value = await test();
		if (value) return value;
		await sleep(50);
	}
	throw Error(`Timed out: ${name}`);
}
try {
	context = await chromium.launchPersistentContext(profile, {
		executablePath: process.env.CHROME,
		headless: false,
		viewport: { width: 400, height: 900 },
		args: [
			"--headless=new",
			"--disable-background-networking",
			"--disable-component-update",
			"--disable-sync",
			"--no-proxy-server",
			`--disable-extensions-except=${ext}`,
			`--load-extension=${ext}`,
			"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
		],
	});
	// Nothing leaves the machine: math loads no font or stylesheet.
	const external = [];
	await context.route("**/*", (route) => {
		const url = new URL(route.request().url());
		if (url.protocol === "chrome-extension:" || url.hostname === "127.0.0.1") return route.continue();
		external.push(url.href);
		return route.abort();
	});
	const worker = await poll(() => context.serviceWorkers().find((w) => w.url().endsWith("/background.js")), "worker");
	const id = new URL(worker.url()).host;
	console.log("Chrome:", context.browser().version());
	assert.equal(await worker.evaluate(() => chrome.i18n.getMessage("localeCode")), "en");
	await poll(() => worker.evaluate(() => Boolean(globalThis.__piMath)).catch(() => false), "hooks");
	await worker.evaluate(async () => {
		await chrome.storage.local.set({ credentials: { openrouter: { type: "api_key", key: "not-a-real-key" } } });
		await globalThis.__piMath.saveSettings({
			model: { provider: "openrouter", modelId: "math-test" },
			scriptsOnboarded: true,
		});
	});
	const page = await context.newPage();
	await page.goto(origin);
	const tabId = await worker.evaluate(
		async (origin) => (await chrome.tabs.query({})).find((tab) => tab.url === `${origin}/`).id,
		origin,
	);
	await worker.evaluate(async (tabId) => {
		const tab = await chrome.tabs.get(tabId);
		const started = globalThis.__piMathMain.begin("action", tab, { frameId: 0, url: tab.url, top: tab.url });
		await Promise.all([started.captured, started.resolved]);
	}, tabId);

	const panel = await context.newPage();
	panel.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
	panel.on("console", (message) => {
		if (message.type() === "error" || /Content Security Policy/i.test(message.text()))
			problems.push(`console: ${message.text()} (${message.location().url})`);
	});
	const mathWorkers = () => panel.workers().filter((each) => each.url().endsWith("/math-worker.js")).length;
	await panel.goto(`chrome-extension://${id}/panel.html?tab=${tabId}`);
	await panel.locator("#composer").waitFor({ state: "visible" });
	await panel.locator("#detach-page").click();
	// Chrome grants no clipboard permission to an extension page here: what Copy writes is recorded instead.
	await panel.evaluate(() => {
		Object.defineProperty(navigator.clipboard, "writeText", {
			value: async (text) => {
				globalThis.__copied = text;
			},
		});
	});
	const ask = async (question, text) => {
		await worker.evaluate((text) => globalThis.__piMath.answer(text), text);
		await panel.locator("#composer").fill(question);
		await panel.locator("#send").click();
	};
	const finished = (name) => poll(async () => (await panel.locator(".msg.live").count()) === 0, name, 60_000);

	// An answer without math, prices included, starts no math worker.
	await ask("Prices?", "It costs $5 and $10.");
	await finished("first answer finished");
	await sleep(300);
	check(
		"an answer without math shows its dollars as text and starts no math worker",
		mathWorkers() === 0 &&
			(await panel.locator(".msg.assistant .md").last().textContent()) === "It costs $5 and $10.",
	);

	await ask("Explain Bayes.", answer);
	await poll(() => panel.locator(".msg.live .md math").count(), "math in the live answer");
	check("a formula is typeset while the answer streams", true);
	await finished("math answer finished");
	const box = panel.locator(".msg.assistant").last();
	await poll(async () => (await box.locator(".md math").count()) === 5, "five formulas typeset");
	check("the math worker starts for the first formula", mathWorkers() === 1 || mathWorkers() === 2);

	const first = await box
		.locator(".md > p")
		.first()
		.evaluate((p) => ({
			maths: [...p.querySelectorAll("math")].map((math) => ({
				ns: math.namespaceURI,
				display: math.getAttribute("display"),
				fraction: math.querySelector("mfrac") !== null,
				height: math.getBoundingClientRect().height,
			})),
			text: p.textContent,
		}));
	check(
		"inline \\(…\\) and $$…$$ show as MathML in the sentence, with the prose on both sides",
		first.maths.length === 2 &&
			first.maths.every((math) => math.ns === "http://www.w3.org/1998/Math/MathML" && math.display === null) &&
			first.maths[0].fraction &&
			first.text.startsWith("Bayes: ") &&
			first.text.endsWith(" holds too."),
		first,
	);
	const displays = await box.locator(".md .math-display").evaluateAll((all) =>
		all.map((each) => ({
			tab: each.tabIndex,
			block: each.querySelector(":scope > math")?.getAttribute("display"),
			width: each.clientWidth,
			scroll: each.scrollWidth,
		})),
	);
	check(
		"display math shows as a block that can take focus, and a wide one scrolls sideways",
		displays.length === 2 &&
			displays.every((each) => each.tab === 0 && each.block === "block") &&
			displays[0].scroll <= displays[0].width &&
			displays[1].scroll > displays[1].width,
		displays,
	);
	const sources = await box
		.locator(".md code.math")
		.evaluateAll((all) => all.map((code) => [code.textContent, code.dataset.tex]));
	check(
		"a formula Temml cannot typeset, and one past the time limit, stay their source",
		sources.length === 2 &&
			sources[0][0] === String.raw`\(\frac{a}{\)` &&
			sources[1][0] === String.raw`\(${SLOW} x\)`,
		sources,
	);
	const started = Date.now();
	await panel.evaluate(() => 1);
	check("the panel stays responsive while a formula is too slow", Date.now() - started < 1000);
	const prices = await box.locator(".md > p").nth(1).textContent();
	check("prices and \\$ stay text", prices === "Prices stay text: costs $5 and $10, or $x$.", prices);
	const rtl = await box
		.locator(".md > p")
		.nth(3)
		.evaluate((p) => ({
			paragraph: getComputedStyle(p).direction,
			math: getComputedStyle(p.querySelector("math")).direction,
		}));
	check("math reads left to right in a right-to-left paragraph", rtl.paragraph === "rtl" && rtl.math === "ltr", rtl);
	check(
		"a latex fence stays code",
		(await box.locator(".md .code pre").last().textContent()) === "\\documentclass{article}",
	);
	const color = () =>
		box
			.locator(".md > p")
			.first()
			.evaluate((p) => [getComputedStyle(p).color, getComputedStyle(p.querySelector("math")).color]);
	// Scrolled up as a user would; the transcript otherwise keeps to its end.
	const shot = async (name) => {
		const top = () =>
			box
				.locator(".md > p")
				.first()
				.evaluate((p) => p.getBoundingClientRect().top);
		await box.hover();
		await poll(async () => {
			const at = await top();
			if (at >= 40 && at < 200) return true;
			await panel.mouse.wheel(0, at - 100);
			await sleep(100);
		}, "math in view");
		await panel.screenshot({ path: join(dir, name) });
	};
	const light = await color();
	check("math takes the text color", light[0] === light[1], light);
	await shot("light.png");

	await panel.emulateMedia({ colorScheme: "dark" });
	const dark = await color();
	check("and in the dark theme", dark[0] === dark[1] && dark[0] !== light[0], dark);
	await shot("dark.png");

	await panel.setViewportSize({ width: 260, height: 900 });
	const narrow = await panel.evaluate(() => ({
		page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
		display: [...document.querySelectorAll(".math-display")].map((each) => each.scrollWidth > each.clientWidth),
	}));
	check(
		"in a narrow panel the page does not scroll sideways; only wide display math does",
		narrow.page === 0 && narrow.display.at(-1) === true,
		narrow,
	);
	await shot("narrow.png");
	await panel.setViewportSize({ width: 400, height: 900 });

	await box.locator(".actions .text-button").first().click();
	const copied = await poll(() => panel.evaluate(() => globalThis.__copied), "copied");
	check("Copy copies the answer's Markdown, LaTeX included", copied === answer, [copied.length, answer.length]);

	check("no external requests", external.length === 0, external);
	check("no panel errors or CSP reports", problems.length === 0, problems);
	console.log(`${checks} checks passed.`);
} catch (error) {
	console.error("Problems:", problems);
	for (const page of context?.pages() ?? [])
		if (page.url().startsWith("chrome-extension:"))
			console.error(
				"Panel on failure:",
				await page
					.locator("body")
					.textContent()
					.catch(() => "unavailable"),
			);
	throw error;
} finally {
	await context?.close();
	await new Promise((resolve) => site.close(resolve));
	rmSync(profile, { recursive: true, force: true });
}
