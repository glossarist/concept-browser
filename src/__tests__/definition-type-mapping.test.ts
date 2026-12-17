// Definition type mapping (ISO 704:2022 §5.3, concept-model#110): the emitter
// writes the definition strategy as gl:hasDefinitionType (taxonomy IRI) or the
// compact definition_type; the mapped DetailedDefinition carries it natively.
import { describe, it, expect } from 'vitest';
import { conceptFromJson } from '../adapters/model-bridge';

function conceptDoc(def: Record<string, unknown>) {
  return {
    '@type': 'skos:Concept',
    '@id': 'https://glossarist.org/test/concept/1',
    'gl:identifier': '1',
    'gl:localizedConcept': {
      eng: {
        'gl:languageCode': 'eng',
        'gl:designation': [{ '@type': 'gl:Expression', 'gl:term': 'test term' }],
        'gl:definition': [def],
      },
    },
  };
}

describe('definition type mapping (ISO 704:2022 §5.3)', () => {
  it('maps the gl:hasDefinitionType taxonomy IRI to the enum value', () => {
    const doc = conceptDoc({
      'gl:content': 'A quantity kind.',
      'gl:hasDefinitionType': 'https://www.glossarist.org/ontologies/taxonomies/definition-type/partitive',
    });
    const lc = conceptFromJson(doc).localization('eng')!;
    expect(lc.definitions[0].type).toBe('partitive');
  });

  it('maps a bare enum value in definition_type', () => {
    const doc = conceptDoc({ 'gl:content': 'X.', definition_type: 'extensional' });
    const lc = conceptFromJson(doc).localization('eng')!;
    expect(lc.definitions[0].type).toBe('extensional');
  });

  it('leaves the type null when the wire carries none', () => {
    const doc = conceptDoc({ 'gl:content': 'Plain definition.' });
    const lc = conceptFromJson(doc).localization('eng')!;
    expect(lc.definitions[0].type).toBeNull();
  });
});
