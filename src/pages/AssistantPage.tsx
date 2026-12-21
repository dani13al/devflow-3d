import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, ClipboardList, ListTree, MessageSquare, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useI18n } from '../context/I18nContext';
import type { AiMessage, SuggestedTask } from '../types';

type AiMode = 'chat' | 'breakdown' | 'plan_day' | 'weekly_review';

// Safe inline markdown renderer (no dangerouslySetInnerHTML)
function SafeMessageText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={i} className="font-semibold text-white pt-1">
              {trimmed.slice(4)}
            </h4>
          );
        }
        if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
          return (
            <h3 key={i} className="text-[15px] font-semibold text-cyan-200 pt-1">
              {trimmed.replace(/^#+\s+/, '')}
            </h3>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <p key={i} className="ps-3 text-slate-200">
              • {trimmed.slice(2).replace(/\*\*(.*?)\*\*/g, '$1')}
            </p>
          );
        }
        return (
          <p key={i} className="text-slate-200">
            {trimmed.replace(/\*\*(.*?)\*\*/g, '$1')}
          </p>
        );
      })}
    </div>
  );
}

export function AssistantPage() {
  const { t, lang, formatDigits, translateError } = useI18n();
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [mode, setMode] = useState<AiMode>('chat');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(new Set());
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const quickPrompts = [
    t('assistant.quick1'),
    t('assistant.quick2'),
    t('assistant.quick3'),
    t('assistant.quick4'),
  ];

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ messages: AiMessage[] }>('/api/ai/messages');
      setMessages(data.messages);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const runSpecializedAi = async (
    endpoint: string,
    payload: Record<string, string>,
    userLabel: string,
  ) => {
    if (sending) return;
    setSending(true);
    setError(null);
    const now = new Date().toISOString();
    const userMsg: AiMessage = {
      id: `local-u-${Date.now()}`,
      role: 'user',
      content: userLabel,
      suggestedTasks: [],
      created_at: now,
    };
    setMessages((prev) => [...prev, userMsg]);
    try {
      const res = await apiFetch<{ reply: string; suggestedTasks: SuggestedTask[] }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ ...payload, language: lang }),
      });
      const aiMsg: AiMessage = {
        id: `local-a-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        suggestedTasks: res.suggestedTasks || [],
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      setError(translateError(err) || t('assistant.reachError'));
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
    } finally {
      setSending(false);
    }
  };

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    if (mode === 'breakdown') {
      setInput('');
      await runSpecializedAi(
        '/api/ai/task-breakdown',
        { goal: trimmed },
        t('assistant.promptBreakdownPrefix', { goal: trimmed }),
      );
      return;
    }
    setSending(true);
    setError(null);
    setInput('');

    const optimisticId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: optimisticId, role: 'user', content: trimmed, suggestedTasks: [], created_at: new Date().toISOString() },
    ]);

    try {
      const res = await apiFetch<{ userMessage: AiMessage; assistantMessage: AiMessage }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ message: trimmed, language: lang }),
      });
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticId),
        res.userMessage,
        res.assistantMessage,
      ]);
    } catch (err) {
      setError(translateError(err) || t('assistant.reachError'));
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setInput(trimmed);
    } finally {
      setSending(false);
    }
  };

  const handleAddSuggestedTask = async (task: SuggestedTask, key: string) => {
    await apiFetch('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: task.title,
        description: task.reason,
        priority: task.priority,
        estimated_minutes: task.estimated_minutes,
        status: 'todo',
        due_date: new Date().toISOString().slice(0, 10),
      }),
    });
    setAddedKeys((prev) => new Set(prev).add(key));
  };

  const handleClear = async () => {
    await apiFetch('/api/ai/messages', { method: 'DELETE' });
    setMessages([]);
  };

  return (
    <div className="space-y-5 flex flex-col min-h-[calc(100vh-140px)]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('assistant.title')}</h1>
          <p className="text-sm text-slate-400">{t('assistant.subtitle')}</p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => void handleClear()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs text-slate-300 hover:bg-white/[0.08] whitespace-nowrap self-start"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{t('assistant.clearChat')}</span>
          </button>
        )}
      </div>

      {/* Mode Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setMode('chat')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium border transition-colors ${
            mode === 'chat'
              ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-200'
              : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          <span>{t('assistant.modeChat')}</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('breakdown')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium border transition-colors ${
            mode === 'breakdown'
              ? 'border-violet-400/40 bg-violet-500/20 text-violet-200'
              : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
          }`}
        >
          <ListTree className="h-3.5 w-3.5" />
          <span>{t('assistant.modeBreakdown')}</span>
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={() => {
            setMode('plan_day');
            void runSpecializedAi('/api/ai/plan-day', { date: 'today and tomorrow' }, t('assistant.promptPlanDay'));
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <CalendarDays className="h-3.5 w-3.5 text-cyan-300" />
          <span>{t('assistant.modePlanDay')}</span>
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={() => {
            setMode('weekly_review');
            void runSpecializedAi('/api/ai/weekly-review', {}, t('assistant.promptWeeklyReview'));
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <ClipboardList className="h-3.5 w-3.5 text-violet-300" />
          <span>{t('assistant.modeWeeklyReview')}</span>
        </button>
      </div>

      {/* Chat Viewport */}
      <div className="flex-1 glass-panel rounded-2xl p-5 sm:p-6 flex flex-col gap-5 overflow-hidden">
        <div className="flex-1 overflow-y-auto space-y-5 pe-1 max-h-[58vh]">
          {loading ? (
            <div className="h-40 rounded-xl bg-white/[0.03] animate-pulse" />
          ) : messages.length === 0 ? (
            <div className="py-10 text-center space-y-6">
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/25 to-cyan-400/20 border border-white/10">
                <Sparkles className="h-6 w-6 text-cyan-300" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h2 className="text-lg font-semibold text-white">{t('assistant.emptyTitle')}</h2>
                <p className="text-sm text-slate-400">{t('assistant.emptySubtitle')}</p>
              </div>
              <div className="grid sm:grid-cols-2 gap-3 max-w-2xl mx-auto text-start">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3.5 text-xs leading-relaxed text-slate-200 hover:bg-white/[0.07] transition-colors text-start"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} space-y-2.5`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 ${
                    msg.role === 'user'
                      ? 'bg-gradient-to-r from-violet-600/45 to-blue-600/40 border border-violet-400/25 text-white'
                      : 'bg-white/[0.045] border border-white/[0.08] text-slate-100'
                  }`}
                >
                  <SafeMessageText text={msg.content} />
                </div>

                {msg.suggestedTasks && msg.suggestedTasks.length > 0 && (
                  <div className="w-full max-w-[85%] sm:max-w-[75%] grid sm:grid-cols-2 gap-2.5">
                    {msg.suggestedTasks.map((st, idx) => {
                      const key = `${msg.id}-${idx}`;
                      const added = addedKeys.has(key);
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-cyan-400/20 bg-cyan-400/[0.05] p-3.5 flex flex-col justify-between gap-2.5"
                        >
                          <div className="space-y-1">
                            <p className="text-xs font-semibold text-white">{st.title}</p>
                            <p className="text-[11px] text-slate-400">
                              {t(`priorities.${st.priority}`)} ·{' '}
                              <span className="font-mono">
                                {formatDigits(st.estimated_minutes)}
                                {t('common.minUnit')}
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-300 leading-relaxed">{st.reason}</p>
                          </div>
                          <button
                            type="button"
                            disabled={added}
                            onClick={() => void handleAddSuggestedTask(st, key)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-400/15 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-400/25 disabled:opacity-55"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>{added ? t('assistant.addedToTasks') : t('assistant.addTask')}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))
          )}
          {sending && (
            <div className="text-xs text-cyan-300 py-2">{t('assistant.analyzing')}</div>
          )}
          <div ref={scrollEndRef} />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(input);
          }}
          className="flex items-center gap-2.5 pt-2 border-t border-white/[0.07]"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              mode === 'breakdown' ? t('assistant.placeholderBreakdown') : t('assistant.placeholderChat')
            }
            className="focus-ring flex-1 rounded-xl bg-white/[0.04] border border-white/[0.1] px-4 py-3 text-sm text-white placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="focus-ring accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-white disabled:opacity-50 shrink-0"
          >
            <Send className="h-4 w-4 rtl-flip" />
            <span className="hidden sm:inline">{t('common.send')}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
