/**
 * Renders EVERY bot screen as ASCII so the design can be reviewed without a live Telegram session.
 *
 * Usage: npm run preview:screens
 *
 * Every screen is driven through the REAL dispatch path (handleUpdate → screen render)
 * against a seeded in-process PGlite database and a fake Telegram transport that captures
 * the exact text + keyboard the bot would send. Prints the FINAL rendered message per screen.
 *
 * Non-interactive screens (worker download messages) are printed from the real exported
 * templates — they are not driven end-to-end here (see HANDOFF).
 */
import { setTransport } from "@/bot/telegram";
import { handleUpdate, type TgUpdate } from "@/bot/handlers";
import { db } from "@/db";
import { downloads, tracks, users } from "@/db/schema";
import { initDb, closeDb } from "../tests/pglite-db";
import { ensureSeed } from "@/services/seed";
import { upsertTelegramUser, setUserState } from "@/services/users";
import { upsertProviderTrack } from "@/services/tracks";
import { STAGE_TEXT, describeError, trackCaption, PermanentError } from "@/worker/processor";
import { getSetting } from "@/lib/settings";

const PREVIEW_USER_ID = 42_424_242;
const PREVIEW_ADMIN_ID = 999_001;

process.env.TELEGRAM_BOT_TOKEN = "123456:TEST-TOKEN-NOT-REAL";
process.env.ADMIN_TELEGRAM_IDS = String(PREVIEW_ADMIN_ID);
process.env.APP_URL = "https://example.test";
process.env.SESSION_SECRET = "preview-secret";
process.env.TELEGRAM_WEBHOOK_SECRET = "preview-secret";
process.env.LOG_STDOUT = "false";
process.env.STORAGE_DIR = "/tmp/preview-archive";
process.env.TMP_DIR = "/tmp/preview-tmp";

/* ---------------------------------------------------------- Telegram shim */
let messageId = 2000;
const sent: { method: string; body: any }[] = [];
let lastCaptured: { method: string; body: any } | undefined;
setTransport(async (method, body) => {
  const plain = body instanceof FormData ? Object.fromEntries([...body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : "[file]"])) : (body as any);
  sent.push({ method, body: plain });
  lastCaptured = { method, body: plain };
  return { ok: true, result: { message_id: ++messageId, ...(method === "sendAudio" ? { audio: { file_id: "FILE_ID_1" } } : {}) } };
});

/* ---------------------------------------------------------- update helpers */
const makeMsg = (fromId: number, text: string): TgUpdate => ({ update_id: ++messageId, message: { message_id: ++messageId, from: { id: fromId, username: "preview_user", first_name: "Alex" }, chat: { id: fromId, type: "private" }, text } });
const makeCb = (fromId: number, data: string): TgUpdate => ({ update_id: ++messageId, callback_query: { id: `cb-${messageId}`, from: { id: fromId, username: "preview_user", first_name: "Alex" }, message: { message_id: 5, from: { id: fromId }, chat: { id: fromId, type: "private" }, text: "" }, data } });

async function fresh(fromId: number) { sent.length = 0; lastCaptured = undefined; void fromId; return undefined; }

/* ---------------------------------------------------------- print helpers */

const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n - 1) + "…" : s.padEnd(n));

