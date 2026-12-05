import { copyFileSync, existsSync } from "node:fs";

if (!existsSync("apps.json")) {
  copyFileSync("apps.example.json", "apps.json");
}
