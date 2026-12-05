'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { FiMail, FiArrowLeft, FiCheckCircle } from 'react-icons/fi';
import { createBrowserSupabaseClient } from '../../lib/supabase/client';

const ERROR_MESSAGES: Record<string, string> = {
  missing_code: '登录链接无效，请重新获取。',
  exchange_failed: '登录链接已过期，请重新获取。',
};

function LoginForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const errorCode = searchParams.get('error');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;

    setStatus('sending');
    setMessage('');

    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });

      if (error) throw error;
      setStatus('sent');
    } catch (err) {
      setStatus('error');
      setMessage(
        err instanceof Error && err.message.includes('rate')
          ? '发送过于频繁，请稍后再试。'
          : '发送失败，请检查邮箱后重试。',
      );
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800 mb-8 transition-colors"
        >
          <FiArrowLeft size={14} />
          返回灵感流
        </Link>

        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          登录 Team Spark
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          输入邮箱，我们会发一个一次性登录链接给你。不需要密码。
        </p>

        {errorCode && ERROR_MESSAGES[errorCode] && (
          <p role="alert" className="mt-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {ERROR_MESSAGES[errorCode]}
          </p>
        )}

        {status === 'sent' ? (
          <div className="mt-8 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
            <div className="flex items-center gap-2 text-emerald-800 font-medium text-sm">
              <FiCheckCircle />
              登录链接已发送
            </div>
            <p className="mt-1.5 text-sm text-emerald-700">
              请查收 <span className="font-medium">{email}</span> 的收件箱并点击链接完成登录。
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-8 space-y-3">
            <label htmlFor="email" className="sr-only">
              邮箱地址
            </label>
            <div className="relative">
              <FiMail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={status === 'sending'}
                className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm
                           text-slate-900 placeholder:text-slate-400
                           focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200
                           disabled:opacity-60"
              />
            </div>

            {status === 'error' && message && (
              <p role="alert" className="text-sm text-red-600">
                {message}
              </p>
            )}

            <button
              type="submit"
              disabled={status === 'sending' || !email.trim()}
              className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-medium text-white
                         transition-colors hover:bg-slate-800
                         disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status === 'sending' ? '发送中…' : '发送登录链接'}
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-xs text-slate-400">
          不登录也可以发布公开灵感，登录后可以管理自己的内容。
        </p>
      </div>
    </main>
  );
}

/**
 * `useSearchParams` forces the nearest Suspense boundary into client-side
 * rendering. Without this wrapper, `next build` fails the static-render pass
 * with "useSearchParams() should be wrapped in a suspense boundary".
 */
export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <LoginForm />
    </Suspense>
  );
}
