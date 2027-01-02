/**
 * Formula bridge — JSON-LD → Formula (TS model).
 *
 * Wire format:
 *
 *   {
 *     "@type": "gl:Formula",
 *     "gl:id": "{id}",
 *     "gl:identifier": "Formula 5",
 *     "gl:caption": { ... },
 *     "gl:description": { ... },
 *     "gl:expression": { "eng": "E = mc^2", "fra": "E = mc^2" },
 *     "gl:notation": "latex" | "mathml" | "asciimath" | "unitsml" | ... (the
 *       Plurimath notation vocabulary — FORMULA_NOTATIONS mirroring the
 *       concept-model FormulaNotation enum),
 *     "gl:source": [ ... ]
 *   }
 */

import { Formula } from 'glossarist';
import { isType, pickField, localized } from './prefix';
import { sourcesFromJsonLd } from './source-bridge';
import { isFormulaNotation } from './types';

export function formulaFromJsonLd(doc: Record<string, unknown>): Formula | null {
  if (!isType(doc, 'Formula')) return null;

  const id = pickField<string>(doc, 'id') ?? '';
  if (!id) return null;

  const expression = localized(doc, 'expression');
  if (!expression) return null;

  // The notation is drawn from the Plurimath vocabulary (FORMULA_NOTATIONS).
  // An unknown or missing value is not guessed as LaTeX: it is omitted so
  // the renderer falls back to the raw source instead of mis-typesetting.
  const notationRaw = (pickField<string>(doc, 'notation') ?? '').trim().toLowerCase();
  const notation = isFormulaNotation(notationRaw) ? notationRaw : null;

  const identifier = pickField<string>(doc, 'identifier');
  const caption = localized(doc, 'caption');
  const description = localized(doc, 'description');
  const sources = sourcesFromJsonLd(pickField(doc, 'source'));

  return new Formula({
    id,
    expression: expression as any,
    ...(notation && { notation }),
    ...(identifier && { identifier }),
    ...(caption && { caption }),
    ...(description && { description }),
    ...(sources.length && { sources }),
  } as any);
}
