import { Hono } from "hono";
import { requireUser, type AuthEnv } from "./auth";

const app = new Hono<AuthEnv>();

app.use("/api/*", requireUser);

app.get("/api/me", (c) => {
  const user = c.get("user");
  return c.json({
    name: user.name,
    active_crate: user.active_crate_id
      ? { id: user.active_crate_id, name: user.active_crate_name }
      : null,
  });
});

export default app;
