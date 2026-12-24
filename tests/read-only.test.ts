import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { comment, request, user } from "../src/db/schema";
import { createUser, setup, signedIn, submitRequest } from "./helpers";

/** A board with one request, closed after it was submitted. */
async function closedBoard() {
  const ctx = setup();
  const alice = await signedIn(ctx);
  const id = await submitRequest(alice.browser);
  ctx.deps.config.readOnly = true;
  return { ctx, alice, id };
}

describe("read-only mode", () => {
  test("is off by default", () => {
    expect(setup().deps.config.readOnly).toBe(false);
    expect(setup({ READ_ONLY: "true" }).deps.config.readOnly).toBe(true);
    expect(() => setup({ READ_ONLY: "yes" })).toThrow("READ_ONLY");
  });

  test("keeps requests readable and points visitors to GitHub", async () => {
    const { ctx, id } = await closedBoard();
    const visitor = ctx.browser();
    for (const path of ["/", `/requests/${id}`, `/requests/${id}/comments`, "/feed.xml", "/login"]) {
      expect((await visitor.get(path)).status).toBe(200);
    }
    await visitor.get("/");
    expect(visitor.lastHtml).toContain("https://github.com/usekaneo/kaneo/issues");
    expect(visitor.lastHtml).not.toContain('href="/requests/new"');
    expect(visitor.lastHtml).not.toContain("Sign in to vote");
    await visitor.get(`/requests/${id}`);
    expect(visitor.lastHtml).toContain("Comments are closed.");
    await visitor.get("/login");
    expect(visitor.lastHtml).not.toContain("/register");
    expect(visitor.lastHtml).toContain("/forgot-password");
  });

  test("rejects posts, votes, comments and edits", async () => {
    const { ctx, alice, id } = await closedBoard();
    await alice.browser.get("/");
    const writes: [string, Record<string, string>][] = [
      ["/requests", { title: "Another", body: "Idea" }],
      [`/requests/${id}/vote`, { value: "1" }],
      [`/requests/${id}/comments`, { body: "Hello" }],
      [`/requests/${id}/edit`, { title: "Changed", body: "Changed" }],
    ];
    for (const [path, form] of writes) expect((await alice.browser.post(path, form)).status).toBe(403);
    for (const path of ["/requests/new", `/requests/${id}/edit`]) expect((await alice.browser.get(path)).status).toBe(403);

    const rows = ctx.deps.db.select().from(request).all();
    expect(rows.length).toBe(1);
    expect(rows[0]!.title).toBe("Dark mode");
    expect(rows[0]!.voteCount).toBe(0);
    expect(ctx.deps.db.select().from(comment).all().length).toBe(0);
    await alice.browser.get(`/requests/${id}`);
    expect(alice.browser.lastHtml).not.toContain(`/requests/${id}/edit`);
  });

  test("rejects new accounts but lets existing users sign in", async () => {
    const { ctx } = await closedBoard();
    const visitor = ctx.browser();
    const form = { name: "New", email: "new@example.test", password: "correct horse battery" };
    expect((await visitor.post("/register", form)).status).toBe(403);
    const direct = await visitor.request("/api/auth/sign-up/email", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(form),
    });
    expect(direct.status).toBe(403);
    expect(ctx.deps.db.select().from(user).where(eq(user.email, form.email)).get()).toBeUndefined();

    const existing = await createUser(ctx.deps);
    await visitor.login(existing.email);
    expect(visitor.signedIn).toBe(true);
  });

  test("maintainers keep full access", async () => {
    const { ctx, id } = await closedBoard();
    const maya = await signedIn(ctx, "maintainer");
    await maya.browser.get(`/requests/${id}`);
    expect(maya.browser.lastHtml).toContain("comment-form");
    expect(maya.browser.lastHtml).toContain("Feature Track is read-only.");
    expect((await maya.browser.post(`/requests/${id}/comments`, { body: "Moved to GitHub" })).status).toBe(303);
    expect((await maya.browser.post(`/requests/${id}/status`, { status: "declined" })).status).toBe(303);
  });
});
