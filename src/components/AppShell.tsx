import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  Building2,
  CalendarOff,
  CheckSquare,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  MapPin,
  MapPinned,
  Menu,
  Moon,
  Network,
  Receipt,
  Settings,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRealtime } from '../context/RealtimeContext';
import { useTheme } from '../context/ThemeContext';
import { AvatarCircle, FieldTrackLogo } from './GlassUI';

export function AppShell() {
  const { user, company, unreadNotifications, logout, can } = useAuth();
  const { status: realtimeStatus } = useRealtime();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, visible: can('dashboard', 'view') },
    { to: '/users', label: 'Users', icon: Users, visible: can('users', 'view') },
    { to: '/org-structure', label: 'Org Structure', icon: Network, visible: can('orgTree', 'view') },
    { to: '/tracking', label: 'Tracking', icon: MapPin, visible: can('tracking', 'view') },
    { to: '/tasks', label: 'Tasks', icon: CheckSquare, visible: can('tasks', 'view') },
    { to: '/customers', label: 'Customers', icon: Building2, visible: can('customers', 'view') },
    { to: '/locations', label: 'Locations', icon: MapPinned, visible: can('locations', 'view') },
    { to: '/leave', label: 'Leave', icon: CalendarOff, visible: can('leave', 'view') },
    { to: '/reimbursement', label: 'Reimbursement', icon: Receipt, visible: can('reimbursements', 'view') },
    { to: '/forms', label: 'Forms', icon: ClipboardList, visible: can('forms', 'view') },
    { to: '/reports', label: 'Reports', icon: BarChart3, visible: can('reports', 'view') },
    { to: '/settings', label: 'Settings', icon: Settings, visible: can('settings', 'view') || can('roles', 'view') },
    {
      to: '/notifications',
      label: 'Notifications',
      icon: Bell,
      badge: unreadNotifications,
      visible: true,
    },
  ].filter((item) => item.visible);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const liveBadge = (
    <div
      data-testid="live-connection-badge"
      data-status={realtimeStatus}
      title={
        realtimeStatus === 'connected'
          ? 'Real-time updates active'
          : realtimeStatus === 'reconnecting'
            ? 'Connection interrupted — reconnecting automatically'
            : 'Real-time updates offline'
      }
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
        realtimeStatus === 'connected'
          ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
          : realtimeStatus === 'reconnecting'
            ? 'bg-amber-500/15 border-amber-500/35 text-amber-700 dark:text-amber-300'
            : 'bg-slate-500/12 border-slate-500/25 text-slate-600 dark:text-slate-400'
      }`}
    >
      <span
        className={`w-2 h-2 rounded-full ${
          realtimeStatus === 'connected'
            ? 'bg-emerald-500 animate-pulse'
            : realtimeStatus === 'reconnecting'
              ? 'bg-amber-500 animate-ping'
              : 'bg-slate-400'
        }`}
      />
      <span>
        {realtimeStatus === 'connected'
          ? 'Live'
          : realtimeStatus === 'reconnecting'
            ? 'Reconnecting'
            : 'Offline'}
      </span>
    </div>
  );

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand Lockup */}
      <div className="flex items-center justify-between gap-3 px-2 pt-0.5 pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <FieldTrackLogo size={36} />
          <div className="min-w-0">
            <div className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
              FieldTrack
            </div>
            <div className="text-xs font-medium text-slate-600 dark:text-sky-300/80 truncate">
              {company?.name || 'Workspace'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 rounded-xl hover:bg-slate-900/10 dark:hover:bg-white/10"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Main navigation" className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl text-[13.5px] font-semibold transition-all duration-200 min-h-[38px] whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'nav-pill-active'
                    : 'text-slate-700 dark:text-slate-200/85 hover:bg-slate-900/5 dark:hover:bg-white/10 hover:text-slate-950 dark:hover:text-white'
                }`
              }
            >
              <span className="flex items-center gap-3">
                <Icon className="w-[17px] h-[17px] shrink-0" />
                <span>{item.label}</span>
              </span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="px-2 py-0.5 text-[11px] font-bold tabular-num rounded-md bg-rose-500 text-white shadow-sm">
                  {item.badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Live Status, Theme Toggle & User Profile Card */}
      <div className="pt-3 mt-3 border-t border-slate-900/10 dark:border-white/12 space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Sync
          </span>
          {liveBadge}
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl btn-secondary-glass text-xs font-semibold min-h-[40px]"
        >
          <span className="flex items-center gap-2">
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-indigo-600" />
            )}
            <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
          </span>
          <span className="text-[11px] opacity-70">{theme === 'dark' ? 'Dark' : 'Light'}</span>
        </button>

        {user && (
          <div className="rounded-2xl p-3 bg-white/50 dark:bg-white/8 border border-slate-900/8 dark:border-white/12 flex items-center gap-3">
            <AvatarCircle name={user.name} size="sm" online={true} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {user.name}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300/80 capitalize truncate">
                {user.role.replace('_', ' ')}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              title="Sign out"
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="aurora-canvas min-h-screen flex flex-col lg:flex-row">
      {/* Mobile Compact Header (<=15% viewport height) */}
      <header className="lg:hidden sticky top-0 z-30 glass-panel mx-3 mt-3 px-4 py-2.5 rounded-2xl flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation menu"
          className="p-2 rounded-xl btn-secondary-glass min-w-[40px] min-h-[40px] flex items-center justify-center"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 min-w-0">
          <FieldTrackLogo size={28} />
          <span className="font-extrabold text-base text-slate-900 dark:text-white truncate">
            FieldTrack
          </span>
        </div>
        <div className="flex items-center gap-2">
          {liveBadge}
          <button
            type="button"
            onClick={() => navigate('/notifications')}
            aria-label="View notifications"
            className="relative p-2 rounded-xl btn-secondary-glass min-w-[40px] min-h-[40px] flex items-center justify-center"
          >
            <Bell className="w-4 h-4" />
            {unreadNotifications > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-[10px] font-bold text-white flex items-center justify-center">
                {unreadNotifications}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex bg-slate-950/60 backdrop-blur-sm">
          <aside className="glass-sidebar w-72 m-3 rounded-[26px] p-4 h-[calc(100vh-1.5rem)]">
            {sidebarContent}
          </aside>
          <button
            type="button"
            aria-label="Close navigation backdrop"
            className="flex-1"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Desktop Floating Liquid Glass Sidebar */}
      <aside className="hidden lg:block w-[256px] shrink-0 p-4 pr-0">
        <div className="glass-sidebar sticky top-4 h-[calc(100vh-2rem)] rounded-[28px] p-3.5">
          {sidebarContent}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 p-3 sm:p-4 lg:p-6">
        <Outlet />
      </main>
    </div>
  );
}
