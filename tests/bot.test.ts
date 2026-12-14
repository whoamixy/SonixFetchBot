import { eq } from "drizzle-orm";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { downloads, tracks, users } from "@/db/schema";
import { handleUpdate, parseCommand, type TgUpdate } from "@/bot/handlers";
import { applySuccessfulPayment } from "@/services/payments";
import { upsertProviderTrack } from "@/services/tracks";
import { fakeTelegram, freshDb, nextUpdateId } from "./helpers";

const found = vi.hoisted(() => ({ ids: [] as number[] }));
vi.mock("@/services/search", async () => {
  const { inArray } = await import("drizzle-orm");
  const { db } = await import("@/db");
  const { tracks } = await import("@/db/schema");
  return {
    searchTracks: vi.fn(async () => ({ tracks: found.ids.length ? await db.select().from(tracks).where(inArray(tracks.id, found.ids)) : [], errors: [] })),
    clearSearchCache: () => undefined,
  };
});

let tg: ReturnType<typeof fakeTelegram>;
beforeEach(async () => {
  await freshDb();
  tg = fakeTelegram();
  found.ids = [];
});
afterEach(() => tg.restore());

const from = (id: number) => ({ id, first_name: "Tester", username: `t${id}` });
const msg = (id: number, text: string): TgUpdate => ({ update_id: nextUpdateId(), message: { message_id: 1, from: from(id), chat: { id, type: "private" }, text } });
const cb = (id: number, data: string): TgUpdate => ({ update_id: nextUpdateId(), callback_query: { id: `cb${nextUpdateId()}`, from: from(id), message: { message_id: 50, chat: { id, type: "private" } }, data } });
const lastText = () => tg.calls.filter((c) => ["sendMessage", "editMessageText", "sendPhoto"].includes(c.method)).at(-1)?.body;
const buttons = (body: any) => (body?.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => b.callback_data ?? b.url ?? b.text);

describe("commands", () => {
  it("parses commands with bot mentions and arguments", () => {
    expect(parseCommand("/start")).toEqual({ cmd: "start", args: "" });
    expect(parseCommand("/Search@MyBot lofi beats")).toEqual({ cmd: "search", args: "lofi beats" });
    expect(parseCommand("hello")).toBeNull();
  });

  it("/start creates the user and shows the main menu", async () => {
    await handleUpdate(msg(2001, "/start"));
    const [u] = await db.select().from(users).where(eq(users.telegramId, 2001));
    expect(u.firstName).toBe("Tester");
    const m = tg.find("sendMessage")[0].body;
    expect(m.text).toContain("Welcome");
    expect(m.text).toContain("Tester");
    const b = buttons(m);
    for (const k of ["v1:menu:search", "v1:menu:popular", "v1:menu:recent", "v1:menu:library", "v1:menu:quality", "v1:menu:premium", "v1:menu:donate", "v1:menu:settings", "v1:menu:help", "v1:menu:about"]) expect(b).toContain(k);
  });

  it.each(["help", "about", "privacy", "terms", "quality", "settings", "premium", "donate", "menu"])("/%s responds", async (cmd) => {
    await handleUpdate(msg(2001, `/${cmd}`));
    expect(tg.find("sendMessage").length).toBe(1);
    expect(tg.find("sendMessage")[0].body.text.length).toBeGreaterThan(10);
  });

  it("/admin is hidden from normal users and works for admins", async () => {
    await handleUpdate(msg(2001, "/admin"));
    expect(lastText()!.text).toContain("Unknown command");
    await handleUpdate(msg(999001, "/admin"));
    expect(lastText()!.text).toContain("Admin");
    const [a] = await db.select().from(users).where(eq(users.telegramId, 999001));
    expect(a.role).toBe("admin");
  });

  it("blocks restricted users", async () => {
    await handleUpdate(msg(2002, "/start"));
    await db.update(users).set({ status: "restricted" }).where(eq(users.telegramId, 2002));
    tg.calls.length = 0;
    await handleUpdate(msg(2002, "/help"));
    expect(lastText()!.text).toContain("restricted");
  });

  it("ignores duplicate update ids and non-private chats", async () => {
    const u = msg(2003, "/help");
    await handleUpdate(u);
    await handleUpdate(u);
    expect(tg.find("sendMessage")).toHaveLength(1);
    await handleUpdate({ update_id: nextUpdateId(), message: { message_id: 1, from: from(2003), chat: { id: -5, type: "group" }, text: "/help" } });
    expect(tg.find("sendMessage")).toHaveLength(1);
  });

  it("/cancel resets state and cancels active jobs", async () => {
    await handleUpdate(msg(2004, "/start"));
    const [u] = await db.select().from(users).where(eq(users.telegramId, 2004));
    const t = await upsertProviderTrack({ provider: "fake", externalId: "c", title: "C", artist: "A", downloadable: true });
    const [j] = await db.insert(downloads).values({ userId: u.id, trackId: t.id }).returning();
    await handleUpdate(msg(2004, "/cancel"));
    expect(lastText()!.text).toContain("Cancelled 1");
    expect((await db.select().from(downloads).where(eq(downloads.id, j.id)))[0].status).toBe("cancelled");
  });
});

