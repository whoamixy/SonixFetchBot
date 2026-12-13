import Link from "next/link";

export const dynamic = "force-static";

const features = [
  ["🎧", "Telegram bot", "Search, quality selection, live progress, delivery in chat."],
  ["📱", "Mini App", "A native-feeling player, library, favorites and Premium."],
  ["🛡️", "License-aware", "Only openly licensed or public-domain audio can be downloaded."],
  ["⚡", "Central archive", "Hash-deduplicated storage: popular tracks arrive instantly."],
  ["💎", "Stars payments", "Premium and donations verified server-side."],
  ["📊", "Admin dashboard", "Users, providers, plans, broadcasts, logs and health."],
];

export default function HomePage() {
  return (
    <main className="min-h-screen bg-slate-950 px-6 py-16 text-slate-100">
      <div className="mx-auto max-w-4xl text-center">
        <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-3xl bg-gradient-to-br from-violet-500 to-pink-500 text-3xl shadow-lg shadow-violet-900/40">♪</div>
        <h1 className="text-4xl font-extrabold tracking-tight sm:text-6xl">
          Open music, <span className="bg-gradient-to-r from-violet-300 to-pink-300 bg-clip-text text-transparent">delivered to Telegram</span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-400">A complete platform: bot, Mini App, provider system, audio pipeline, archive, subscriptions and admin tools.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/miniapp" className="rounded-xl bg-gradient-to-r from-violet-600 to-pink-600 px-6 py-3 font-semibold text-white shadow-lg shadow-violet-900/40">Open Mini App</Link>
          <Link href="/admin" className="rounded-xl border border-slate-700 px-6 py-3 font-semibold text-slate-200 hover:bg-slate-900">Admin dashboard</Link>
        </div>
        <ul className="mt-14 grid gap-4 text-left sm:grid-cols-2 lg:grid-cols-3">
          {features.map(([icon, title, text]) => (
            <li key={title} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="text-2xl">{icon}</div>
              <h2 className="mt-3 font-semibold">{title}</h2>
              <p className="mt-1 text-sm text-slate-400">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
