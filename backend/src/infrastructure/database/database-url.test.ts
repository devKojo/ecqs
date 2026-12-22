import { afterEach, describe, expect, it } from "vitest";
import { describeDatabaseTarget } from "./database-url";

const original = process.env.DATABASE_URL;
afterEach(() => {
  if (original === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = original;
});

describe("describeDatabaseTarget", () => {
  it("reports user, host, port and database without the password", () => {
    process.env.DATABASE_URL = "postgresql://me:s3cret@localhost:5432/mydb";
    const target = describeDatabaseTarget();
    expect(target).toBe("me@localhost:5432/mydb");
    expect(target).not.toContain("s3cret");
  });

  it("fails when DATABASE_URL is missing", () => {
    delete process.env.DATABASE_URL;
    expect(() => describeDatabaseTarget()).toThrow(/not set/);
  });

  it("fails on a malformed or non-Postgres URL", () => {
    process.env.DATABASE_URL = "not a url";
    expect(() => describeDatabaseTarget()).toThrow(/valid connection URL/);
    process.env.DATABASE_URL = "mysql://u:p@localhost:3306/db";
    expect(() => describeDatabaseTarget()).toThrow(/PostgreSQL/);
  });
});
