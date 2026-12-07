import { checkContributionAccess } from "./contribution-access.ts";

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) {
    throw new Error(
      `Expected ${String(expected)}, received ${String(actual)}`,
    );
  }
}

Deno.test("owners may validate contributions in review states", () => {
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "under_review",
      "validate",
    ),
    "allowed",
  );
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "ai_rejected",
      "validate",
    ),
    "allowed",
  );
});

Deno.test("owners cannot revalidate already accepted contributions", () => {
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "ai_accepted",
      "validate",
    ),
    "invalid_status",
  );
});

Deno.test("owners may extract only supported contribution states", () => {
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "under_review",
      "extract",
    ),
    "allowed",
  );
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "ai_rejected",
      "extract",
    ),
    "allowed",
  );
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "ai_accepted",
      "extract",
    ),
    "allowed",
  );
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "admin_approved",
      "extract",
    ),
    "allowed",
  );
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      "owner",
      "draft",
      "extract",
    ),
    "invalid_status",
  );
});

Deno.test("non-owners cannot use service-role contribution operations", () => {
  assertEquals(
    checkContributionAccess(
      "other",
      "student",
      "owner",
      "under_review",
      "extract",
    ),
    "forbidden",
  );
  assertEquals(
    checkContributionAccess(
      "other",
      "student",
      "owner",
      "under_review",
      "validate",
    ),
    "forbidden",
  );
});

Deno.test("admins may perform authorized moderation operations", () => {
  assertEquals(
    checkContributionAccess(
      "admin",
      "admin",
      "owner",
      "draft",
      "extract",
    ),
    "allowed",
  );
  assertEquals(
    checkContributionAccess(
      "admin",
      "admin",
      "owner",
      "draft",
      "validate",
    ),
    "allowed",
  );
});

Deno.test("missing identities fail closed", () => {
  assertEquals(
    checkContributionAccess(
      "",
      "student",
      "owner",
      "under_review",
      "extract",
    ),
    "forbidden",
  );
  assertEquals(
    checkContributionAccess(
      "owner",
      "student",
      null,
      "under_review",
      "extract",
    ),
    "forbidden",
  );
});
