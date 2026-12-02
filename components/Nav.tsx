"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/dashboard", label: "Home" },
  { href: "/radar", label: "Radar" },
  { href: "/tracker", label: "Tracker" },
  { href: "/network", label: "Network" },
  { href: "/hunter", label: "Hunter" },
];

export default function Nav() {
  const path = usePathname();
  if (path.startsWith("/login")) return null;

  return (
    <nav className="fixed inset-x-0 bottom-0 border-t border-rule bg-ink/95 backdrop-blur">
      <div className="mx-auto flex max-w-[560px] items-stretch">
        {TABS.map((t) => {
          const active = path.startsWith(t.href);
          return (
            <Link key={t.href} href={t.href}
              className="flex-1 py-4 text-center text-[13px]"
              style={{ color: active ? "var(--bone)" : "var(--haze)" }}>
              {t.label}
              <span className="mx-auto mt-2 block h-[2px] w-6 rounded-full"
                style={{ background: active ? "var(--indigo)" : "transparent" }} />
            </Link>
          );
        })}
      </div>
      <div className="h-[env(safe-area-inset-bottom)]" />
    </nav>
  );
}
