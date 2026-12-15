import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  CalendarCheck,
  Camera,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Moon,
  Navigation,
  Phone,
  Sun,
  User,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { AppleSwitch, FieldTrackLogo } from '../components/GlassUI';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';

export function LoginPage() {
  const { login, registerCompany, sessionExpiredMessage, clearSessionExpiredMessage } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('admin@fieldtrack.demo');
  const [password, setPassword] = useState('FieldTrack@2026');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Registration fields
  const [companyName, setCompanyName] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [adminName, setAdminName] = useState('');
  const [phone, setPhone] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    clearSessionExpiredMessage();
    setSubmitting(true);

    try {
      if (mode === 'login') {
        await login(email.trim(), password);
        pushToast('Signed in to FieldTrack workspace', 'success');
      } else {
        await registerCompany({
          companyName: companyName.trim(),
          timezone,
          adminName: adminName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password,
        });
        pushToast('Company workspace created successfully', 'success');
      }
      navigate('/dashboard');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Authentication failed. Please try again.';
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (demoEmail: string) => {
    setMode('login');
    setEmail(demoEmail);
    setPassword('FieldTrack@2026');
    setErrorMsg(null);
  };

  return (
    <div className="aurora-canvas min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 relative overflow-hidden">
      {/* Subtle decorative glowing route horizon SVG at bottom (matches reference aesthetic) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1440 320"
        className="pointer-events-none fixed bottom-0 left-0 right-0 w-full h-64 opacity-35 dark:opacity-55"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="routeGlow" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
            <stop offset="30%" stopColor="#38bdf8" stopOpacity="0.85" />
            <stop offset="70%" stopColor="#818cf8" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 240 C 260 170, 440 285, 720 215 C 980 150, 1180 260, 1440 190"
          stroke="url(#routeGlow)"
          strokeWidth="2.5"
          fill="none"
        />
        <path
          d="M0 275 C 320 220, 620 295, 920 240 C 1160 195, 1300 250, 1440 230"
          stroke="url(#routeGlow)"
          strokeWidth="1.5"
          strokeOpacity="0.65"
          fill="none"
        />
      </svg>

      {/* Top right theme switcher */}
      <div className="fixed top-4 right-4 z-20">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="btn-secondary-glass rounded-full px-3.5 py-2 text-xs font-semibold flex items-center gap-2 min-h-[40px]"
        >
          {theme === 'dark' ? (
            <Sun className="w-4 h-4 text-amber-400" />
          ) : (
            <Moon className="w-4 h-4 text-indigo-600" />
          )}
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>

      {/* Main Frosted Liquid Glass Auth Card */}
      <div className="glass-panel relative z-10 w-full max-w-[460px] rounded-[30px] p-7 sm:p-9">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="w-16 h-16 rounded-full glass-card flex items-center justify-center mb-3">
            <FieldTrackLogo size={38} />
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            FieldTrack
          </span>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white mt-2">
            {mode === 'login' ? 'Welcome back' : 'Create company workspace'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-indigo-200/80 mt-1.5">
            {mode === 'login'
              ? 'Sign in to your company workspace'
              : 'Set up your organization and first Super Admin'}
          </p>
        </div>

        {sessionExpiredMessage && !errorMsg && (
          <div
            role="alert"
            data-testid="session-expired-banner"
            className="mb-5 rounded-2xl px-4 py-3 text-sm font-medium bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-200"
          >
            {sessionExpiredMessage}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mb-5 rounded-2xl px-4 py-3 text-sm font-medium bg-rose-500/15 border border-rose-500/35 text-rose-700 dark:text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label
                  htmlFor="reg-company"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Company Name
                </label>
                <div className="relative">
                  <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="reg-company"
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Acme Field Services"
                    className="glass-input w-full rounded-2xl pl-10 pr-4 py-3 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="reg-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Admin Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="reg-name"
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="glass-input w-full rounded-2xl pl-10 pr-3 py-3 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="reg-phone"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Phone Number
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="reg-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+919800001234"
                      className="glass-input w-full rounded-2xl pl-10 pr-3 py-3 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reg-tz"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Company Timezone
                </label>
                <select
                  id="reg-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="glass-input w-full rounded-2xl px-4 py-3 text-sm"
                >
                  <option value="Asia/Kolkata">Asia/Kolkata (UTC+05:30)</option>
                  <option value="UTC">UTC</option>
                  <option value="America/New_York">America/New_York</option>
                  <option value="America/Los_Angeles">America/Los_Angeles</option>
                  <option value="Europe/London">Europe/London</option>
                  <option value="Asia/Singapore">Asia/Singapore</option>
                </select>
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {mode === 'login' ? 'Email or Mobile Number' : 'Work Email'}
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-email"
                type={mode === 'login' ? 'text' : 'email'}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={
                  mode === 'login' ? 'you@company.com or +919410460640' : 'you@company.com'
                }
                className="glass-input w-full rounded-2xl pl-10 pr-4 py-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'register' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="glass-input w-full rounded-2xl pl-10 pr-11 py-3 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {mode === 'login' && (
            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-2.5">
                <AppleSwitch
                  checked={rememberMe}
                  onChange={setRememberMe}
                  label="Remember session preference"
                />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Keep workspace ready
                </span>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Multi-tenant JWT
              </span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="btn-primary-glass w-full rounded-full py-3.5 text-sm font-bold tracking-wide mt-2 min-h-[46px] cursor-pointer"
          >
            {submitting
              ? mode === 'login'
                ? 'Signing in...'
                : 'Creating workspace...'
              : mode === 'login'
                ? 'Sign In'
                : 'Create Company Account'}
          </button>
        </form>

        <div className="flex items-center gap-3 my-5">
          <div className="h-px flex-1 bg-slate-900/10 dark:bg-white/12" />
          <span className="text-xs text-slate-500 dark:text-slate-400">or</span>
          <div className="h-px flex-1 bg-slate-900/10 dark:bg-white/12" />
        </div>

        <div className="text-center">
          <button
            type="button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setErrorMsg(null);
              if (mode === 'login') {
                setEmail('');
                setPassword('');
              } else {
                setEmail('admin@fieldtrack.demo');
                setPassword('FieldTrack@2026');
              }
            }}
            className="text-sm font-semibold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
          >
            {mode === 'login' ? 'Create company account' : 'Back to workspace sign in'}
          </button>
        </div>

        {/* Quick Demo Credential Fillers */}
        {mode === 'login' && (
          <div className="mt-5 pt-4 border-t border-slate-900/10 dark:border-white/10">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 text-center mb-2.5">
              Demo Workspace Quick Fill (Apex Field Ops)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => fillDemo('admin@fieldtrack.demo')}
                className="btn-secondary-glass rounded-xl px-3 py-2 text-xs font-semibold text-left cursor-pointer"
              >
                <div className="text-slate-900 dark:text-white">Super Admin</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  admin@fieldtrack.demo
                </div>
              </button>
              <button
                type="button"
                onClick={() => fillDemo('priya.manager@fieldtrack.demo')}
                className="btn-secondary-glass rounded-xl px-3 py-2 text-xs font-semibold text-left cursor-pointer"
              >
                <div className="text-slate-900 dark:text-white">Sales Manager</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  priya.manager@fieldtrack.demo
                </div>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Capabilities Row (matches reference image) */}
      <div className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-3">
        <div className="glass-card rounded-2xl px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <Navigation className="w-4 h-4 text-sky-500 dark:text-sky-400" />
          <span>Live Tracking</span>
        </div>
        <div className="glass-card rounded-2xl px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <CalendarCheck className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
          <span>Attendance</span>
        </div>
        <div className="glass-card rounded-2xl px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <Camera className="w-4 h-4 text-teal-500 dark:text-teal-400" />
          <span>Visit Proof</span>
        </div>
      </div>
    </div>
  );
}
