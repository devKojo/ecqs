import "dotenv/config";
import "./static.worker";
import "./dynamic.worker";
import "./ai.worker";
import { describeDatabaseTarget } from "@infra/database/database-url";

console.log(`Database: ${describeDatabaseTarget()}`);
console.log("ECQS workers started");
