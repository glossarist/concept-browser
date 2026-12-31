import { describe, it, expect } from 'vitest';
import { defsToJsonLd } from '../lib/jsonld-emitter';

// Content entries (definition / notes / examples / annotations) carry the
// dataset's entry type and entry-level provenance onto the wire (#346) —
// the keys the SPA's model-bridge already reads for the type (concept-model#110)
// and the shared ConceptSource shape for the sources.
describe('defsToJsonLd — content entries', () => {
  it('emits gl:content only when the entry carries no type or sources', () => {
    expect(defsToJsonLd([{ content: 'A quantity.' }])).toEqual([
      { '@type': 'gl:DetailedDefinition', 'gl:content': 'A quantity.' },
    ]);
  });

  it('emits the entry type as gl:hasDefinitionType', () => {
    const out = defsToJsonLd([{ content: 'Change in hue.', type: 'intensional' }]);
    expect(out).toEqual([
      { '@type': 'gl:DetailedDefinition', 'gl:content': 'Change in hue.', 'gl:hasDefinitionType': 'intensional' },
    ]);
  });

  it('emits entry-level sources in the ConceptSource wire shape', () => {
    const out = defsToJsonLd([{
      content: 'Note text.',
      type: 'intensional',
      sources: [{ type: 'authoritative', status: 'modified', origin: { ref: { source: 'ISO 9000:2015', id: '3.4.5' } } }],
    }]);
    expect(out[0]['gl:source']).toEqual([{
      '@type': 'gl:ConceptSource',
      'gl:sourceType': 'authoritative',
      'gl:sourceStatus': 'modified',
      'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'ISO 9000:2015', 'gl:id': '3.4.5' } },
    }]);
  });

  it('keeps dropping entries with no content', () => {
    expect(defsToJsonLd([{ type: 'intensional', content: '' }])).toEqual([]);
    expect(defsToJsonLd(null as unknown as unknown[])).toEqual([]);
  });
});
