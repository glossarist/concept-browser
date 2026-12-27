/**
 * shacl-shapes.ts — read the shape set a register is held to (issue #338).
 *
 * The verification receipt names the SHACL shapes that apply to a
 * register's artifacts so a reader of a static site can see what the data
 * is measured against, even when the build itself ran no gate. Counting is
 * one parse of the vendored shapes file per build — never per concept.
 */

import { readFileSync } from 'fs';
import { Parser as N3Parser } from 'n3';

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SHACL_NODE_SHAPE = 'http://www.w3.org/ns/shacl#NodeShape';

/**
 * Number of distinct `sh:NodeShape` declarations in a shapes file.
 *
 * Returns `null` when the file cannot be read or parsed — the receipt
 * then carries an absent shape count rather than a fabricated one.
 */
export async function readShaclShapeCount(shapesPath: string): Promise<number | null> {
  let text: string;
  try {
    text = readFileSync(shapesPath, 'utf8');
  } catch {
    return null;
  }

  const shapeIds = new Set<string>();
  const parser = new N3Parser({ baseIRI: `file://${shapesPath}` });
  try {
    await new Promise<void>((resolve, reject) => {
      parser.parse(text, (err, quad) => {
        if (err) {
          reject(err);
          return;
        }
        if (quad) {
          if (quad.predicate.value === RDF_TYPE && quad.object.value === SHACL_NODE_SHAPE) {
            shapeIds.add(quad.subject.value);
          }
        } else {
          resolve();
        }
      });
    });
  } catch {
    return null;
  }

  return shapeIds.size;
}
