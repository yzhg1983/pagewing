// The system prompt the next answer gets, as text for Settings > Advanced > System prompt (design 6.51): every section
// and tool installed in the registry, rendered as pi-durable renders them before a request. Tools are in registry order;
// an existing chat may get them in another, since pi-durable appends a re-offered or changed tool after the others.

import type { Context } from "@earendil-works/chord/context";
import type { PromptInput, RegistryReader } from "@earendil-works/pi-durable";

/** Every installed section, tagged as pi-durable tags it, then every tool offered to the model with its description. */
export async function systemPromptText(registry: RegistryReader, context: Context): Promise<string> {
	const snapshot = registry.snapshot();
	// Pagewing's sections read nothing of the request, and there is no request here to give them; a section that reads
	// the input would fail here.
	const input = {} as PromptInput;
	const parts: string[] = [];
	for (const { section } of snapshot.sections()) {
		const text = await section.render(input, context);
		if (text !== undefined) parts.push(section.tag === false ? text : `<${section.key}>\n${text}\n</${section.key}>`);
	}
	for (const { tool } of snapshot.tools())
		if (tool.deferred === undefined && (tool.callers?.includes("model") ?? true))
			parts.push(`${tool.name}\n${tool.description}`);
	return parts.join("\n\n");
}
