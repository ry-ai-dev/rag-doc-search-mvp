'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { createClient } from '@/lib/supabase/client';
import { MAX_QUESTION_LENGTH } from '@/lib/search/constants';

interface SearchSuccessResult {
  found: boolean;
  answer: string;
  sources: { fileName: string; pageNumber: number | null }[];
}

export default function Home() {
  const router = useRouter();
  const [question, setQuestion] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<SearchSuccessResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || question.trim().length === 0) {
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setResult(null);

    try {
      const response = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });

      if (response.status === 401) {
        router.push('/login');
        return;
      }

      const body = await response.json().catch(() => null);

      if (response.status === 403) {
        setErrorMessage('アクセスが許可されていません');
        return;
      }

      if (!response.ok) {
        setErrorMessage('サーバーエラーが発生しました');
        return;
      }

      setResult(body as SearchSuccessResult);
    } catch {
      setErrorMessage('サーバーエラーが発生しました');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
  }

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-zinc-50 dark:bg-black">
      <header className="flex items-center justify-between border-b border-black/[.08] px-6 py-4 dark:border-white/[.145]">
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          社内文書検索AI
        </h1>
        <button
          type="button"
          onClick={handleLogout}
          className="rounded-full border border-black/[.12] px-4 py-1.5 text-sm text-zinc-700 transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
        >
          ログアウト
        </button>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-6 py-8">
        <form onSubmit={handleSubmit} className="flex flex-col gap-2">
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            maxLength={MAX_QUESTION_LENGTH}
            rows={3}
            placeholder="質問を入力してください"
            disabled={isSubmitting}
            className="resize-none rounded-md border border-black/[.12] bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-500 disabled:opacity-60 dark:border-white/[.145] dark:bg-zinc-900 dark:text-zinc-50"
          />
          <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
            <span>
              {question.length} / {MAX_QUESTION_LENGTH}
            </span>
            <button
              type="submit"
              disabled={isSubmitting || question.trim().length === 0}
              className="rounded-full bg-foreground px-4 py-1.5 text-sm font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
            >
              {isSubmitting ? '送信中…' : '質問する'}
            </button>
          </div>
        </form>

        {errorMessage && (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
            {errorMessage}
          </p>
        )}

        {result && (
          <div className="rounded-md border border-black/[.08] bg-white p-4 dark:border-white/[.145] dark:bg-zinc-900">
            <p className="whitespace-pre-wrap text-sm text-zinc-900 dark:text-zinc-50">
              {result.answer}
            </p>

            {result.sources.length > 0 && (
              <div className="mt-4 border-t border-black/[.08] pt-3 dark:border-white/[.145]">
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">出典</p>
                <ul className="mt-1 flex flex-col gap-1">
                  {result.sources.map((source, index) => (
                    <li
                      key={`${source.fileName}-${source.pageNumber}-${index}`}
                      className="text-xs text-zinc-600 dark:text-zinc-400"
                    >
                      {source.fileName}
                      {source.pageNumber !== null ? `(${source.pageNumber}ページ)` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
