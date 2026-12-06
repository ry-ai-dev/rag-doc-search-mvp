'use client';

import { useActionState } from 'react';
import { sendMagicLink, type SendMagicLinkResult } from './actions';

const initialState: SendMagicLinkResult = { message: '' };

export default function LoginPage() {
  const [state, formAction, isPending] = useActionState(sendMagicLink, initialState);

  return (
    <div className="flex min-h-screen flex-1 items-center justify-center bg-zinc-50 px-4 dark:bg-black">
      <div className="w-full max-w-sm rounded-xl border border-black/[.08] bg-white p-8 shadow-sm dark:border-white/[.145] dark:bg-zinc-900">
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
          社内文書検索AI ログイン
        </h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          許可されたメールアドレスを入力してください。ログイン用のリンクをメールで送信します。
        </p>

        <form action={formAction} className="mt-6 flex flex-col gap-3">
          <label htmlFor="email" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            メールアドレス
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="email"
            placeholder="name@example.com"
            disabled={isPending}
            className="rounded-md border border-black/[.12] bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-500 disabled:opacity-60 dark:border-white/[.145] dark:bg-zinc-800 dark:text-zinc-50"
          />
          <button
            type="submit"
            disabled={isPending}
            className="mt-2 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
          >
            {isPending ? '送信中…' : 'ログイン用メールを送信'}
          </button>
        </form>

        {state.message && (
          <p className="mt-4 text-sm text-zinc-700 dark:text-zinc-300">{state.message}</p>
        )}
      </div>
    </div>
  );
}
