"use client";

import { type Me } from "../lib/api";
import { Icon, Head, Card } from "../lib/ui";

const TILES = [
  { path: "plans", icon: "plans", title: "Premium plans", sub: "Set limits, pricing and duration" },
  { path: "payments", icon: "payments", title: "Payments", sub: "Premium & donations, refunds" },
  { path: "broadcast", icon: "broadcast", title: "Broadcast", sub: "Send a message to an audience" },
  { path: "workers", icon: "workers", title: "Workers", sub: "Queue status and webhooks" },
  { path: "logs", icon: "logs", title: "Logs", sub: "Structured app logs" },
  { path: "config", icon: "flags", title: "Remote config", sub: "Providers, limits and status" },
  { path: "admins", icon: "admins", title: "Admins and roles", sub: "Who has access" },
  { path: "settings", icon: "settings", title: "Settings", sub: "Bot branding, texts, privacy, features" },
];

export default function MoreView({ me, can }: { me: Me; can: (p: string) => boolean }) {
  return (
    <div className="stack">
      <Head title="More" sub={`${TILES.length} tools`} />
      <div className="tiles">
        {TILES.map((t) => (
          <a key={t.path} href={`#/${t.path}`} className="card tile" style={{ textDecoration: "none", color: "inherit" }}>
            <Icon name={t.icon} />
            <div>
              <div><b>{t.title}</b></div>
              <div className="muted">{t.sub}</div>
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}
