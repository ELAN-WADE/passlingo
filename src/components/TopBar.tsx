import { motion } from 'framer-motion';
import { CalendarDays, LayoutGrid, Mic, FlaskConical, Ticket } from 'lucide-react';
import type { AppTab, AuthUser } from '../types';

interface TopBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: typeof Mic }> = [
  { id: 'interpreter', label: 'Interpreter', icon: Mic },
  { id: 'events', label: 'Events', icon: CalendarDays },
  { id: 'tickets', label: 'Tickets', icon: Ticket },
  { id: 'console', label: 'Console', icon: LayoutGrid },
  { id: 'lab', label: 'Lab', icon: FlaskConical },
];

export function TopBar({ activeTab, onSelectTab, user, onOpenAuth, onSignOut }: TopBarProps) {
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-white/60 bg-white/75 backdrop-blur-xl shadow-[0_4px_24px_rgba(17,17,17,0.03)] max-md:border-white/15 max-md:bg-[#0D0A1E]/40 max-md:backdrop-blur-2xl max-md:shadow-none">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          <a
            href="#events"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('events');
            }}
            className="font-script text-[30px] font-bold leading-none tracking-tight text-[#111111] max-md:text-white hover:text-[#D93829] max-md:hover:text-[#FB7185] transition-colors whitespace-nowrap shrink-0"
          >
            Passlingo
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-2 text-sm font-medium text-neutral-500"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative rounded-full px-4 py-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-[#111111] font-semibold'
                      : 'text-neutral-500 hover:text-[#111111]'
                  }`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {isActive && (
                    <motion.span
                      layoutId="nav-active-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-white shadow-[0_6px_18px_rgba(17,17,17,0.08)]"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-1.5">
                    {isActive && (
                      <motion.span
                        layoutId="nav-active-dot"
                        transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                        className="h-1.5 w-1.5 rounded-full bg-[#D93829]"
                      />
                    )}
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={onSignOut}
                title={`Signed in as ${user.email} (${user.role}). Click to sign out.`}
                className="rounded-full border border-neutral-200/80 bg-white/85 px-4 py-2 text-xs font-medium text-[#111111] backdrop-blur-md hover:border-neutral-300 hover:bg-white max-md:border-white/25 max-md:bg-white/14 max-md:text-white max-md:hover:bg-white/24 transition-colors whitespace-nowrap shrink-0"
              >
                Sign out · {user.name.split(' ')[0]}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-semibold text-white shadow-[0_6px_18px_rgba(17,17,17,0.18)] hover:bg-[#D93829] max-md:bg-white max-md:text-[#111111] max-md:shadow-[0_8px_22px_rgba(0,0,0,0.28)] max-md:hover:bg-white/90 transition-colors whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile floating frosted-glass aurora bottom dock with elevated circular active pop-out */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-4 bottom-4 z-40 flex md:hidden items-center justify-around rounded-full border border-white/25 bg-[#120A2A]/74 px-2.5 h-[58px] backdrop-blur-2xl shadow-[0_18px_42px_rgba(0,0,0,0.48)]"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              className="relative flex h-12 w-12 items-center justify-center rounded-full focus-visible:outline-white"
            >
              {isActive ? (
                <motion.span
                  layoutId="mobile-dock-active"
                  transition={{ type: 'spring', stiffness: 460, damping: 30 }}
                  className="flex h-12 w-12 -translate-y-4 items-center justify-center rounded-full bg-white text-[#D93829] ring-4 ring-white/30 shadow-[0_12px_30px_rgba(0,0,0,0.4)]"
                >
                  <Icon className="h-[20px] w-[20px]" />
                </motion.span>
              ) : (
                <span className="flex h-10 w-10 items-center justify-center rounded-full text-white/80 hover:text-white transition-colors">
                  <Icon className="h-[18px] w-[18px]" />
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </>
  );
}
