import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { type PageAccess, READ_PAGE } from "../src/background/page.ts";
import { pageExtension } from "../src/background/page-tools.ts";
import { systemPromptText } from "../src/background/system-prompt.ts";
import { ALL_ON, NO_AGENT, pageDeps } from "./fixtures/page-deps.ts";

const access: PageAccess = { ...NO_AGENT, frames: async () => [], text: async () => null, current: async () => null };

it("shows every installed section, tagged as sent, and every tool offered to the model (design 6.51)", async () => {
	const config = { current: { ...ALL_ON, tools: { ...ALL_ON.tools, script: "off" as const } } };
	const registry = createRegistry();
	registry.install(
		defineExtension({ name: "test.language", sections: [section("language", async () => "Reply in French.")] }),
	);
	registry.install(pageExtension(pageDeps(access, config).deps, config.current));
	const hidden = { parameters: { type: "object", properties: {} }, execute: async () => ({}) } as const;
	registry.install(
		defineExtension({
			name: "test.hidden",
			sections: [section("skipped", () => undefined), section("plain", () => "Untagged text.", { tag: false })],
			tools: [
				defineTool({ name: "deferred_tool", description: "Found by search.", deferred: true, ...hidden }),
				defineTool({ name: "tools_only", description: "Called by tools.", callers: ["tools"], ...hidden }),
			],
		}),
	);

	const text = await systemPromptText(registry, BACKGROUND_CONTEXT);

	expect(text.startsWith("<language>\nReply in French.\n</language>\n\n<page>\n")).toBe(true);
	expect(text).toContain("\n\nUntagged text.\n\n");
	expect(text).not.toContain("<skipped>");
	const offered = registry
		.snapshot()
		.tools()
		.filter(({ extension }) => extension.name === "piaside.page")
		.map(({ tool }) => tool);
	expect(offered.map((tool) => tool.name)).toContain(READ_PAGE);
	for (const tool of offered) expect(text).toContain(`\n\n${tool.name}\n${tool.description}`);
	expect(text).not.toContain("run_script");
	expect(text).not.toContain("deferred_tool");
	expect(text).not.toContain("tools_only");
});
