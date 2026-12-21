export interface User {
  id: string;
  email: string;
  name: string;
  username?: string;
  phone?: string;
  country?: string;
  role: 'developer' | 'student' | 'designer' | 'researcher' | string;
  bio: string;
  avatar_url: string;
  language?: 'en' | 'fa';
  theme?: 'dark' | 'light' | 'system';
  calendar_system?: 'gregorian' | 'jalali';
  week_start_day?: number;
  date_format?: string;
  time_format?: '12h' | '24h';
  xp: number;
  level: number;
  streak_days: number;
  best_streak: number;
  last_active_date: string | null;
  daily_focus_goal_min: number;
  work_start_hour: number;
  work_end_hour: number;
  timezone: string;
  pomodoro_work_min: number;
  pomodoro_break_min: number;
  default_break_min?: number;
  notifications_enabled: number;
  sound_enabled: number;
  notif_prefs_json?: string;
  created_at: string;
}

export interface LevelInfo {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPercent: number;
}

export interface TaskCategory {
  id: string;
  name: string;
  color: string;
  icon: string;
  is_default: number;
}

export interface Subtask {
  id: string;
  task_id: string;
  title: string;
  is_done: number;
  sort_order: number;
}

export interface TaskTemplate {
  id: string;
  name: string;
  title: string;
  description: string;
  priority: TaskPriority;
  estimated_minutes: number;
  recurrence: string;
  tags: string[];
  subtasks: string[];
}

export interface TaskStatusHistoryItem {
  id: string;
  task_id: string;
  from_status: string | null;
  to_status: string;
  note: string;
  created_at: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  notes?: string;
  color: string;
  status: 'planning' | 'active' | 'paused' | 'completed' | 'archived';
  target_date: string | null;
  created_at: string;
  task_count?: number;
  done_count?: number;
  logged_seconds?: number;
  estimated_minutes?: number;
}

export interface ProjectMilestone {
  id: string;
  project_id: string;
  title: string;
  description: string;
  is_completed: number;
  due_date: string | null;
  completed_at: string | null;
}

export interface ActivityLog {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  summary: string;
  created_at: string;
}

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Task {
  id: string;
  project_id: string | null;
  project_name?: string | null;
  project_color?: string | null;
  category_id?: string | null;
  category_name?: string | null;
  category_color?: string | null;
  goal_id?: string | null;
  title: string;
  description: string;
  notes?: string;
  status: TaskStatus;
  priority: TaskPriority;
  estimated_minutes: number;
  actual_minutes: number;
  due_date: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  recurrence?: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
  recurrence_days?: number[];
  reminder_minutes_before?: number;
  break_minutes?: number;
  progress_percent?: number;
  subtask_total?: number;
  subtask_done?: number;
  tags: string[];
  xp_reward: number;
  xp_awarded?: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TimeEntry {
  id: string;
  task_id: string | null;
  task_title?: string | null;
  project_id: string | null;
  project_name?: string | null;
  project_color?: string | null;
  mode: 'pomodoro' | 'deep_work' | 'custom' | 'stopwatch';
  status?: 'running' | 'paused' | 'completed';
  started_at: string;
  ended_at: string | null;
  paused_at?: string | null;
  paused_total_seconds?: number;
  pause_count?: number;
  distractions?: number;
  duration_seconds: number;
  target_seconds: number;
  notes: string;
  is_active: number;
}

export interface Goal {
  id: string;
  project_id: string | null;
  parent_goal_id?: string | null;
  project_name?: string | null;
  project_color?: string | null;
  title: string;
  description: string;
  timeframe: 'daily' | 'weekly' | 'monthly' | 'yearly';
  target_value: number;
  current_value: number;
  unit: string;
  status: 'active' | 'completed' | 'paused';
  due_date: string | null;
  xp_reward: number;
  completed_at: string | null;
  created_at: string;
}

export interface GoalMilestone {
  id: string;
  goal_id: string;
  title: string;
  is_completed: number;
  due_date: string | null;
  completed_at: string | null;
}

export interface Attachment {
  id: string;
  report_id: string | null;
  task_id: string | null;
  project_id?: string | null;
  task_title?: string | null;
  project_name?: string | null;
  report_title?: string | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface TaskReport {
  id: string;
  task_id: string | null;
  task_title?: string | null;
  title: string;
  summary: string;
  blockers: string;
  challenges?: string;
  remaining_work?: string;
  lessons_learned?: string;
  personal_notes?: string;
  outcome: 'completed' | 'partial' | 'blocked' | 'review';
  time_spent_minutes: number;
  created_at: string;
  attachments: Attachment[];
}

export interface Achievement {
  code: string;
  title: string;
  description: string;
  category: string;
  xp_bonus: number;
  icon: string;
  threshold: number;
  current: number;
  unlocked: boolean;
  unlocked_at: string | null;
}

export interface Reward {
  id: string;
  title: string;
  description: string;
  xp_cost: number;
  is_redeemed: number;
  redeemed_at: string | null;
}

export interface RewardRedemption {
  id: string;
  reward_id: string;
  title: string;
  xp_spent: number;
  redeemed_at: string;
}

export interface XpEvent {
  id: string;
  source: string;
  amount: number;
  description: string;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: string;
  read_at: string | null;
  created_at: string;
}

export interface SuggestedTask {
  title: string;
  priority: TaskPriority;
  estimated_minutes: number;
  reason: string;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedTasks: SuggestedTask[];
  created_at: string;
}

export interface DashboardPayload {
  user: User;
  levelInfo: LevelInfo;
  metrics: {
    todayFocusMinutes: number;
    weekFocusMinutes: number;
    totalTasks: number;
    completedTasks: number;
    inProgressTasks: number;
    reviewTasks?: number;
    todoTasks: number;
    overdueTasks?: number;
    plannedTodayMinutes?: number;
    actualTodayMinutes?: number;
    productivityScore?: number;
    unreadNotifications: number;
  };
  activeTimer: TimeEntry | null;
  upcomingTasks: Task[];
  projects: Project[];
  weeklySeries: Array<{ date: string; label: string; minutes: number }>;
  heatmap: Array<{ date: string; minutes: number }>;
}

export interface PeriodReport {
  range: string;
  startDate: string;
  endDate: string;
  focusMinutes: number;
  focusHours: number;
  sessions: number;
  tasksTotal: number;
  tasksCompleted: number;
  plannedMinutes: number;
  actualMinutes: number;
  xpEarned: number;
  goalsCompleted: number;
}
