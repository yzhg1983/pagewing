// Temml's typesetting for the math worker (design 6.53), apart from the worker so the tests run the same code.

import temml from "temml";
import { copyTree, type MathTree } from "./math.ts";

/**
 * A plain copy of the MathML tree of `tex`; null if Temml cannot typeset it, or it is over `copyTree()`'s bounds. The
 * tree, not markup or DOM: the panel builds the DOM itself. No `trust`, so no \href, \includegraphics, \class, or
 * \style; no shared macros, so a \gdef does not reach the next formula; \rule and \kern at most 20 em or 200 pt.
 */
export function typeset(tex: string, display: boolean): MathTree | null {
	try {
		const root: unknown = temml.__renderToMathMLTree(tex, {
			displayMode: display,
			throwOnError: true,
			trust: false,
			annotate: false,
			maxSize: [20, 200],
		});
		return copyTree(root);
	} catch {
		return null;
	}
}
