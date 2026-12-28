// Read-only local files end to end (design 6.54): a scripted fake model calls the page tools on file:// pages that the
// user opened pi on with the toolbar button (Chrome 147, CDP Extensions.triggerAction). An HTML file is read at its top
// level only and refuses acting, the console, its screenshot, and another tab; another file is refused; a text
// file and a PDF are read and captured; an SVG file is not captured. With Allow access to file URLs off, the panel says
// how to turn it on, with a button to pi's details page. No request leaves the machine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

if (!process.env.CHROME) throw new Error("Set CHROME to a Chrome for Testing 147+ executable.");
const repo = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "pi-local-files-"));
const ext = join(dir, "ext");
const files = join(dir, "files");
const profiles = [];
console.log("Artifacts:", dir);
// The installed dist/ and the user's Chrome profile are never touched.
mkdirSync(ext);
mkdirSync(files);
const common = {
	absWorkingDir: repo,
	bundle: true,
	format: "esm",
	platform: "browser",
	target: "chrome140",
	splitting: false,
	logLevel: "warning",
	outdir: ext,
};
await build({ ...common, entryPoints: { background: "src/background/main.ts" } });
await build({ ...common, entryPoints: { panel: "src/panel/panel.ts", diagnostics: "src/diagnostics/diagnostics.ts" } });
cpSync(join(repo, "static"), ext, { recursive: true });
// English labels; localization.mjs tests both full catalogs.
rmSync(join(ext, "_locales/zh_CN"), { recursive: true });
// A disposable self-signed certificate for the loopback fake provider; no key fixture or real credentials.
execFileSync(
	"openssl",
	[
		"req",
		"-x509",
		"-newkey",
		"rsa:2048",
		"-nodes",
		"-days",
		"1",
		"-subj",
		"/CN=openrouter.ai",
		"-keyout",
		join(dir, "key.pem"),
		"-out",
		join(dir, "cert.pem"),
	],
	{ stdio: "ignore" },
);
const check = (name, ok, detail = "") => {
	console.log(
		`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === "" ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 2000)}`}`,
	);
	if (!ok) process.exitCode = 1;
};
// The model follows `script`: each request takes the next step, `{text?, calls: [[name, args], ...]}` or a function of the
// results so far that returns one; then it answers `final`. It records each tool result and the
// images of each request.
let script = [];
let final = "Done.";
const results = [];
let requestImages = [];
let callIds = 0;
const provider = createServer(
	{ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) },
	(req, res) => {
		res.setHeader("access-control-allow-origin", "*");
		res.setHeader("access-control-allow-headers", "*");
		if (req.method === "OPTIONS") return res.end();
		if (!(req.method === "POST" && req.url.endsWith("/chat/completions"))) {
			res.writeHead(404, { "content-type": "application/json" });
			return res.end('{"error":{"message":"not found"}}');
		}
		let body = "";
		req.on("data", (data) => {
			body += data;
		});
		req.on("end", async () => {
			const request = JSON.parse(body);
			const { messages } = request;
			requestImages = messages.flatMap((message) =>
				Array.isArray(message.content)
					? message.content.filter((part) => part.type === "image_url").map((part) => part.image_url.url)
					: [],
			);
			const names = new Map(
				messages.flatMap((message) => (message.tool_calls ?? []).map((call) => [call.id, call.function.name])),
			);
			const lastAnswer = messages.findLastIndex((message) => message.role === "assistant");
			for (const message of messages.slice(lastAnswer + 1)) {
				if (message.role !== "tool") continue;
				const text =
					typeof message.content === "string"
						? message.content
						: message.content.map((part) => part.text ?? "").join("");
				results.push({ name: names.get(message.tool_call_id), text });
			}
			let step = script.shift();
			if (typeof step === "function") {
				try {
					step = step(results);
				} catch (error) {
					console.log("STEP FAILED", error.message, JSON.stringify(results.slice(-2)).slice(0, 1500));
					process.exitCode = 1;
					step = undefined;
				}
			}
			res.writeHead(200, { "content-type": "text/event-stream" });
			const chunk = (delta, finish) =>
				`data: ${JSON.stringify({ id: "gen", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
			if (step === undefined) {
				res.write(chunk({ role: "assistant", content: final }, null));
				res.write(chunk({}, "stop"));
			} else {
				const tool_calls = step.calls.map(([name, args], index) => ({
					index,
					id: `call_${++callIds}`,
					type: "function",
					function: { name, arguments: JSON.stringify(args ?? {}) },
				}));
				res.write(chunk({ role: "assistant", ...(step.text ? { content: step.text } : {}), tool_calls }, null));
				res.write(chunk({}, "tool_calls"));
			}
			res.end("data: [DONE]\n\n");
		});
	},
);
await new Promise((resolve) => provider.listen(8443, "127.0.0.1", resolve));

