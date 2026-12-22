import { describe, expect, it } from "vitest";
import { mergeAdminUsers } from "./users";

describe("mergeAdminUsers", () => {
  it("attaches subscription and plan by user_id/plan_id", () => {
    const users = mergeAdminUsers(
      [
        { user_id: "u1", email: "a@example.com" },
        { user_id: "u2", email: "b@example.com" },
      ],
      [{ user_id: "u1", plan_id: "p1", status: "active" }],
      [{ id: "p1", slug: "pro", name: "Pro" }],
    );

    expect(users[0].subscription).toMatchObject({
      status: "active",
      plan: { slug: "pro" },
    });
    // Profile without a subscription row gets null, not undefined,
    // matching the shape the admin page renders.
    expect(users[1].subscription).toBeNull();
  });

  it("keeps subscription with null plan when the plan row is missing", () => {
    const users = mergeAdminUsers(
      [{ user_id: "u1" }],
      [{ user_id: "u1", plan_id: "gone", status: "trial" }],
      [],
    );
    expect(users[0].subscription).toMatchObject({ status: "trial", plan: null });
  });

  it("returns an empty list for no profiles", () => {
    expect(mergeAdminUsers([], [{ user_id: "u1", plan_id: "p1" }], [])).toEqual(
      [],
    );
  });
});
