import "dotenv/config";
import { createApp } from "./app";
import { warmSandboxImage } from "@infra/sandbox/docker-sandbox";
import { describeDatabaseTarget } from "@infra/database/database-url";

console.log(`Database: ${describeDatabaseTarget()}`);
const app = createApp();
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`ECQS API listening on :${PORT}`);
  warmSandboxImage();
});
