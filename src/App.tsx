import { useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import type { AppTab, AuthUser, UserRole } from './types';
import { setAuthToken } from './utils/api';
import { TopBar } from './components/TopBar';
import { AuthModal } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InterpreterView } from './components/InterpreterView';
import { EventsView } from './components/EventsView';
import { TicketsView } from './components/TicketsView';
import { ConsoleView } from './components/ConsoleView';
import { LabView } from './components/LabView';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('events');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authContextMessage, setAuthContextMessage] = useState<string | undefined>(undefined);
  const [authDefaultRole, setAuthDefaultRole] = useState<UserRole>('attendee');
  const [ticketsRefresh, setTicketsRefresh] = useState(0);

  const openAuth = (message?: string, defaultRole: UserRole = 'attendee') => {
    setAuthContextMessage(message);
    setAuthDefaultRole(defaultRole);
    setAuthModalOpen(true);
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
  };

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <div className="isolate min-h-screen flex flex-col bg-[#F4F3F2] max-md:bg-transparent text-[#111111] relative overflow-x-clip">
          {/* Dedicated fixed mobile aurora layer (avoids iOS Safari background-attachment: fixed flicker) */}
          <div
            aria-hidden="true"
            className={`hidden max-md:block pointer-events-none fixed inset-0 -z-10 transition-all duration-500 mobile-aurora-${activeTab}`}
          />

          <TopBar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            user={user}
            onOpenAuth={() => openAuth()}
            onSignOut={handleSignOut}
          />

          <main className="relative flex-1 pb-24 md:pb-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'interpreter' && (
                <InterpreterView onNavigateTab={setActiveTab} />
              )}
              {activeTab === 'events' && (
                <EventsView
                  user={user}
                  onRequireAuth={(msg) => openAuth(msg, 'attendee')}
                  onBookingCreated={() => setTicketsRefresh((n) => n + 1)}
                />
              )}
              {activeTab === 'tickets' && (
                <TicketsView
                  user={user}
                  refreshSignal={ticketsRefresh}
                  onRequireAuth={(msg) => openAuth(msg, 'attendee')}
                  onBrowseEvents={() => setActiveTab('events')}
                />
              )}
              {activeTab === 'console' && (
                <ConsoleView
                  user={user}
                  onRequireAuth={(msg, role) => openAuth(msg, role ?? 'organizer')}
                />
              )}
              {activeTab === 'lab' && <LabView />}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="relative z-10 hidden md:block border-t border-neutral-200/70 bg-white/75 backdrop-blur-lg">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-5 text-xs text-neutral-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <span className="flex items-center gap-2">
              <span className="font-script text-xl font-bold text-[#111111] leading-none">
                Passlingo
              </span>
              <span>· Live travel interpretation & event-driven ticketing</span>
            </span>
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setActiveTab('events')} className="hover:text-[#111111]">
                Events
              </button>
              <button type="button" onClick={() => setActiveTab('lab')} className="hover:text-[#111111]">
                Lab
              </button>
            </div>
          </div>
        </footer>

        <AuthModal
          key={`${authDefaultRole}-${authModalOpen ? 'open' : 'closed'}`}
          isOpen={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          onAuthenticated={(u) => setUser(u)}
          defaultRole={authDefaultRole}
          contextMessage={authContextMessage}
        />
      </div>
      </MotionConfig>
    </ErrorBoundary>
  );
}
