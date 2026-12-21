import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Lock, Mail, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { FocusCore3D } from '../components/FocusCore3D';
import { LanguageToggle } from '../components/LanguageToggle';

const BACKDROP_IMG = '/src/assets/images/devflow_auth_backdrop_1797635145236.jpg';

export function AuthPage() {
  const { login, register } = useAuth();
  const { t, lang, calendar, translateError } = useI18n();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('developer');
  const [seedStarter, setSeedStarter] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register({
          name,
          email,
          password,
          role,
          seedStarter,
          language: lang,
          calendar_system: calendar,
        });
      }
      navigate('/');
    } catch (err) {
      setError(translateError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full bg-[#060A14] text-slate-100 grid lg:grid-cols-12">
      {/* Always-accessible language switcher before login */}
      <div className="fixed top-4 end-4 z-30">
        <LanguageToggle />
      </div>

      {/* Start atmospheric brand panel */}
      <section className="relative hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between p-12 overflow-hidden border-e border-white/[0.07]">
        <img
          src={BACKDROP_IMG}
          alt={t('app.name')}
          className="absolute inset-0 h-full w-full object-cover opacity-55"
          referrerPolicy="no-referrer"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#060A14] via-[#060A14]/65 to-[#060A14]/45" />

        <div className="relative z-10 flex items-center gap-3">
          <img src="/icon.svg" alt={t('app.name')} className="h-9 w-9 rounded-lg" referrerPolicy="no-referrer" />
          <span className="text-xl font-bold tracking-tight text-white">{t('app.name')}</span>
        </div>

        <div className="relative z-10 my-auto py-8 flex flex-col items-start gap-6">
          <div className="w-full max-w-[340px] h-[250px]">
            <FocusCore3D active compact className="h-full w-full" />
          </div>
          <div className="max-w-lg space-y-3">
            <h1 className="text-4xl font-bold tracking-tight text-white leading-[1.2]">
              {t('auth.heroTitle')}
            </h1>
            <p className="text-[15px] leading-relaxed text-slate-300">
              {t('auth.heroSubtitle')}
            </p>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-4 text-xs text-slate-400">
          <span>{t('auth.heroTag1')}</span>
          <span aria-hidden="true">·</span>
          <span>{t('auth.heroTag2')}</span>
          <span aria-hidden="true">·</span>
          <span>{t('auth.heroTag3')}</span>
        </div>
      </section>

      {/* End form panel */}
      <section className="lg:col-span-6 xl:col-span-5 flex items-center justify-center p-6 sm:p-10 pt-20 lg:pt-10">
        <div className="w-full max-w-md space-y-7">
          <div className="lg:hidden flex items-center gap-2.5">
            <img src="/icon.svg" alt={t('app.name')} className="h-8 w-8 rounded-lg" referrerPolicy="no-referrer" />
            <span className="text-lg font-bold text-white">{t('app.name')}</span>
          </div>

          <div className="space-y-2">
            <h2 className="text-2xl font-bold text-white">
              {mode === 'login' ? t('auth.signInTitle') : t('auth.registerTitle')}
            </h2>
            <p className="text-sm text-slate-400">
              {mode === 'login' ? t('auth.signInSubtitle') : t('auth.registerSubtitle')}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.05] border border-white/[0.07]">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'register' ? 'bg-white/[0.12] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t('auth.createTab')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'login' ? 'bg-white/[0.12] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t('auth.signInTab')}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-300">
                  {t('auth.fullName')}
                </label>
                <div className="relative">
                  <UserIcon className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                  <input
                    id="auth-name"
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('auth.fullNamePlaceholder')}
                    className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] ps-10 pe-4 py-2.5 text-sm text-white placeholder:text-slate-500"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300">
                {t('auth.email')}
              </label>
              <div className="relative">
                <Mail className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('auth.emailPlaceholder')}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] ps-10 pe-4 py-2.5 text-sm text-white placeholder:text-slate-500"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
                {t('auth.password')}
              </label>
              <div className="relative">
                <Lock className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? t('auth.passwordPlaceholderNew') : t('auth.passwordPlaceholderLogin')}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] ps-10 pe-4 py-2.5 text-sm text-white placeholder:text-slate-500"
                />
              </div>
            </div>

            {mode === 'register' && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="auth-role" className="block text-xs font-medium text-slate-300">
                    {t('auth.primaryFocus')}
                  </label>
                  <select
                    id="auth-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="focus-ring w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                  >
                    <option value="developer">{t('roles.developer')}</option>
                    <option value="student">{t('roles.student')}</option>
                    <option value="designer">{t('roles.designer')}</option>
                    <option value="researcher">{t('roles.researcher')}</option>
                  </select>
                </div>

                <label className="flex items-start gap-3 pt-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={seedStarter}
                    onChange={(e) => setSeedStarter(e.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-white/20 bg-white/5 accent-cyan-400"
                  />
                  <span className="text-xs leading-relaxed text-slate-400">
                    {t('auth.starterLabel')}
                  </span>
                </label>
              </>
            )}

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="focus-ring accent-btn w-full inline-flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold text-white disabled:opacity-60 cursor-pointer"
            >
              <span>
                {submitting
                  ? t('auth.pleaseWait')
                  : mode === 'login'
                    ? t('auth.submitLogin')
                    : t('auth.submitRegister')}
              </span>
              <ArrowRight className="h-4 w-4 rtl-flip" />
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
