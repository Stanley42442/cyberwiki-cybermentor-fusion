import {
  createLecturerInviteToken,
  hashLecturerInviteToken,
  isLecturerInviteToken,
  lecturerInviteEmailMatches,
  normalizeLecturerInviteEmail,
} from "./lecturer-invites.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(
      "Expected " + String(expected) + ", received " + String(actual),
    );
  }
}

function assert(condition: boolean): void {
  if (!condition) throw new Error("Assertion failed");
}

Deno.test("lecturer invite token is high-entropy URL-safe and hashed", async () => {
  const token = createLecturerInviteToken();
  assert(isLecturerInviteToken(token));
  assertEquals(token.length, 43);
  assert(token !== createLecturerInviteToken());

  const hash = await hashLecturerInviteToken(token);
  assertEquals(hash.length, 64);
  assert(/^[a-f0-9]{64}$/.test(hash));
});

Deno.test("lecturer invite rejects malformed tokens", async () => {
  assertEquals(isLecturerInviteToken(""), false);
  assertEquals(isLecturerInviteToken("a".repeat(64)), false);

  let rejected = false;
  try {
    await hashLecturerInviteToken("not-a-token");
  } catch {
    rejected = true;
  }
  assert(rejected);
});

Deno.test("lecturer invite email is normalized and optional", () => {
  assertEquals(normalizeLecturerInviteEmail(null), null);
  assertEquals(
    normalizeLecturerInviteEmail("  LECTURER@Example.COM "),
    "lecturer@example.com",
  );

  let rejected = false;
  try {
    normalizeLecturerInviteEmail("not-an-email");
  } catch {
    rejected = true;
  }
  assert(rejected);
});

Deno.test("email-bound invites cannot be redeemed by another address", () => {
  assert(lecturerInviteEmailMatches(null, "anyone@example.com"));
  assert(
    lecturerInviteEmailMatches("lecturer@example.com", "LECTURER@example.com"),
  );
  assertEquals(
    lecturerInviteEmailMatches("lecturer@example.com", "other@example.com"),
    false,
  );
});
