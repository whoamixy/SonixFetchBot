import { initDb } from "./pglite-db";
await initDb();
process.env.TELEGRAM_BOT_TOKEN = "123456:TEST-TOKEN-NOT-REAL";
process.env.TELEGRAM_WEBHOOK_SECRET = "test_webhook_secret_123456";
process.env.SESSION_SECRET = "test-session-secret-value";
process.env.ADMIN_TELEGRAM_IDS = "999001";
process.env.APP_URL = "https://example.test";
process.env.LOG_STDOUT = "false";