describe("search → track → download flow", () => {
  it("returns results with metadata, track view, and queues a download", async () => {
    const t = await upsertProviderTrack({ provider: "fake", externalId: "1", title: "Moonlight", artist: "Luna", album: "Night", durationSec: 185, downloadable: true, license: "CC BY 4.0", sourceQuality: "MP3 (VBR)" });
    const locked = await upsertProviderTrack({ provider: "fake", externalId: "2", title: "Locked Song", artist: "Luna", downloadable: false });
    found.ids = [t.id, locked.id];

    await handleUpdate(msg(2010, "moonlight"));
    const results = lastText()!;
    expect(results.text).toContain("Moonlight");
    expect(results.text).toContain("Luna");
    expect(results.text).toContain("3:05");
    expect(buttons(results)).toContain(`v1:trk:${t.id}`);

    await handleUpdate(cb(2010, `v1:trk:${t.id}`));
    const view = lastText()!;
    const vb = buttons(view);
    expect(vb).toContain(`v1:dl:${t.id}:original`);
    expect(view.text ?? view.caption).toContain("CC BY 4.0");
    expect(view.text ?? view.caption).toContain("MP3 (VBR)");
    expect(view.text ?? view.caption).toContain("Night");

    await handleUpdate(cb(2010, `v1:trk:${locked.id}`));
    const lv = lastText()!;
    expect(buttons(lv).some((b: string) => String(b).startsWith("v1:dl:"))).toBe(false);
    expect(lv.text ?? lv.caption).toContain("not permitted");

    await handleUpdate(cb(2010, `v1:dl:${t.id}:original`));
    const [job] = await db.select().from(downloads);
    expect(job.status).toBe("queued");
    expect(job.source).toBe("bot");
    expect(job.chatId).toBe(2010);
    expect(job.statusMessageId).toBeTruthy();
    expect(buttons(lastText()!)).toContain(`v1:cx:${job.id}`);

    await handleUpdate(cb(2010, `v1:cx:${job.id}`));
    expect((await db.select().from(downloads).where(eq(downloads.id, job.id)))[0].status).toBe("cancelled");
  });

  it("refuses to queue non-downloadable tracks even if the callback is forged", async () => {
    const locked = await upsertProviderTrack({ provider: "fake", externalId: "9", title: "Locked", artist: "X", downloadable: false });
    await handleUpdate(cb(2011, `v1:dl:${locked.id}:original`));
    expect(await db.select().from(downloads)).toHaveLength(0);
    expect(lastText()!.text).toContain("not available for download");
  });

  it("shows an upsell when the daily limit is reached", async () => {
    const t = await upsertProviderTrack({ provider: "fake", externalId: "3", title: "T", artist: "A", downloadable: true });
    await handleUpdate(msg(2012, "/start"));
    await db.update(users).set({ customDailyLimit: 0 }).where(eq(users.telegramId, 2012));
    await handleUpdate(cb(2012, `v1:dl:${t.id}:original`));
    expect(lastText()!.text).toContain("Daily download limit");
    expect(buttons(lastText()!)).toContain("v1:menu:premium");
  });

  it("no results → friendly message", async () => {
    await handleUpdate(msg(2013, "nothing here"));
    expect(lastText()!.text).toContain("No results");
  });

  it("quality selection is validated", async () => {
    await handleUpdate(cb(2014, "v1:q:192"));
    expect((await db.select().from(users).where(eq(users.telegramId, 2014)))[0].quality).toBe("192");
    await handleUpdate(cb(2014, "v1:q:9999"));
    expect((await db.select().from(users).where(eq(users.telegramId, 2014)))[0].quality).toBe("192");
  });

  it("favorites toggle", async () => {
    const t = await upsertProviderTrack({ provider: "fake", externalId: "f", title: "F", artist: "A", downloadable: true });
    await handleUpdate(cb(2015, `v1:fav:${t.id}`));
    expect(tg.find("answerCallbackQuery").at(-1)!.body.text).toContain("Added");
    await handleUpdate(cb(2015, `v1:fav:${t.id}`));
    expect(tg.find("answerCallbackQuery").at(-1)!.body.text).toContain("Removed");
  });
});

