import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "md-test-"));
process.env.TELEGRAM_BOT_TOKEN = "123456:TEST-TOKEN-NOT-REAL";
process.env.TELEGRAM_WEBHOOK_SECRET = "test_webhook_secret_123456";
process.env.SESSION_SECRET = "test-session-secret-value";
process.env.ADMIN_TELEGRAM_IDS = "999001";
process.env.APP_URL = "https://example.test";
process.env.STORAGE_DIR = path.join(root, "archive");
process.env.TMP_DIR = path.join(root, "tmp");
process.env.JAMENDO_CLIENT_ID = "test-client";
delete process.env.ADMIN_USERNAME;
delete process.env.ADMIN_PASSWORD;
process.env.LOG_STDOUT = "false";
