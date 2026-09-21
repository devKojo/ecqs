import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import cors from "cors";
import { ZodError } from "zod";
import { submissionsRouter } from "@modules/submissions/submissions.routes";
import { projectsRouter } from "@modules/projects/projects.routes";
import { authRouter } from "@modules/auth/auth.routes";
import { usersRouter } from "@modules/users/users.routes";
import { evaluationRouter } from "@modules/evaluation/evaluation.routes";
import { reportingRouter } from "@modules/reporting/reporting.routes";
import { analysisRouter } from "@modules/analysis/analysis.routes";
import { workspaceRouter } from "@modules/workspace/workspace.routes";
import { workspaceHistoryRouter } from "@modules/workspace-history/workspace-history.routes";
import { weightProfilesRouter } from "@modules/weight-profiles/weight-profiles.routes";
import { configRouter } from "@modules/config/config.routes";

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/config", configRouter);

  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/submissions", submissionsRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/evaluations", evaluationRouter);
  app.use("/api/reports", reportingRouter);
  app.use("/api/analyses", analysisRouter);
  app.use("/api/workspace", workspaceRouter);
  app.use("/api/workspace-history", workspaceHistoryRouter);
  app.use("/api/weight-profiles", weightProfilesRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: "ValidationError", details: err.flatten() });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "InternalServerError" });
  });

  return app;
}
