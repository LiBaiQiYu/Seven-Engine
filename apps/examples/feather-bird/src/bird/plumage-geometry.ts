import type { Mesh } from '@ure/geometry';
import type { Rig } from './rig';
import { SIDES } from './rig';
import { Builder } from './plumage-builder';
import { addContour, addGorget } from './plumage-contour';
import { addRestWing, addTail, addWing } from './plumage-wing';
import { buildFuzz, buildSkinMesh } from './plumage-fuzz';
import { mulberry32 } from './util';

export interface PlumageGeometry {
  contour: Mesh;
  flight: Mesh;
  fuzz: Mesh;
}

export function buildPlumageGeometry(rig: Rig): PlumageGeometry {
  const rng = mulberry32(rig.species.seed);
  const contour = new Builder();
  addContour(contour, rig, rng);
  addGorget(contour, rig, rng);
  const flight = new Builder();
  for (const side of SIDES) {
    addWing(flight, rig, side, rng);
    addRestWing(flight, rig, side, rng);
  }
  addTail(flight, rig, rng);
  const fuzz = buildFuzz(rig);
  return {
    contour: contour.build('bird.contour'),
    flight: flight.build('bird.flight'),
    fuzz: fuzz.build('bird.fuzz'),
  };
}

export { buildSkinMesh };
