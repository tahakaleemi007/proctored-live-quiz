import crypto from "crypto";
import { NextRequest } from "next/server";

const FALLBACK_SECRET = "dev-only-insecure-fallback-secret-change-in-prod";

function getSigningSecret(): string {
  return process.env.APP_SIGNING_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || FALLBACK_SECRET;
}

export function generateRandomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function hashToken(token: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(token)
    .digest("hex");
}

export function generateRoomCode(): string {
  const code = crypto.randomInt(100000, 1000000);
  return String(code);
}

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function extractClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export function hostCookieName(roomCode: string): string {
  return `pq_host_${roomCode}`;
}

export function participantCookieName(roomCode: string): string {
  return `pq_part_${roomCode}`;
}
