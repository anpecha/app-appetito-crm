import { describe, expect, it } from "vitest";

import {
  createRecoveryMarker,
  verifyRecoveryMarker,
  RECOVERY_MARKER_TTL_SECONDS,
} from "./recovery-marker";

const SECRET = "test-secret";
const NOW = 1_700_000_000_000;

describe("recovery marker", () => {
  it("aceita marcador recém-emitido", () => {
    const marker = createRecoveryMarker(SECRET, NOW);
    expect(verifyRecoveryMarker(marker, SECRET, NOW)).toBe(true);
  });

  it("rejeita marcador expirado", () => {
    const marker = createRecoveryMarker(SECRET, NOW);
    const later = NOW + (RECOVERY_MARKER_TTL_SECONDS + 1) * 1000;
    expect(verifyRecoveryMarker(marker, SECRET, later)).toBe(false);
  });

  it("rejeita assinatura forjada ou segredo errado", () => {
    const marker = createRecoveryMarker(SECRET, NOW);
    expect(verifyRecoveryMarker(marker, "outro-segredo", NOW)).toBe(false);
    const [v, exp] = marker.split(".");
    expect(verifyRecoveryMarker(`${v}.${exp}.forjado`, SECRET, NOW)).toBe(false);
    // Expiração adulterada invalida a assinatura.
    expect(
      verifyRecoveryMarker(`${v}.${Number(exp) + 99999}.${marker.split(".")[2]}`, SECRET, NOW),
    ).toBe(false);
  });

  it("rejeita valores ausentes ou malformados", () => {
    expect(verifyRecoveryMarker(undefined, SECRET, NOW)).toBe(false);
    expect(verifyRecoveryMarker(null, SECRET, NOW)).toBe(false);
    expect(verifyRecoveryMarker("", SECRET, NOW)).toBe(false);
    expect(verifyRecoveryMarker("1", SECRET, NOW)).toBe(false);
    expect(verifyRecoveryMarker(createRecoveryMarker(SECRET, NOW), undefined, NOW)).toBe(false);
  });
});
