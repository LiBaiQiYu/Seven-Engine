import { WGSL_FEATHER_FRAGMENT } from './wgsl-feather-fragment';
import { WGSL_FEATHER_VERTEX } from './wgsl-feather-vertex';

export { WGSL_FEATHER_FRAGMENT, WGSL_FEATHER_VERTEX };

/** Complete procedural feather card WGSL module (ADR-0107). */
export const WGSL_FEATHER = WGSL_FEATHER_VERTEX + '\n' + WGSL_FEATHER_FRAGMENT;
