import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import type { SafeUser } from './auth.ts';

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface SuggestedTask {
  title: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  estimated_minutes: number;
  reason: string;
}

export function buildUserContextSnapshot(user: SafeUser): string {
  const tasks = db
    .prepare(`
      SELECT t.title, t.status, t.priority, t.estimated_minutes, t.due_date, p.name as project_name
      FROM tasks t
      LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.user_id = ?
      ORDER BY CASE WHEN t.status = 'done' THEN 1 ELSE 0 END,
               CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
               t.due_date ASC
      LIMIT 18
    `)
    .all(user.id) as Array<{
    title: string;
    status: string;
    priority: string;
    estimated_minutes: number;
    due_date: string | null;
    project_name: string | null;
  }>;

  const goals = db
    .prepare(`
      SELECT title, timeframe, current_value, target_value, unit, status
      FROM goals WHERE user_id = ? AND status = 'active' LIMIT 10
    `)
    .all(user.id) as Array<{
    title: string;
    timeframe: string;
    current_value: number;
    target_value: number;
    unit: string;
    status: string;
  }>;

  const weekStart = new Date();
  weekStart.setUTCDate(weekStart.getUTCDate() - 7);
  const weekRow = db
    .prepare(`
      SELECT COALESCE(SUM(duration_seconds), 0) as total_sec, COUNT(*) as count
      FROM time_entries
      WHERE user_id = ? AND is_active = 0 AND started_at >= ?
    `)
    .get(user.id, weekStart.toISOString()) as { total_sec: number; count: number };

  const activeProjects = db
    .prepare("SELECT name, status FROM projects WHERE user_id = ? AND status != 'archived'")
    .all(user.id) as Array<{ name: string; status: string }>;

  const weekHours = (weekRow.total_sec / 3600).toFixed(1);
  return JSON.stringify({
    profile: {
      name: user.name,
      level: user.level,
      xp: user.xp,
      streakDays: user.streak_days,
      dailyFocusGoalMinutes: user.daily_focus_goal_min,
      workWindow: `${user.work_start_hour}:00 - ${user.work_end_hour}:00`,
    },
    weeklyFocus: { hours: Number(weekHours), sessions: weekRow.count },
    projects: activeProjects,
    tasks,
    activeGoals: goals,
    todayDate: new Date().toISOString().slice(0, 10),
  });
}

export async function runProductivityAssistant(
  user: SafeUser,
  userMessage: string,
  history: Array<{ role: string; content: string }>,
  language?: 'en' | 'fa',
): Promise<{ reply: string; suggestedTasks: SuggestedTask[]; interactionId: string | null }> {
  const ai = getClient();
  if (!ai) {
    throw new Error('Gemini API key is not configured. Please check Settings > Secrets.');
  }

  const effectiveLang: 'en' | 'fa' = language === 'fa' || (!language && user.language === 'fa') ? 'fa' : 'en';
  const contextJson = buildUserContextSnapshot(user);

  const systemInstruction = [
    'You are DevFlow AI, a crisp, practical productivity coach for software developers and students.',
    'Ground every recommendation in the user context JSON provided below (tasks, projects, goals, streak, weekly focus hours, work window).',
    'Be concise, structured, and immediately actionable. Never invent fake metrics or reference tasks that do not exist unless clearly labeled as a suggested new task.',
    'Use clean Markdown formatting (short headings, concise bullet points, time estimates).',
    effectiveLang === 'fa'
      ? 'IMPORTANT: Respond in natural, fluent Persian (فارسی) for both the "reply" and every suggestedTask "title" and "reason". Use Persian digits where natural for prose.'
      : 'Respond in clear English.',
    'Include up to 3 concrete suggestedTasks whenever the user asks to plan, prioritize, break down work, or improve their schedule; otherwise suggestedTasks may be an empty array.',
    `CURRENT USER WORKSPACE CONTEXT:\n${contextJson}`,
  ].join('\n\n');

  const inputBlocks = [
    ...history.slice(-8).map((m) => ({
      type: m.role === 'assistant' ? ('model_output' as const) : ('user_input' as const),
      content: [{ type: 'text' as const, text: m.content }],
    })),
    {
      type: 'user_input' as const,
      content: [{ type: 'text' as const, text: userMessage }],
    },
  ];

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: inputBlocks,
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          reply: {
            type: 'string',
            description: 'Helpful, concise markdown coaching response grounded in the user workspace.',
          },
          suggestedTasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
                estimated_minutes: { type: 'integer' },
                reason: { type: 'string' },
              },
              required: ['title', 'priority', 'estimated_minutes', 'reason'],
            },
          },
        },
        required: ['reply', 'suggestedTasks'],
      },
    },
  });

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error('The AI assistant returned an empty response. Please try again.');
  }

  let parsed: { reply?: string; suggestedTasks?: SuggestedTask[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { reply: raw, suggestedTasks: [], interactionId: interaction.id ?? null };
  }

  const safeTasks: SuggestedTask[] = Array.isArray(parsed.suggestedTasks)
    ? parsed.suggestedTasks.slice(0, 4).map((t) => ({
        title: String(t.title || '').slice(0, 120),
        priority: (['low', 'medium', 'high', 'urgent'].includes(t.priority) ? t.priority : 'medium') as SuggestedTask['priority'],
        estimated_minutes: Math.max(10, Math.min(240, Number(t.estimated_minutes) || 45)),
        reason: String(t.reason || '').slice(0, 220),
      }))
    : [];

  return {
    reply: String(parsed.reply || raw),
    suggestedTasks: safeTasks,
    interactionId: interaction.id ?? null,
  };
}