/** A PDF of one page per line of `lines`, in Helvetica. */
function pdfOf(lines) {
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		`<< /Type /Pages /Kids [${lines.map((_, k) => `${4 + 2 * k} 0 R`).join(" ")}] /Count ${lines.length} >>`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	for (const [k, line] of lines.entries()) {
		const content = `BT /F1 18 Tf 20 100 Td (${line}) Tj ET`;
		objects.push(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents ${5 + 2 * k} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
			`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
		);
	}
	let out = "%PDF-1.4\n";
	const offsets = objects.map((object, k) => {
		const at = out.length;
		out += `${k + 1} 0 obj\n${object}\nendobj\n`;
		return at;
	});
	const xref = out.length;
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const at of offsets) out += `${String(at).padStart(10, "0")} 00000 n \n`;
	return `${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
// The files on "the user's computer": an HTML file with a frame of another file, that other file, a text file, a PDF,
// and an SVG drawing.
writeFileSync(
	join(files, "notes.html"),
	`<!doctype html><title>Notes</title><h1>Meeting notes</h1><p>Ship the local files work.</p>
<button>Do it</button><iframe src="frame.html"></iframe>`,
);
writeFileSync(join(files, "frame.html"), "<!doctype html><title>Frame</title><p>Secret in the frame</p>");
writeFileSync(join(files, "other.html"), "<!doctype html><title>Other file</title><p>Another file</p>");
writeFileSync(join(files, "plain.txt"), "Plain text on disk\n");
writeFileSync(join(files, "paper.pdf"), pdfOf(["Page one of the local paper", "Page two"]));
writeFileSync(
	join(files, "drawing.svg"),
	'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>',
);
const file = (name) => pathToFileURL(join(files, name)).href;

const pagesServer = createHttp((_, res) => res.end("<!doctype html><title>Site page</title><p>On a site</p>"));
await new Promise((resolve) => pagesServer.listen(8602, "127.0.0.1", resolve));
const A = "http://a.test:8602";

/** Chrome on `profile`, or on a new one. */
async function launch(profile = mkdtempSync(join(dir, "profile-"))) {
	if (!profiles.includes(profile)) profiles.push(profile);
	const manifest = JSON.parse(readFileSync(join(repo, "static/manifest.json"), "utf8"));
	manifest.host_permissions = ["https://openrouter.ai/*", "http://a.test/*"];
	writeFileSync(join(ext, "manifest.json"), JSON.stringify(manifest, null, "\t"));
	// An extension loaded with --load-extension starts with Allow access to file URLs on.
	const context = await chromium.launchPersistentContext(profile, {
		executablePath: process.env.CHROME,
		headless: false,
		ignoreHTTPSErrors: true,
		viewport: null,
		args: [
			"--headless=new",
			"--enable-unsafe-extension-debugging",
			"--disable-background-networking",
			"--disable-component-update",
			"--disable-sync",
			`--disable-extensions-except=${ext}`,
			`--load-extension=${ext}`,
			"--host-resolver-rules=MAP openrouter.ai 127.0.0.1:8443, MAP a.test 127.0.0.1:8602, MAP * ~NOTFOUND",
			"--no-proxy-server",
			"--ignore-certificate-errors",
			"--window-size=1280,900",
		],
	});
	return { context, profile };
}

/** The extension's worker, once its session is ready. */
async function workerOf(context) {
	const find = () => context.serviceWorkers().find((w) => w.url().endsWith("/background.js"));
	const worker =
		find() ?? (await context.waitForEvent("serviceworker", { predicate: (w) => w.url().endsWith("/background.js") }));
	await poll(
		() =>
			worker
				.evaluate(async () => {
					const { browserSession } = await chrome.storage.session.get("browserSession");
					return typeof browserSession === "string" && browserSession.length > 0;
				})
				.catch(() => false),
		"worker ready",
	);
	return worker;
}

async function poll(test, what, timeout = 10_000) {
	const end = Date.now() + timeout;
	for (;;) {
		const value = await test();
		if (value) return value;
		if (Date.now() > end) throw new Error(`timed out: ${what}`);
		await sleep(100);
	}
}

const parse = (raw) => {
	try {
		return JSON.parse(raw);
	} catch {
		return { error: raw };
	}
};

const LOCAL_TOOL = "pi only reads files on your computer: it cannot act on them, run scripts, or go to another file.";
const LOCAL_OTHER =
	"pi reads only the file on your computer that the user opened pi on. Ask the user to open pi on this file.";
const LOCAL_TAB =
	"While a file on the user's computer is attached, pi works on its tab only. Answer from it, or ask the user to open pi on the other tab.";
const LOCAL_SHOT = "pi cannot take a screenshot of an HTML or SVG file on your computer; read it with read_page.";

let context;
try {
	let profile;
	({ context, profile } = await launch());
	let worker = await workerOf(context);
	const id = new URL(worker.url()).host;
	const version = context.browser().version();
	console.log(`chrome ${version}`);
	assert(Number.parseInt(version, 10) >= 147, "Chrome 147+ is required for toolbar clicks.");
	check(
		"Allow access to file URLs starts on",
		await worker.evaluate(() => chrome.extension.isAllowedFileSchemeAccess()),
	);

	const tabOf = (page) => worker.evaluate(async (url) => (await chrome.tabs.query({ url }))[0]?.id, page.url());
	// Without the tabs permission, a file's URL matches no query: the file's tab is the only tab of the first window.
	const firstTab = () => worker.evaluate(async () => (await chrome.tabs.query({ windowType: "normal" }))[0]?.id);
	let cdp = await context.browser().newBrowserCDPSession();
	/**
	 * The user clicks pi's toolbar button on `page`: Chrome grants activeTab, and pi attaches the page, which the panel
	 * names by `title`, or by its URL where Chrome titles the tab so (a text file, a PDF, an image).
	 */
	const click = async (page, panel, title) => {
		await page.bringToFront();
		const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{}] });
		const target = targetInfos.find((info) => info.type === "tab" && info.url === page.url());
		await cdp.send("Extensions.triggerAction", { id, targetId: target.targetId });
		if (title !== undefined)
			await panel
				.waitForFunction(
					([title, url]) => [title, url].includes(document.getElementById("page-text").textContent),
					[title, page.url()],
					{ timeout: 10_000 },
				)
				.catch(async (error) => {
					console.log("page row:", JSON.stringify(await panel.textContent("#page-text")));
					throw error;
				});
	};
	/** Saves the fake OpenRouter key on the setup card and picks a model the fake provider serves. */
	async function setUp(panel) {
		await panel.waitForSelector("#setup:not([hidden])");
		// The fake provider stands in for openrouter.ai; the card starts on the first provider, OpenAI.
		await panel.click('#setup-providers label:has-text("OpenRouter")');
		await panel.fill("#setup-key .key-field input", "sk-or-e2e-fake");
		await panel.click("#setup-key button.primary");
		await panel.waitForSelector("#setup", { state: "hidden" });
		// The fake provider serves chat completions only; OpenRouter's Anthropic models go through Anthropic's messages
		// API.
		await panel.click("#model");
		await panel.fill("#model-filter", "gpt mini latest");
		await panel.click('#model-list [title="openrouter/~openai/gpt-mini-latest"]');
		await panel.waitForSelector("#model-popup", { state: "hidden" });
	}
	let turns = 0;
	/** Sends `text` with these model steps; `during` runs while the answer goes on. Returns the results of the turn. */
	async function turn(panel, text, steps, during) {
		script = [...steps];
		final = `Done ${++turns}.`;
		const before = results.length;
		await panel.fill("#composer", text);
		await panel.press("#composer", "Enter");
		await during?.();
		await panel.waitForFunction(
			(done) => [...document.querySelectorAll(".msg.assistant .md")].some((node) => node.textContent.includes(done)),
			final,
			{ timeout: 45_000 },
		);
		return results.slice(before);
	}
	const shot = (args = {}) => ({ calls: [["screenshot_page", args]] });
	const one = (name, args = {}) => ({ calls: [[name, args]] });
	/** The colour at (`x`, `y`) of the newest image the provider got, in its pixels, and the image's size. */
	const pixel = (x, y) =>
		worker.evaluate(
			async ([url, x, y]) => {
				const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (char) => char.charCodeAt(0));
				const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
				const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
				const drawing = canvas.getContext("2d");
				drawing.drawImage(bitmap, 0, 0);
				const [r, g, b] = drawing.getImageData(Math.round(x), Math.round(y), 1, 1).data;
				return { r, g, b, width: bitmap.width, height: bitmap.height };
			},
			[requestImages.at(-1), x, y],
		);
	const white = (color) => color != null && color.r > 240 && color.g > 240 && color.b > 240;

	let web = context.pages()[0] ?? (await context.newPage());
	await web.goto(file("notes.html"));
	const tab = await firstTab();
	// In a window of its own: the file stays in front of its window.
	const panelUrl = `chrome-extension://${id}/panel.html?tab=${tab}`;
	await worker.evaluate((url) => chrome.windows.create({ url, width: 380, height: 760 }), panelUrl);
	let panel = await poll(async () => context.pages().find((page) => page.url() === panelUrl), "panel window");
	await setUp(panel);
	await click(web, panel, "Notes");

	// An HTML file: read at its top level, not its frame.
	let got = await turn(panel, "Read", [one("read_page")]);
	let text = got[0]?.text ?? "";
	check(
		"read_page reads the file at its top level only",
		text.includes("Ship the local files work.") && !text.includes("Secret in the frame"),
		got,
	);
	got = await turn(panel, "Observe", [one("observe_page")]);
	check("observe_page outlines the file", (got[0]?.text ?? "").includes("Do it"), got);
	got = await turn(panel, "Wait", [one("wait_on_page", { until: { text: "Meeting notes" } })]);
	check("wait_on_page waits on the file", parse(got[0]?.text ?? "").met === true, got);
	got = await turn(panel, "Refused", [
		one("act_on_page", { action: "scroll", direction: "down", summary: "Scroll" }),
		one("read_console_messages"),
		shot(),
	]);
	check(
		"acting and the console are refused; the HTML file's screenshot too",
		got.length === 3 &&
			got[0].text.includes(LOCAL_TOOL) &&
			got[1].text.includes(LOCAL_TOOL) &&
			got[2].text.includes(LOCAL_SHOT),
		got,
	);
	check("no site card shows for the file", (await panel.locator(".ask-card").count()) === 0);

	// Another tab, while the file is attached. run_script is not offered without Allow User Scripts; the unit test
	// covers its refusal.
	const site = await context.newPage();
	await site.goto(`${A}/`);
	const siteTab = await tabOf(site);
	await web.bringToFront();
	got = await turn(panel, "Other tab", [one("read_page", { tab: siteTab }), one("list_tabs")]);
	check(
		"another tab is refused; the file's tabs are listed, with its path",
		got[0]?.text?.includes(LOCAL_TAB) && (got[1]?.text ?? "").includes(file("notes.html")),
		got,
	);
	await site.close();

	// The tab goes to another file: not the one the user opened pi on.
	await web.goto(file("other.html"));
	got = await turn(panel, "Other file", [one("read_page"), one("observe_page")]);
	check(
		"another file in the tab is refused",
		got[0]?.text?.includes(LOCAL_OTHER) && got[1]?.text?.includes(LOCAL_OTHER),
		got,
	);
	// Back on the file, with a fragment: the same file.
	await web.goto(`${file("notes.html")}#part`);
	got = await turn(panel, "Back", [one("read_page")]);
	check("the same file with a fragment is read", (got[0]?.text ?? "").includes("Ship the local files work."), got);

	// A text file: read and captured.
	await panel.click("#new-chat");
	await web.goto(file("plain.txt"));
	await click(web, panel, "plain.txt");
	got = await turn(panel, "Text", [one("read_page"), shot()]);
	check(
		"a text file is read and captured",
		(got[0]?.text ?? "").includes("Plain text on disk") && parse(got[1]?.text ?? "").width > 0,
		got,
	);

	// An SVG file runs no frame check: not captured.
	await panel.click("#new-chat");
	await web.goto(file("drawing.svg"));
	await click(web, panel, "drawing.svg");
	got = await turn(panel, "SVG", [shot()]);
	check("an SVG file is not captured", got[0]?.text?.includes(LOCAL_SHOT), got);

	// A PDF: the local message, and its screenshot once drawn.
	await panel.click("#new-chat");
	await web.goto(file("paper.pdf"));
	await click(web, panel, "paper.pdf");
	got = await turn(panel, "PDF", [one("read_page")]);
	text = got[0]?.text ?? "";
	check(
		"read_page on a local PDF says to ask the user to scroll",
		text.startsWith("Cannot read the page: it is a PDF in Chrome's PDF viewer") &&
			text.includes("ask the user to scroll to it") &&
			!text.includes("#page=N"),
		got,
	);
	let drawn = false;
	await poll(
		async () => {
			got = await turn(panel, "PDF screenshot", [shot()]);
			const result = parse(got[0]?.text ?? "");
			drawn = result.width > 0 && white(await pixel(450, 300));
			return drawn || result.width === undefined;
		},
		"the PDF drawn",
		20_000,
	).catch(() => {});
	check("a screenshot of a local PDF shows it, once drawn", drawn, got);

	// Allow access to file URLs off. A running worker keeps the answer it read, so Chrome starts again on the profile.
	const details = await context.newPage();
	await details.goto(`chrome://extensions/?id=${id}`);
	const toggle = details.locator("#allow-on-file-urls");
	await toggle.click();
	await poll(async () => (await toggle.getAttribute("checked")) === null, "the toggle off");
	await context.close();
	({ context } = await launch(profile));
	worker = await workerOf(context);
	check(
		"Allow access to file URLs stays off",
		!(await worker.evaluate(() => chrome.extension.isAllowedFileSchemeAccess())),
	);
	const reopened = context.pages()[0] ?? (await context.newPage());
	await reopened.goto(file("notes.html"));
	web = reopened;
	cdp = await context.browser().newBrowserCDPSession();
	const fileTab = await firstTab();
	panel = await context.newPage();
	await panel.goto(`chrome-extension://${id}/panel.html?tab=${fileTab}`);
	await panel.waitForSelector("#composer");
	await click(web, panel);
	await panel.waitForSelector("#notice:not([hidden])", { timeout: 10_000 }).catch(async (error) => {
		const capture = await worker.evaluate(async () => JSON.stringify(await chrome.storage.session.get(null)));
		console.log(
			"page row:",
			JSON.stringify(await panel.textContent("#page-text")),
			"session:",
			capture.slice(0, 1500),
		);
		throw error;
	});
	check(
		"the panel says how to let pi read the file, with a button",
		(await panel.textContent("#notice-text")).includes("turn on Allow access to file URLs") &&
			(await panel.isVisible("#notice-details")),
	);
	await panel.screenshot({ path: join(dir, "shot-file-access-off.png") });
	// An unreadable page attaches nothing, as on a site; the unit test covers a file attached before the switch went off.
	got = await turn(panel, "Off", [one("read_page")]);
	check("read_page finds no page attached", (got[0]?.text ?? "").startsWith("No readable page is attached"), got);
	const opened = context.waitForEvent("page");
	await panel.click("#notice-details");
	check("the button opens pi's details page", (await opened).url().startsWith(`chrome://extensions/?id=${id}`));
} catch (error) {
	check("run", false, error.stack);
	for (const page of context?.pages() ?? [])
		await page
			.screenshot({ path: join(dir, `fail-${page.url().split("/").pop().slice(0, 30)}.png`) })
			.catch(() => {});
} finally {
	await context?.close();
	provider.close();
	pagesServer.close();
	for (const profile of profiles) rmSync(profile, { recursive: true, force: true });
}