describe("premium, donations and Telegram Stars", () => {
  async function invoiceFor(userId: number, data: string) {
    await handleUpdate(cb(userId, data));
    const inv = tg.find("sendInvoice").at(-1)!.body;
    return inv;
  }
  const pre = (id: number, inv: any, over: Record<string, unknown> = {}): TgUpdate => ({ update_id: nextUpdateId(), pre_checkout_query: { id: "pq1", from: from(id), currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: inv.payload, ...over } });
  const paid = (id: number, inv: any, charge: string, over: Record<string, unknown> = {}): TgUpdate => ({
    update_id: nextUpdateId(),
    message: { message_id: 9, from: from(id), chat: { id, type: "private" }, successful_payment: { currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: inv.payload, telegram_payment_charge_id: charge, ...over } as any },
  });

  it("sends a Stars invoice and activates Premium only after verified payment", async () => {
    const inv = await invoiceFor(3001, "v1:buy:premium");
    expect(inv.currency).toBe("XTR");
    expect(inv.prices[0].amount).toBe(250);
    expect(inv.provider_token).toBe("");

    await handleUpdate(pre(3001, inv));
    expect(tg.find("answerPreCheckoutQuery").at(-1)!.body.ok).toBe(true);
    // Not premium yet: pre-checkout alone never activates anything.
    expect((await db.select().from(users).where(eq(users.telegramId, 3001)))[0].plan).toBe("free");

    await handleUpdate(paid(3001, inv, "charge-1"));
    const [u] = await db.select().from(users).where(eq(users.telegramId, 3001));
    expect(u.plan).toBe("premium");
    expect(u.premiumUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * 86400_000);
    expect(lastText()!.text).toContain("Premium activated");
  });

  it("duplicate payment notifications never extend Premium twice", async () => {
    const inv = await invoiceFor(3002, "v1:buy:premium");
    await handleUpdate(paid(3002, inv, "charge-dup"));
    const until1 = (await db.select().from(users).where(eq(users.telegramId, 3002)))[0].premiumUntil!;
    await handleUpdate(paid(3002, inv, "charge-dup"));
    const until2 = (await db.select().from(users).where(eq(users.telegramId, 3002)))[0].premiumUntil!;
    expect(until2.getTime()).toBe(until1.getTime());
  });

  it("rejects wrong amounts, foreign invoices and forged payloads", async () => {
    const inv = await invoiceFor(3003, "v1:buy:premium");
    await handleUpdate(pre(3003, inv, { total_amount: 1 }));
    expect(tg.find("answerPreCheckoutQuery").at(-1)!.body.ok).toBe(false);
    await handleUpdate(pre(3004, inv)); // other user
    expect(tg.find("answerPreCheckoutQuery").at(-1)!.body.ok).toBe(false);
    await handleUpdate(pre(3003, { ...inv, payload: "pay:1:" + "0".repeat(24) }));
    expect(tg.find("answerPreCheckoutQuery").at(-1)!.body.ok).toBe(false);

    await handleUpdate(paid(3003, inv, "charge-bad", { total_amount: 1 }));
    await handleUpdate(paid(3004, inv, "charge-steal"));
    await handleUpdate(paid(3003, { ...inv, payload: "pay:999:" + "a".repeat(24) }, "charge-forged"));
    expect((await db.select().from(users).where(eq(users.telegramId, 3003)))[0].plan).toBe("free");
    expect((await db.select().from(users).where(eq(users.telegramId, 3004)))[0]?.plan ?? "free").toBe("free");
  });

  it("donations: only configured amounts, recorded and optionally public", async () => {
    await handleUpdate(cb(3005, "v1:don:7")); // not a configured amount
    expect(tg.find("sendInvoice")).toHaveLength(0);
    const inv = await invoiceFor(3005, "v1:don:50");
    expect(inv.prices[0].amount).toBe(50);
    await handleUpdate(paid(3005, inv, "charge-don"));
    expect(lastText()!.text).toContain("Thank you");
    const { payments } = await import("@/db/schema");
    const [p] = await db.select().from(payments);
    expect(p).toMatchObject({ kind: "donation", status: "paid", amount: 50 });
    await handleUpdate(cb(3005, `v1:dnp:${p.id}:1`));
    expect((await db.select().from(payments))[0].donorPublic).toBe(true);
  });

  it("applySuccessfulPayment is idempotent under concurrency", async () => {
    const inv = await invoiceFor(3006, "v1:buy:premium");
    const sp = { currency: "XTR", total_amount: 250, invoice_payload: inv.payload, telegram_payment_charge_id: "charge-race" };
    const results = await Promise.all([applySuccessfulPayment(sp, 3006), applySuccessfulPayment(sp, 3006), applySuccessfulPayment(sp, 3006)]);
    expect(results.filter((r) => r.status === "activated")).toHaveLength(1);
  });

  it("refund rolls back premium", async () => {
    const inv = await invoiceFor(3007, "v1:buy:premium");
    await handleUpdate(paid(3007, inv, "charge-refund"));
    const { payments } = await import("@/db/schema");
    const [p] = await db.select().from(payments);
    const { refundPayment } = await import("@/services/payments");
    await refundPayment(p.id);
    expect(tg.find("refundStarPayment").at(-1)!.body).toMatchObject({ user_id: 3007, telegram_payment_charge_id: "charge-refund" });
    expect((await db.select().from(payments))[0].status).toBe("refunded");
    const [u] = await db.select().from(users).where(eq(users.telegramId, 3007));
    expect(u.plan).toBe("free");
    await expect(refundPayment(p.id)).rejects.toThrow(/Only paid/);
  });
});

describe("branding is admin-configurable", () => {
  it("custom welcome text and hidden menu items are respected", async () => {
    const { setSetting } = await import("@/lib/settings");
    await setSetting("bot.texts", { welcome: "Hi {name} from {brand}!" });
    await setSetting("bot.branding", { name: "AcmeTunes" });
    await setSetting("bot.menu", { items: ["search", "help"] });
    await setSetting("bot.buttons", { search: "Find songs" });
    await handleUpdate(msg(4001, "/start"));
    const m = tg.find("sendMessage")[0].body;
    expect(m.text).toBe("Hi Tester from AcmeTunes!");
    expect(buttons(m)).toEqual(expect.arrayContaining(["v1:menu:search", "v1:menu:help"]));
    expect(buttons(m)).not.toContain("v1:menu:donate");
    expect(JSON.stringify(m.reply_markup)).toContain("Find songs");
  });
});

void tracks;
