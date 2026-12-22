import { describe, expect, it } from "vitest";
import {
  isUniqueViolation,
  messageStatusPreviousStates,
} from "./webhook-guards";

describe("isUniqueViolation", () => {
  it("detects Postgres 23505 from PostgREST errors", () => {
    expect(
      isUniqueViolation({ code: "23505", message: "duplicate key value" }),
    ).toBe(true);
  });

  it("rejects other errors and non-objects", () => {
    expect(isUniqueViolation({ code: "23503" })).toBe(false);
    expect(isUniqueViolation({ message: "duplicate key value" })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
  });
});

describe("messageStatusPreviousStates", () => {
  it("only allows forward transitions along the ladder", () => {
    expect(messageStatusPreviousStates("sent")).toEqual(["sending"]);
    expect(messageStatusPreviousStates("delivered")).toEqual([
      "sending",
      "sent",
    ]);
    expect(messageStatusPreviousStates("read")).toEqual([
      "sending",
      "sent",
      "delivered",
    ]);
  });

  it("allows failed only from pre-delivery states", () => {
    expect(messageStatusPreviousStates("failed")).toEqual(["sending", "sent"]);
  });

  it("returns empty for the ladder start and unknown statuses", () => {
    expect(messageStatusPreviousStates("sending")).toEqual([]);
    expect(messageStatusPreviousStates("played")).toEqual([]);
    expect(messageStatusPreviousStates("")).toEqual([]);
  });
});
