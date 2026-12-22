// The app's only database connection comes from DATABASE_URL (read by Prisma). Fail fast when it is
// missing or malformed, and report where we are connecting (never the password).
export function describeDatabaseTarget(): string {
  const raw = process.env.DATABASE_URL;
  if (!raw) {
    throw new Error("DATABASE_URL is not set. Set it in backend/.env (see .env.example).");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("DATABASE_URL is not a valid connection URL (expected postgresql://user:password@host:port/db).");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error(`DATABASE_URL must be a PostgreSQL URL, got "${url.protocol}//".`);
  }
  return `${decodeURIComponent(url.username)}@${url.hostname}:${url.port || "5432"}${url.pathname}`;
}