function stripHtml(s: string): string {
  return s
    .replace(/<tg-emoji[^>]*>([^<]*)<\/tg-emoji>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function kbRows(kb: any[][]): string {
  if (!kb?.length) return "(no keyboard)\n";
  return kb.map((row) => {
    const cells = row.map((b: any) => {
      const label = stripHtml(b.text ?? "");
      const kind = b.web_app ? "web_app" : b.url ? "url" : `cb:${b.callback_data}`;
      const danger = b.style === "danger" ? " [D]" : "";
      return `${pad(label + danger, 34)} | ${kind}`;
    });
    return cells.join("\n");
  }).join("\n");
}

function printScreen(title: string) {
  const c = lastCaptured;
  const kb = c?.body?.reply_markup?.inline_keyboard ?? [];
  const text = stripHtml(c?.body?.text ?? c?.body?.caption ?? "");
  console.log(`\n${"=".repeat(72)}\n${title}\n${"=".repeat(72)}`);
  console.log(c ? `[${c.method}]\n` : "(no message captured)\n");
  if (text) console.log(text + "\n");
  console.log("keyboard:");
  console.log(kbRows(kb));
  console.log();
}

/* ---------------------------------------------------------- main */

async function main() {
  await initDb();
  await ensureSeed();
  const previewUser = await upsertTelegramUser({ id: PREVIEW_USER_ID, username: "preview_user", first_name: "Alex" });
  const previewAdmin = await upsertTelegramUser({ id: PREVIEW_ADMIN_ID, username: "preview_admin", first_name: "Admin" });

  const plan = await (await import("@/services/users")).getUserPlan(previewUser);
  console.log(`Preview user: id=${previewUser.id} · plan=${plan.name} · quality=${previewUser.quality}\n`);

  // Seeded tracks (downloadable, with popularity counts and an archived/cached example).
  const { eq } = await import("drizzle-orm");
  const t1 = await upsertProviderTrack({ provider: "fake", externalId: "pv-1", title: "Midnight Run", artist: "Kavinsky", album: "OutRun", durationSec: 371, downloadable: true, license: "CC0", sourceQuality: "MP3 (VBR)" });
  const t2 = await upsertProviderTrack({ provider: "fake", externalId: "pv-2", title: "Solar Drift", artist: "Good Vibes", album: "Sunset", durationSec: 224, downloadable: true, license: "CC BY 4.0", sourceQuality: "MP3 (VBR)" });
  const t3 = await upsertProviderTrack({ provider: "fake", externalId: "pv-3", title: "Echoes of Dawn", artist: "Lumen Waves", durationSec: 189, downloadable: true, license: "CC-BY-SA", sourceQuality: "FLAC" });
  await upsertProviderTrack({ provider: "fake", externalId: "pv-4", title: "North Star", artist: "Aelira", album: "Aurora", durationSec: 301, downloadable: false, sourceQuality: "MP3 (VBR)" });
  const t5 = await upsertProviderTrack({ provider: "fake", externalId: "pv-5", title: "Quiet Harbor", artist: "Delta Bloom", album: "Harbor", durationSec: 243, downloadable: true, license: "CC0", sourceQuality: "MP3 (VBR)" });
  await db.update(tracks).set({ downloadCount: 12, fileHash: "a".repeat(64), filePath: "aa/" + "a".repeat(64) + ".mp3", fileSize: 3_200_000, fileFormat: "mp3" }).where(eq(tracks.id, t1.id));
  await db.update(tracks).set({ downloadCount: 5 }).where(eq(tracks.id, t2.id));
  await db.update(tracks).set({ downloadCount: 3 }).where(eq(tracks.id, t3.id));
  await db.update(tracks).set({ downloadCount: 1 }).where(eq(tracks.id, t5.id));

  // Seed download history for library/recent.
  const mkHistory = async (trackId: number, status: string, source = "bot") => {
    await db.insert(downloads).values({ userId: previewUser.id, trackId, status, stage: status === "done" ? "done" : "queued", source, quality: "original" });
  };
  await mkHistory(t1.id, "done");
  await mkHistory(t2.id, "done");
  await mkHistory(t5.id, "failed");
  await mkHistory(t3.id, "done", "miniapp");

  // ---- /start
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeMsg(PREVIEW_USER_ID, "/start"));
  printScreen("/start — Main menu (welcome)");

  // ---- /search
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeMsg(PREVIEW_USER_ID, "/search"));
  printScreen("/search — Search prompt");

  // ---- results (state set as if a search just returned: the state is what the page callback reads back)
  await setUserState(previewUser.id, { mode: "idle", q: "midnight run", ids: [t1.id, t2.id, t3.id, t5.id] });
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:sp:0"));
  printScreen("Search results — page 1");

  // ---- track (from the results keyboard)
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, `v1:trk:${t1.id}`));
  printScreen("Track — Midnight Run (1st search result)");

  // ---- popular
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:popular"));
  printScreen("Popular music");

  // ---- recent
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:recent"));
  printScreen("Recent downloads");

  // ---- library
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:library"));
  printScreen("My library");

  // ---- quality
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:quality"));
  printScreen("Quality");

  // ---- settings
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:settings"));
  printScreen("Settings");

  // ---- premium
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:premium"));
  printScreen("Premium");

  // ---- donate
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:donate"));
  printScreen("Donate");

  // ---- help
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:help"));
  printScreen("Help");

  // ---- about
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:about"));
  printScreen("About");

  // ---- terms
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:terms"));
  printScreen("Terms");

  // ---- privacy
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:menu:privacy"));
  printScreen("Privacy policy");

  // ---- privacy section
  await fresh(PREVIEW_USER_ID);
  await handleUpdate(makeCb(PREVIEW_USER_ID, "v1:prv:collect"));
  printScreen("Privacy section — What we collect");

  // ---- /admin (admin telegram id is auto-promoted to admin)
  await fresh(PREVIEW_ADMIN_ID);
  await handleUpdate(makeMsg(PREVIEW_ADMIN_ID, "/admin"));
  printScreen("/admin — Admin dashboard");

  console.log("\n" + "=".repeat(72));
  console.log("Worker (download) message templates — static, not driven end-to-end");
  console.log("=".repeat(72));
  for (const [stage, text] of Object.entries(STAGE_TEXT)) {
    console.log(`  ${stage.padEnd(12)} → ${text}`);
  }
  const brand = (await getSetting("bot.branding")).name;
  console.log("\ntrackCaption (done message body):");
  console.log("  " + stripHtml(trackCaption({ ...t1, license: "CC0" } as any, brand)).replace(/^  /gm, "").replace(/\n/g, "\n  "));
  console.log("\ndescribeError — permanent:", describeError(new PermanentError("File is 3.2 MB, above your plan limit of 20 MB")));
  console.log("describeError — transient:", describeError(new Error("Network timeout")));
  console.log("\nCancel keyboard (from processor.ts): [[❌ Cancel]]  callback_data: v1:cx:<jobId>");

  await closeDb();
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
