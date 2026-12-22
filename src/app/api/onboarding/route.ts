import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { parseOnboardingPatch } from "@/lib/onboarding/patch";

// Shape da resposta (GET e PATCH): { settings: TenantSettings }.
// O cliente lê `d.settings?.onboarding_completed` — nunca o topo (BUG-001).

async function getUser() {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll() {},
      },
    },
  );
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

function createAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function serverError(message: string) {
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function GET() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const supabaseAdmin = createAdminClient();

  // Auto-initialize user data if DB triggers failed on signup.
  // Check & create subscription (fallback for broken trigger).
  // Erros reais viram 500 — nunca { settings: null } com 200, que o
  // cliente lia como "onboarding incompleto" e entrava em loop.
  const { data: sub, error: subError } = await supabaseAdmin
    .from("subscriptions")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (subError) return serverError(subError.message);

  if (!sub) {
    const { data: freePlan, error: planError } = await supabaseAdmin
      .from("plans")
      .select("id")
      .eq("slug", "free")
      .maybeSingle();
    if (planError) return serverError(planError.message);
    if (!freePlan) return serverError("Free plan not found");

    const { error: insertSubError } = await supabaseAdmin
      .from("subscriptions")
      .insert({
        user_id: user.id,
        plan_id: freePlan.id,
        status: "trial",
        trial_start: new Date().toISOString(),
        trial_end: new Date(Date.now() + 14 * 86400000).toISOString(),
      });
    // 23505 = corrida entre abas: outra requisição já criou. Ok seguir.
    if (insertSubError && insertSubError.code !== "23505") {
      return serverError(insertSubError.message);
    }
  }

  // Check & create tenant_settings (fallback for broken trigger).
  const { data: settings, error: settingsError } = await supabaseAdmin
    .from("tenant_settings")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();
  if (settingsError) return serverError(settingsError.message);
  if (settings) return NextResponse.json({ settings });

  const { data: newSettings, error: insertError } = await supabaseAdmin
    .from("tenant_settings")
    .insert({ user_id: user.id })
    .select()
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      // Corrida entre abas: relê a linha que a outra requisição criou.
      const { data: existing, error: rereadError } = await supabaseAdmin
        .from("tenant_settings")
        .select("*")
        .eq("user_id", user.id)
        .single();
      if (rereadError || !existing) {
        return serverError(rereadError?.message ?? "Settings not found");
      }
      return NextResponse.json({ settings: existing });
    }
    return serverError(insertError.message);
  }
  if (!newSettings) return serverError("Failed to create settings");

  return NextResponse.json({ settings: newSettings });
}

export async function PATCH(req: Request) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const supabaseAdmin = createAdminClient();

  // Metadata atual para o merge de industry/goal/metadata.
  const { data: current, error: currentError } = await supabaseAdmin
    .from("tenant_settings")
    .select("metadata")
    .eq("user_id", user.id)
    .maybeSingle();
  if (currentError) return serverError(currentError.message);

  const parsed = parseOnboardingPatch(body, current?.metadata);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  // Upsert: cria a linha se o trigger de signup não criou (antes o
  // update em 0 linhas retornava sucesso falso).
  const { data: settings, error } = await supabaseAdmin
    .from("tenant_settings")
    .upsert(
      {
        user_id: user.id,
        ...parsed.patch,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    )
    .select()
    .single();

  if (error) return serverError(error.message);
  if (!settings) return serverError("Failed to save settings");

  return NextResponse.json({ settings });
}
