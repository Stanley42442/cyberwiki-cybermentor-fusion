import { Link, useLocation, useNavigate } from "react-router-dom";
import { Search, Bell, LogOut, User, Menu, X, Brain, Sparkles, Sun, Moon, FileText } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";
import { useState, useRef, useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";

const Header = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, notifications, unreadCount, markNotificationRead } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [showNotifications, setShowNotifications] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navHidden, setNavHidden] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  // Ref for the avatar button so we can read its position
  const avatarBtnRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 57, right: 16 });
  const lastScrollY = useRef(0);
  const ticking = useRef(false);

  const isActive = (path: string) =>
    path === '/tutor'
      ? location.pathname.startsWith('/tutor')
      : location.pathname === path;

  // Recalculate dropdown position whenever it opens
  useEffect(() => {
    if (showUserMenu && avatarBtnRef.current) {
      const rect = avatarBtnRef.current.getBoundingClientRect();
      setMenuPos({
        top: rect.bottom + 4,
        right: window.innerWidth - rect.right,
      });
    }
  }, [showUserMenu]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setShowNotifications(false);
      // Check both the avatar button wrapper AND the dropdown div itself —
      // the dropdown is rendered outside userMenuRef to escape the nav stacking
      // context, so without dropdownRef the handler closes the menu before
      // any Link/button click inside it can fire.
      const insideMenu =
        (userMenuRef.current?.contains(e.target as Node)) ||
        (dropdownRef.current?.contains(e.target as Node));
      if (!insideMenu) setShowUserMenu(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Close drawer on route change
  useEffect(() => { setMobileOpen(false); }, [location.pathname]);

  // Body scroll lock when drawer is open
  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = 'hidden';
      document.body.style.touchAction = 'none';
    } else {
      document.body.style.overflow = '';
      document.body.style.touchAction = '';
    }
    return () => {
      document.body.style.overflow = '';
      document.body.style.touchAction = '';
    };
  }, [mobileOpen]);

  // Auto-hide nav on scroll down, show on scroll up — mobile only.
  // On desktop/tablet (md breakpoint, same one used by the nav layout itself
  // below) the bar stays fixed and always visible; auto-hiding only makes
  // sense on the compact mobile bar where screen real estate is scarce.
  useEffect(() => {
    const onScroll = () => {
      if (ticking.current) return;
      ticking.current = true;
      requestAnimationFrame(() => {
        if (window.innerWidth >= 768) {
          // Desktop/tablet — never hide, regardless of scroll direction.
          setNavHidden(false);
          lastScrollY.current = window.scrollY;
          ticking.current = false;
          return;
        }
        const current = window.scrollY;
        if (current > lastScrollY.current + 6 && current > 80) {
          setNavHidden(true);
        } else if (current < lastScrollY.current - 4) {
          setNavHidden(false);
        }
        lastScrollY.current = current;
        ticking.current = false;
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    // If the viewport crosses into desktop/tablet width without a scroll
    // event firing first (e.g. rotating a tablet, resizing a window), make
    // sure the nav doesn't stay stuck hidden.
    const onResize = () => {
      if (window.innerWidth >= 768) setNavHidden(false);
    };
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const userNotifications = notifications.filter(n => n.userId === user?.mat_number || n.userId === user?.id);

  const navLinks = [
    { to: "/", label: "Home" },
    { to: "/browse", label: "Browse" },
    { to: "/session", label: "Session" },
    { to: "/search", label: "Search", icon: <Search className="h-3.5 w-3.5" /> },
    { to: "/tutor", label: "AI Tutor", icon: <Brain className="h-3.5 w-3.5" />, highlight: true },
    { to: "/issues", label: "Issues" },
    { to: "/leaderboard", label: "Leaderboard" },
  ];

  return (
    <>
      <motion.nav
        animate={{ y: navHidden ? '-100%' : '0%' }}
        transition={{ duration: 0.28, ease: [0.4, 0, 0.2, 1] }}
        className="fixed top-0 left-0 right-0 z-50 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80"
      >
        <div className="container mx-auto flex h-14 items-center justify-between px-4">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-2 flex-shrink-0">
            <img src="/favicon.png" alt="CyberWiki" className="h-7 w-7 rounded-md" />
            <span className="font-semibold text-foreground">
              Cyber<span className="text-primary font-bold">Wiki</span>
            </span>
          </Link>

          {/* Desktop nav */}
          <div className="hidden md:flex items-center gap-5">
            {navLinks.map(link => (
              <Link
                key={link.to}
                to={link.to}
                className={`text-sm flex items-center gap-1.5 transition-colors font-medium ${
                  isActive(link.to)
                    ? "text-primary"
                    : link.highlight
                    ? "text-primary/70 hover:text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {link.icon}{link.label}
                {link.highlight && (
                  <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono rounded bg-primary/15 text-primary border border-primary/25">
                    AI
                  </span>
                )}
              </Link>
            ))}
            {user && (
              <Link
                to="/subscribe"
                className={`text-sm flex items-center gap-1.5 transition-colors font-medium ${
                  isActive('/subscribe')
                    ? 'text-amber-400'
                    : 'text-amber-400/70 hover:text-amber-400'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Subscribe
                {user.tier === 'subscriber' && new Date((user as Record<string, unknown>).subscription_expires_at as string) > new Date() && (
                  <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono rounded bg-amber-400/15 text-amber-400 border border-amber-400/25">
                    PRO
                  </span>
                )}
              </Link>
            )}
          </div>

          <div className="flex items-center gap-3">
            {/* Theme toggle */}
            <button
              onClick={toggleTheme}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-lg hover:bg-secondary/60"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {user && (
              <div className="relative" ref={notifRef}>
                <button
                  onClick={() => setShowNotifications(!showNotifications)}
                  className="p-2 text-muted-foreground hover:text-foreground transition-colors relative"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full bg-primary text-primary-foreground text-[10px] flex items-center justify-center font-bold">
                      {unreadCount}
                    </span>
                  )}
                </button>
                {showNotifications && (
                  <div className="fixed top-[56px] right-3 w-80 max-w-[calc(100vw-0.75rem)] bg-card border border-border rounded-xl shadow-xl overflow-hidden z-[9990]">
                    <div className="p-3 border-b border-border font-semibold text-sm">Notifications</div>
                    <div className="max-h-64 overflow-y-auto">
                      {userNotifications.length === 0 ? (
                        <div className="p-4 text-sm text-muted-foreground text-center">No notifications</div>
                      ) : (
                        userNotifications.slice(0, 10).map(n => (
                          <button
                            key={n.id}
                            onClick={() => markNotificationRead(n.id)}
                            className={`w-full text-left p-3 border-b border-border text-sm hover:bg-secondary/50 transition-colors ${!n.read ? 'bg-primary/5' : ''}`}
                          >
                            <p className={`${!n.read ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{n.message}</p>
                            <p className="text-xs text-muted-foreground mt-1">{new Date(n.createdAt).toLocaleDateString()}</p>
                          </button>
                        ))
                      )}
                    </div>
                    <Link
                      to="/notifications"
                      onClick={() => setShowNotifications(false)}
                      className="block text-center p-2.5 text-xs font-medium text-primary hover:bg-secondary/50 transition-colors border-t border-border"
                    >
                      View all notifications
                    </Link>
                  </div>
                )}
              </div>
            )}

            {user ? (
              // Avatar button — kept inside nav for layout, but the dropdown is rendered OUTSIDE
              <div className="hidden md:block" ref={userMenuRef}>
                <button
                  ref={avatarBtnRef}
                  onClick={() => setShowUserMenu(v => !v)}
                  className="h-8 w-8 rounded-full bg-primary/20 border border-primary/30 overflow-hidden flex items-center justify-center text-primary text-xs font-bold hover:bg-primary/30 transition-colors"
                >
                  {user.avatar_url ? (
                    <img src={user.avatar_url} alt={user.display_name} className="h-full w-full object-cover" />
                  ) : (
                    user.display_name.charAt(0).toUpperCase()
                  )}
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="hidden md:inline-flex px-4 py-1.5 text-sm font-medium rounded-full bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                Login
              </Link>
            )}

            {/* Mobile hamburger */}
            <button onClick={() => setMobileOpen(!mobileOpen)} className="md:hidden p-2 text-muted-foreground hover:text-foreground transition-colors">
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </motion.nav>

      {/* Spacer so fixed nav doesn't overlap page content */}
      <div className="h-14 flex-shrink-0" />

      {/* ─── User menu dropdown — rendered OUTSIDE motion.nav to escape its stacking context ─── */}
      {user && showUserMenu && (
        <div
          ref={dropdownRef}
          style={{ top: menuPos.top, right: menuPos.right }}
          className="fixed w-48 bg-card border border-border rounded-xl shadow-xl overflow-hidden z-[9991]"
        >
          <div className="p-3 border-b border-border">
            <p className="font-semibold text-sm text-foreground">{user.display_name}</p>
            <p className="text-xs text-muted-foreground">{user.mat_number}</p>
          </div>
          <Link to="/profile" className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-secondary/50 transition-colors" onClick={() => setShowUserMenu(false)}>
            <User className="h-4 w-4" /> Profile
          </Link>
          <Link to="/my-submissions" className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-secondary/50 transition-colors" onClick={() => setShowUserMenu(false)}>
            <FileText className="h-4 w-4" /> My Submissions
          </Link>
          <Link to="/subscribe" className="flex items-center gap-2 px-3 py-2 text-sm text-amber-400 hover:bg-secondary/50 transition-colors" onClick={() => setShowUserMenu(false)}>
            <Sparkles className="h-4 w-4" /> Subscribe
          </Link>
          <Link to="/tutor" className="flex items-center gap-2 px-3 py-2 text-sm text-primary hover:bg-secondary/50 transition-colors" onClick={() => setShowUserMenu(false)}>
            <Brain className="h-4 w-4" /> AI Tutor
          </Link>
          {user.tier === 'admin' && (
            <Link to="/admin" className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-secondary/50 transition-colors" onClick={() => setShowUserMenu(false)}>
              ⚙️ Admin Panel
            </Link>
          )}
          <button
            onClick={() => { logout(); setShowUserMenu(false); navigate('/'); }}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-destructive hover:bg-secondary/50 transition-colors"
          >
            <LogOut className="h-4 w-4" /> Logout
          </button>
        </div>
      )}

      {/* Mobile drawer — rendered outside the nav so it overlays the full page */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            {/* Backdrop */}
            <motion.div
              key="backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22 }}
              className="fixed inset-0 z-[9998] bg-black/60 backdrop-blur-sm md:hidden"
              onClick={() => setMobileOpen(false)}
            />

            {/* Drawer sliding in from the right */}
            <motion.div
              key="drawer"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", stiffness: 320, damping: 32 }}
              className="fixed top-0 right-0 z-[9999] w-[78vw] max-w-[320px] bg-background border-l border-border shadow-2xl md:hidden"
              style={{ height: "100dvh", display: "flex", flexDirection: "column" }}
            >
              {/* Drawer header */}
              <div className="flex items-center justify-between px-4 h-14 border-b border-border flex-shrink-0">
                <Link to="/" className="flex items-center gap-2" onClick={() => setMobileOpen(false)}>
                  <img src="/favicon.png" alt="CyberWiki" className="h-6 w-6 rounded-md" />
                  <span className="font-semibold text-foreground text-sm">
                    Cyber<span className="text-primary font-bold">Wiki</span>
                  </span>
                </Link>
                <button
                  onClick={() => setMobileOpen(false)}
                  className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-lg hover:bg-secondary/60"
                  aria-label="Close menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Drawer nav links — scrollable */}
              <div className="overflow-y-auto py-2 px-3 space-y-0.5" style={{ flex: "1 1 0", minHeight: 0 }}>
                {navLinks.map(link => (
                  <Link
                    key={link.to}
                    to={link.to}
                    className={`flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm transition-colors min-h-[48px] ${
                      isActive(link.to)
                        ? "bg-primary/10 text-primary font-medium"
                        : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                    }`}
                  >
                    {link.icon} {link.label}
                    {link.highlight && (
                      <span className="ml-auto px-1.5 py-0.5 text-[10px] font-mono rounded bg-primary/15 text-primary border border-primary/25">
                        AI
                      </span>
                    )}
                  </Link>
                ))}

                <div className="border-t border-border my-2 mx-1" />

                {/* Theme toggle */}
                <button
                  onClick={toggleTheme}
                  className="w-full flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm text-muted-foreground hover:bg-secondary/50 hover:text-foreground min-h-[48px] transition-colors"
                >
                  {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                  {theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                </button>

                <div className="border-t border-border my-2 mx-1" />

                {user ? (
                  <>
                    <Link
                      to="/profile"
                      className="flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm text-muted-foreground hover:bg-secondary/50 hover:text-foreground min-h-[48px] transition-colors"
                    >
                      <User className="h-4 w-4" /> Profile
                    </Link>
                    <Link
                      to="/my-submissions"
                      className="flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm text-muted-foreground hover:bg-secondary/50 hover:text-foreground min-h-[48px] transition-colors"
                    >
                      <FileText className="h-4 w-4" /> My Submissions
                    </Link>
                    <Link
                      to="/subscribe"
                      className="flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm text-amber-400 hover:bg-secondary/50 min-h-[48px] transition-colors"
                    >
                      <Sparkles className="h-4 w-4" /> Subscribe
                      {user.tier === 'subscriber' && new Date((user as Record<string, unknown>).subscription_expires_at as string) > new Date() && (
                        <span className="ml-auto px-1.5 py-0.5 text-[10px] font-mono rounded bg-amber-400/15 text-amber-400 border border-amber-400/25">PRO</span>
                      )}
                    </Link>
                    {user.tier === 'admin' && (
                      <Link
                        to="/admin"
                        className="flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm text-muted-foreground hover:bg-secondary/50 hover:text-foreground min-h-[48px] transition-colors"
                      >
                        ⚙️ Admin Panel
                      </Link>
                    )}
                  </>
                ) : (
                  <Link
                    to="/login"
                    className="flex items-center justify-center px-3 py-3 rounded-lg text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 min-h-[48px] transition-colors"
                  >
                    Login
                  </Link>
                )}
              </div>

              {/* Drawer footer — user info + logout pinned to bottom */}
              {user && (
                <div className="border-t border-border px-3 py-3 flex-shrink-0">
                  <div className="flex items-center gap-3 px-3 py-2 mb-1">
                    <div className="h-8 w-8 rounded-full bg-primary/20 border border-primary/30 overflow-hidden flex items-center justify-center text-primary text-xs font-bold flex-shrink-0">
                      {user.avatar_url ? (
                        <img src={user.avatar_url} alt={user.display_name} className="h-full w-full object-cover" />
                      ) : (
                        user.display_name.charAt(0).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">{user.display_name}</p>
                      <p className="text-xs text-muted-foreground truncate">{user.mat_number}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => { logout(); navigate('/'); setMobileOpen(false); }}
                    className="w-full flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm text-destructive hover:bg-secondary/50 min-h-[48px] transition-colors"
                  >
                    <LogOut className="h-4 w-4" /> Logout
                  </button>
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
};

export default Header;
