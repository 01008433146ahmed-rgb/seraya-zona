// Keep both entry points on the same Chromium flags, fixed ticks and strict PNG comparison.
import { verifyDeterminism } from '../scripts/verify_25d_determinism.mjs';
await verifyDeterminism();
