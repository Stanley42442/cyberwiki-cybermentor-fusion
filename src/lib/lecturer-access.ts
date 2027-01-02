export function canAccessLecturerWorkspace(tier: string | null | undefined): boolean { return tier === "lecturer" || tier === "admin"; }
