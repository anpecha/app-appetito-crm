import { describe, expect, it } from "vitest";

import { parseOnboardingPatch } from "./patch";

describe("parseOnboardingPatch", () => {
  it("aceita os campos da whitelist com tipos corretos", () => {
    const result = parseOnboardingPatch(
      {
        company_name: "  Constech  ",
        company_size: "1-10",
        onboarding_completed: true,
        onboarding_step: 4,
        whatsapp_connected: false,
        first_contact_added: true,
      },
      {},
    );
    expect(result).toEqual({
      ok: true,
      patch: {
        company_name: "Constech",
        company_size: "1-10",
        onboarding_completed: true,
        onboarding_step: 4,
        whatsapp_connected: false,
        first_contact_added: true,
      },
    });
  });

  it("descarta chaves fora da whitelist (user_id, id, etc.)", () => {
    const result = parseOnboardingPatch(
      {
        user_id: "outro-usuario",
        id: "00000000-0000-0000-0000-000000000000",
        created_at: "2020-01-01",
        company_name: "Constech",
      },
      {},
    );
    expect(result).toEqual({ ok: true, patch: { company_name: "Constech" } });
  });

  it("mapeia industry/goal para metadata com merge, sem apagar outras chaves", () => {
    const result = parseOnboardingPatch(
      { industry: "Varejo", goal: "Vender mais" },
      { origem: "signup", industry: "Antigo" },
    );
    expect(result).toEqual({
      ok: true,
      patch: {
        metadata: { origem: "signup", industry: "Varejo", goal: "Vender mais" },
      },
    });
  });

  it("metadata enviado faz merge sobre o existente", () => {
    const result = parseOnboardingPatch(
      { metadata: { plano: "free" } },
      { industry: "Varejo" },
    );
    expect(result).toEqual({
      ok: true,
      patch: { metadata: { industry: "Varejo", plano: "free" } },
    });
  });

  it("não inclui metadata quando nenhum campo de metadata é enviado", () => {
    const result = parseOnboardingPatch(
      { onboarding_step: 1 },
      { industry: "Varejo" },
    );
    expect(result).toEqual({ ok: true, patch: { onboarding_step: 1 } });
  });

  it("rejeita tipos inválidos", () => {
    expect(parseOnboardingPatch({ onboarding_completed: "sim" }, {}).ok).toBe(false);
    expect(parseOnboardingPatch({ onboarding_step: 99 }, {}).ok).toBe(false);
    expect(parseOnboardingPatch({ onboarding_step: 1.5 }, {}).ok).toBe(false);
    expect(parseOnboardingPatch({ company_name: 42 }, {}).ok).toBe(false);
    expect(parseOnboardingPatch({ metadata: "x" }, {}).ok).toBe(false);
    expect(parseOnboardingPatch(null, {}).ok).toBe(false);
    expect(parseOnboardingPatch([], {}).ok).toBe(false);
  });

  it("rejeita corpo sem nenhum campo válido", () => {
    expect(parseOnboardingPatch({}, {}).ok).toBe(false);
    expect(parseOnboardingPatch({ user_id: "x" }, {}).ok).toBe(false);
  });

  it("string vazia vira null e null é aceito", () => {
    const result = parseOnboardingPatch(
      { company_size: "   ", industry: null },
      {},
    );
    expect(result).toEqual({
      ok: true,
      patch: { company_size: null, metadata: { industry: null } },
    });
  });
});
