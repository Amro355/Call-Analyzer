import { Link, useLocation } from "wouter";
import {
  LayoutDashboard,
  Phone,
  PhoneMissed,
  Users,
  BarChart2,
  Smartphone,
  Moon,
  Sun,
  PhoneCall,
  Mic,
} from "lucide-react";
import { useState, useEffect } from "react";
import { cn } from "@/lib/utils";
import { useAnalysisNotifier } from "@/contexts/AnalysisNotifierContext";

const navItems = [
  { href: "/", label: "لوحة التحكم", icon: LayoutDashboard, testId: "nav-dashboard" },
  { href: "/calls", label: "جميع المكالمات", icon: Phone, testId: "nav-calls" },
  { href: "/missed", label: "المكالمات الفائتة", icon: PhoneMissed, testId: "nav-missed" },
  { href: "/contacts", label: "جهات الاتصال", icon: Users, testId: "nav-contacts" },
  { href: "/analytics", label: "التحليلات", icon: BarChart2, testId: "nav-analytics" },
  { href: "/devices", label: "الأجهزة", icon: Smartphone, testId: "nav-devices" },
  { href: "/recording-analysis", label: "تحليل التسجيلات", icon: Mic, testId: "nav-recording-analysis" },
];

export function Sidebar() {
  const [location] = useLocation();
  const { newlyCompletedCount } = useAnalysisNotifier();
  const [dark, setDark] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("theme") === "dark";
    }
    return false;
  });

  useEffect(() => {
    if (dark) {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
    } else {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("theme", "light");
    }
  }, [dark]);

  return (
    <aside
      data-testid="sidebar"
      className="fixed top-0 right-0 h-full w-60 flex flex-col bg-sidebar text-sidebar-foreground border-l border-sidebar-border z-50"
    >
      <div className="flex items-center gap-3 px-5 py-5 border-b border-sidebar-border">
        <div className="w-8 h-8 rounded-lg bg-sidebar-primary flex items-center justify-center flex-shrink-0">
          <PhoneCall size={16} className="text-white" />
        </div>
        <div>
          <h1 className="font-bold text-sidebar-foreground text-sm leading-tight">متابع المكالمات</h1>
          <p className="text-xs text-sidebar-foreground/60">Callyzer</p>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
        {navItems.map(({ href, label, icon: Icon, testId }) => {
          const isActive = href === "/" ? location === "/" : location.startsWith(href);
          const showBadge = href === "/recording-analysis" && newlyCompletedCount > 0;
          return (
            <Link
              key={href}
              href={href}
              data-testid={testId}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                isActive
                  ? "bg-sidebar-accent text-sidebar-foreground"
                  : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
              )}
            >
              <Icon size={17} className="flex-shrink-0" />
              <span className="flex-1">{label}</span>
              {showBadge && (
                <span
                  data-testid="analysis-badge"
                  className="min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-white text-[10px] font-bold flex items-center justify-center leading-none"
                >
                  {newlyCompletedCount > 9 ? "9+" : newlyCompletedCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="px-3 pb-4">
        <button
          data-testid="toggle-theme"
          onClick={() => setDark((d) => !d)}
          className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground transition-colors"
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
          <span>{dark ? "الوضع الفاتح" : "الوضع الداكن"}</span>
        </button>
      </div>
    </aside>
  );
}
