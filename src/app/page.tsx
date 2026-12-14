import Link from "next/link";
import { BarChart3, Database, Headphones, ShieldCheck, Smartphone, Star } from "lucide-react";

export const dynamic = "force-static";

const features = [
  { icon: Headphones, title: "Telegram bot", text: "Search, quality selection, live progress, delivery in chat." },
  { icon: Smartphone, title: "Mini App", text: "A native-feeling player, library, favorites and Premium." },
  { icon: ShieldCheck, title: "License-aware", text: "Only openly licensed or public-domain audio can be downloaded." },
  { icon: Database, title: "Central archive", text: "Hash-deduplicated storage: popular tracks arrive instantly." },
  { icon: Star, title: "Stars payments", text: "Premium and donations verified server-side." },
  { icon: BarChart3, title: "Admin dashboard", text: "Users, providers, plans, broadcasts, logs and health." },
];

export default function HomePage() {
  return (
    <main className="min-h-screen bg-bg px-6 py-16 text-ink">
      <div className="mx-auto max-w-4xl text-center">
        <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-3xl bg-gradient-to-br from-violet to-cta text-white shadow-lg shadow-violet/30">
          <Headphones size={28} />
        </div>
        <h1 className="text-4xl font-extrabold tracking-tight sm:text-6xl">
          Open music, <span className="bg-gradient-to-r from-lime-hot to-violet bg-clip-text text-transparent">delivered to Telegram</span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-mute">A complete platform: bot, Mini App, provider system, audio pipeline, archive, subscriptions and admin tools.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/miniapp" className="rounded-xl bg-violet px-6 py-3 font-semibold text-white shadow-lg shadow-violet/30 transition hover:bg-violet-deep">Open Mini App</Link>
          <Link href="/admin" className="rounded-xl border border-line px-6 py-3 font-semibold text-ink transition hover:bg-surface2">Admin dashboard</Link>
        </div>
        <ul className="mt-14 grid gap-4 text-left sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, text }) => (
            <li key={title} className="rounded-2xl border border-line bg-surface2 p-5">
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-violet/15 text-violet">
                <Icon size={18} />
              </div>
              <h2 className="mt-3 font-semibold">{title}</h2>
              <p className="mt-1 text-sm text-mute">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
