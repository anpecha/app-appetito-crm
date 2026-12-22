import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Tenant-isolation tests for the automation engine (BUG-006).
 *
 * The engine runs with the service-role client (RLS bypassed), so
 * every step must scope its writes/reads to the automation owner's
 * user_id. These tests drive runAutomationsForTrigger against an
 * in-memory fake of the PostgREST query builder and assert that a
 * step pointing at another tenant's rows cannot touch them.
 */

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
}));

vi.mock("./admin-client", () => ({
  supabaseAdmin: () => fakeDb,
}));

const sendTextMock = vi.hoisted(() =>
  vi.fn(async () => ({ whatsapp_message_id: "wamid.test" })),
);
vi.mock("./meta-send", () => ({
  engineSendText: sendTextMock,
  engineSendTemplate: vi.fn(async () => ({ whatsapp_message_id: "wamid.test" })),
}));

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: Row | Row[] | null = null;
  private wantRows = false;

  constructor(private table: string) {}

  private rows(): Row[] {
    state.tables[this.table] ??= [];
    return state.tables[this.table];
  }

  select() {
    this.wantRows = true;
    return this;
  }
  insert(payload: Row | Row[]) {
    this.op = "insert";
    this.payload = payload;
    return this;
  }
  update(payload: Row) {
    this.op = "update";
    this.payload = payload;
    return this;
  }
  upsert(payload: Row) {
    this.op = "upsert";
    this.payload = payload;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  is(column: string, value: unknown) {
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }
  gte(column: string, value: number) {
    this.filters.push((row) => Number(row[column]) >= value);
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }

  private matched(): Row[] {
    return this.rows().filter((row) => this.filters.every((f) => f(row)));
  }

  private execute(): { data: unknown; error: null; count?: number } {
    switch (this.op) {
      case "insert": {
        const inserted = (Array.isArray(this.payload)
          ? this.payload
          : [this.payload]
        ).map((row) => ({ id: `id-${Math.random()}`, ...row }));
        this.rows().push(...inserted);
        return { data: this.wantRows ? inserted : null, error: null };
      }
      case "upsert": {
        const row = { ...(this.payload as Row) };
        const exists = this.rows().some(
          (r) => r.contact_id === row.contact_id && r.tag_id === row.tag_id,
        );
        if (!exists) this.rows().push(row);
        return { data: null, error: null };
      }
      case "update": {
        const matched = this.matched();
        for (const row of matched) Object.assign(row, this.payload);
        return { data: this.wantRows ? matched : null, error: null };
      }
      case "delete": {
        const matched = new Set(this.matched());
        state.tables[this.table] = this.rows().filter((r) => !matched.has(r));
        return { data: null, error: null };
      }
      default: {
        const matched = this.matched();
        return { data: matched, error: null, count: matched.length };
      }
    }
  }

  async maybeSingle() {
    const { data } = this.execute();
    const rows = data as Row[];
    return { data: rows[0] ?? null, error: null };
  }
  async single() {
    const { data } = this.execute();
    const rows = data as Row[];
    return rows[0]
      ? { data: rows[0], error: null }
      : { data: null, error: { message: "no rows" } };
  }
  then<TResult>(
    onFulfilled: (value: ReturnType<FakeQuery["execute"]>) => TResult,
  ) {
    return Promise.resolve(this.execute()).then(onFulfilled);
  }
}

const fakeDb = {
  from: (table: string) => new FakeQuery(table),
  rpc: async () => ({ data: null, error: null }),
};

import { runAutomationsForTrigger } from "./engine";

const OWNER = "user-owner";
const OTHER = "user-other";

function seed(step: Row) {
  state.tables = {
    automations: [
      {
        id: "auto-1",
        user_id: OWNER,
        trigger_type: "new_message_received",
        trigger_config: {},
        is_active: true,
      },
    ],
    automation_steps: [
      {
        id: "step-1",
        automation_id: "auto-1",
        parent_step_id: null,
        branch: null,
        position: 0,
        ...step,
      },
    ],
    automation_logs: [],
    contacts: [
      { id: "contact-own", user_id: OWNER, name: "Own", company: "Old" },
      { id: "contact-other", user_id: OTHER, name: "Victim", company: "Safe" },
    ],
    tags: [
      { id: "tag-own", user_id: OWNER, name: "vip" },
      { id: "tag-other", user_id: OTHER, name: "vip" },
    ],
    contact_tags: [],
    conversations: [
      { id: "conv-own", user_id: OWNER, contact_id: "contact-own" },
      { id: "conv-other", user_id: OTHER, contact_id: "contact-other" },
    ],
  };
}

function lastLog(): Row {
  const logs = state.tables.automation_logs;
  return logs[logs.length - 1];
}

beforeEach(() => {
  sendTextMock.mockClear();
});

describe("automation engine tenant isolation (BUG-006)", () => {
  it("update_contact_field cannot write another tenant's contact", async () => {
    seed({
      step_type: "update_contact_field",
      step_config: { field: "company", value: "PWNED" },
    });
    await runAutomationsForTrigger({
      userId: OWNER,
      triggerType: "new_message_received",
      contactId: "contact-other",
      context: {},
    });
    const victim = state.tables.contacts.find((c) => c.id === "contact-other");
    expect(victim?.company).toBe("Safe");
    expect(lastLog().status).toBe("failed");
  });

  it("update_contact_field still works for the owner's contact", async () => {
    seed({
      step_type: "update_contact_field",
      step_config: { field: "company", value: "New Co" },
    });
    await runAutomationsForTrigger({
      userId: OWNER,
      triggerType: "new_message_received",
      contactId: "contact-own",
      context: {},
    });
    const own = state.tables.contacts.find((c) => c.id === "contact-own");
    expect(own?.company).toBe("New Co");
    expect(lastLog().status).toBe("success");
  });

  it("add_tag refuses another tenant's tag or contact", async () => {
    seed({ step_type: "add_tag", step_config: { tag_id: "tag-other" } });
    await runAutomationsForTrigger({
      userId: OWNER,
      triggerType: "new_message_received",
      contactId: "contact-own",
      context: {},
    });
    expect(state.tables.contact_tags).toEqual([]);
    expect(lastLog().status).toBe("failed");

    seed({ step_type: "add_tag", step_config: { tag_id: "tag-own" } });
    await runAutomationsForTrigger({
      userId: OWNER,
      triggerType: "new_message_received",
      contactId: "contact-other",
      context: {},
    });
    expect(state.tables.contact_tags).toEqual([]);
    expect(lastLog().status).toBe("failed");
  });

  it("send_message refuses a conversation_id from another tenant", async () => {
    seed({
      step_type: "send_message",
      step_config: { text: "hello" },
    });
    await runAutomationsForTrigger({
      userId: OWNER,
      triggerType: "new_message_received",
      contactId: "contact-own",
      context: { conversation_id: "conv-other" },
    });
    expect(sendTextMock).not.toHaveBeenCalled();
    expect(lastLog().status).toBe("failed");
  });
});
